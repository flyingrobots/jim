import { createHash } from 'node:crypto';
import { createReadStream, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { freezeMacTrial, guardMacTrial, privateControl } from '../jim-scale-guard/macos.ts';
import type { Session } from '../jim-scale-guard/macos.ts';
import { Outcome } from '../jim-scale-guard/trial.ts';
import { modelTinyPasses, reconcileTinyPasses } from './ledger-passes.ts';
import { HistoryLedger } from './history-ledger.ts';
import { WalDirectory } from './wal-directory.ts';
import { LedgerError, requireLedger, walFormat } from './wal-metadata.ts';

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const terminal = z.object({ order: z.number().int(), release: hash, attempt: hash, receipt: hash });
const projection = z.object({
  kind: z.literal('projection'), sequence: z.number().int(), requestId: z.number().int(), basis: hash,
  text: z.string(), cursor: z.literal(0), register: z.string(), pending: z.literal(''), mode: z.literal('normal'),
  evidence: terminal.nullable(), motion: z.never().optional(),
});
const limits = { frames: 3, reply: 64 * 1024, timeoutMs: 90_000 };
const argumentsSchema = z.tuple([z.string().min(1), z.string().min(1), hash, z.literal(walFormat.pin), hash, z.string().regex(/^[a-z0-9-]+$/u)]);
type Inputs = z.infer<typeof argumentsSchema>;
type Reply = z.infer<typeof projection>;
type Handler = (reply: Reply, session: Session) => void;
async function verifyHost(host: string, expected: string) {
  requireLedger(realpathSync(host) === host, 'noncanonical host executable');
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(host)) digest.update(chunk);
  requireLedger(digest.digest('hex') === expected, 'host binary differs from audited build');
}
const send = (s: Session, body: object) => s.write(Buffer.from(JSON.stringify(body) + '\n'));
type ControlPhase = 'live' | 'cold';
type Guard = Awaited<ReturnType<typeof guardMacTrial>>;
type GuardSink = (phase: ControlPhase, receipt: Guard) => void;
async function launch(args: Inputs, phase: ControlPhase, sink: GuardSink, inspect: Handler, started: (session: Session) => void) {
  const [root, host, hostSha] = args;
  const mount = join(root, 'mount'), evidence = join(root, 'evidence');
  const plan = privateControl(mount, [host, '--jim']);
  plan.writableVolume = mount;
  plan.backingImage = join(root, 'ledger.dmg');
  plan.inventory = { build: [host], data: [], logs: [], backing: [root], evidence: [evidence] };
  plan.env = { JEDIT_ECHO_WAL_DIR: join(mount, args[5]), JIM_LEDGER_CONTROL_PHASE: phase };
  plan.streamBytes = limits.reply * limits.frames;
  const frozen = await freezeMacTrial(plan);
  const cancel = new AbortController();
  let session: Session | undefined, pending = Buffer.alloc(0), failure: Error | null = null;
  const guard = await guardMacTrial(frozen, {
    signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(limits.timeoutMs)]),
    beforeLaunch: () => verifyHost(host, hostSha),
    onStarted: port => {
      session = port;
      try {
        started(port);
        send(port, { requestId: 1, kind: 'open', initialText: 'aA' });
      } catch { failure = new LedgerError('fresh realm unavailable'); cancel.abort(); }
    },
    onBytes: bytes => {
      try {
        pending = Buffer.concat([pending, bytes]);
        requireLedger(pending.length <= limits.reply && session !== undefined, 'wire cap');
        const end = pending.indexOf(10);
        if (end < 0) return;
        requireLedger(end + 1 === pending.length, 'unsolicited frame');
        const decoded = projection.safeParse(JSON.parse(pending.subarray(0, end).toString()));
        requireLedger(decoded.success, 'expected checked Echo projection');
        pending = Buffer.alloc(0);
        inspect(decoded.data, session);
      } catch (error) {
        failure = error instanceof LedgerError ? error : new LedgerError('incomplete control frame');
        cancel.abort();
      }
    },
  });
  sink(phase, guard);
  if (failure) throw failure;
  requireLedger(guard.outcome === Outcome.Completed && guard.exit?.code === 0 && guard.exit.quiescent && !pending.length,
    'guard did not complete: ' + guard.reason);
  await verifyHost(host, hostSha);
  return { phase, digest: guard.digest, outcome: guard.outcome, exit: guard.exit, timedOut: guard.timedOut };
}
function check(reply: Reply, ordinal: number) {
  const changed = ordinal % 2 === 1;
  requireLedger(reply.sequence === ordinal && reply.text === (changed ? 'AA' : 'aA')
    && reply.register === (ordinal === 0 ? '' : changed ? 'a' : 'A'), 'unexpected calibrated state');
  return { sequence: reply.sequence, basis: reply.basis, terminal: reply.evidence };
}

export async function calibrateLedger(input: Inputs, sink: GuardSink = () => {}) {
  const args = argumentsSchema.parse(input);
  const [root, , hostSha, echoPin, release, realmName] = args;
  const source = new WalDirectory(join(root, 'mount', realmName));
  const rows: ReturnType<HistoryLedger['open']>[] = [];
  const state: { ledger?: HistoryLedger; recovered?: ReturnType<HistoryLedger['reopen']> } = {};
  const live = await launch(args, 'live', sink, (reply, port) => {
    const ledger = state.ledger, ordinal = rows.length;
    requireLedger(ledger !== undefined && reply.requestId === ordinal + 1 && ordinal < limits.frames, 'request correlation');
    const frame = check(reply, ordinal);
    const bound = { echoPin, release, writer: port.pid };
    rows.push(ordinal ? ledger.accept(bound, frame) : ledger.open(frame));
    if (ordinal + 1 === limits.frames) port.end();
    else send(port, { requestId: ordinal + 2, kind: 'key', sequence: ordinal + 1, basis: reply.basis, key: '~', modifiers: 0, composing: false });
  }, port => { state.ledger = new HistoryLedger(source, { echoPin, release, writer: port.pid }); });
  requireLedger(rows.length === limits.frames, 'missing live barriers');
  const cold = await launch(args, 'cold', sink, (reply, port) => {
    requireLedger(state.ledger !== undefined && !state.recovered && reply.requestId === 1, 'missing or repeated cold reply');
    state.recovered = state.ledger.reopen({ echoPin, release, writer: port.pid }, check(reply, limits.frames - 1));
    port.end();
  }, () => {});
  requireLedger(state.recovered !== undefined, 'missing cold projection');
  // Independent expected totals from the matching synthetic two-proposal control.
  const [initial, first, second] = rows;
  requireLedger(initial?.accounting.walBytes === 72 && first?.invocationBytes === 1217 && first.accounting.walBytes === 1406
    && second?.invocationBytes === 1285 && second.accounting.walBytes === 2808 && second.accounting.cumulativeLogicalWrites === 4286
    && state.recovered.replayedRecords === 2 && state.recovered.derivedGenesisExecutions === 3, 'differs from two-toggle calibration');
  requireLedger(first.recordId !== null && second.recordId !== null, 'missing live stamp identities');
  const acceptedIds = [first.recordId, second.recordId];
  const passes = modelTinyPasses(acceptedIds, state.recovered.recordIds);
  const tally = reconcileTinyPasses(passes, acceptedIds);
  requireLedger(tally.nthCommand === second.sourceDerived.nthCommand && tally.session === second.sourceDerived.session
    && tally.coldRecovery === state.recovered.derivedGenesisExecutions, 'independent execution tally mismatch');
  const executionModel = { basis: 'pinned Echo source and verified live and cold WAL stamp identities', passes, tally };
  return { profile: 'disposable-control', executionModel, units: 'bytes', echoPin, release, hostSha, guards: [live, cold], rows, recovered: state.recovered };
}

if (import.meta.main) {
  const args = argumentsSchema.safeParse(process.argv.slice(2));
  requireLedger(args.success, 'expected calibration root, host, audited host SHA-256, verified Echo pin release ID and fresh realm directory name');
  console.log(JSON.stringify(await calibrateLedger(args.data)));
}
