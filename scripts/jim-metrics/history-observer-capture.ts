import childProcess, { ChildProcess } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { channel } from 'node:diagnostics_channel';
import { isDeepStrictEqual } from 'node:util';
import { decodeReply, keyRequest, OBSTRUCTED, openRequest } from '../../src/adapters/jim-wire.ts';
import type { JimProjection } from '../../src/adapters/jim-wire.ts';
import {
  fixtureRegister, fixtureText, maxRows, refusalMessage, PrivateRecords, recordNames, requireObservation, sourceText, writeExchange,
} from './history-observer-records.ts';
import type { Exchange } from './history-observer-records.ts';
import type { ObserverStatus } from './history-observer-source.ts';

const maximumWireBytes = 64 * 1024; // Same frame limit as the CLI's host transport.
const toggle = Object.freeze({ key: '~', modifiers: 0, composing: false });
const lineFeed = 0x0a;

function projected(view: JimProjection): Extract<Exchange['reply'], { kind: 'projection' }> {
  const proof = view.evidence;
  requireObservation(!view.script && !view.motion && !proof?.repeat && !proof?.edit.second);
  const evidence = proof && { order: proof.order, release: proof.release, attempt: proof.attempt, receipt: proof.receipt };
  const edit = proof && { head: proof.edit.head, priorHead: proof.edit.priorHead };
  const { kind, sequence, basis, text, register, cursor, mode, pending } = view;
  requireObservation(pending === '');
  return { kind, sequence, basis, text: fixtureText.parse(text), register: fixtureRegister.parse(register), cursor, mode, pending, evidence, edit };
}

class Exchanges {
  private readonly records: PrivateRecords;
  private readonly writer: number;
  private previous?: JimProjection;
  private ordinal = 0;
  private pending = false;
  private refused = false;
  private bytes = Buffer.alloc(0);
  constructor(records: PrivateRecords, writer: number) {
    this.records = records;
    this.writer = writer;
  }
  request(frame: string) {
    requireObservation(!this.pending && !this.refused && this.ordinal < maxRows);
    requireObservation(frame.endsWith('\n') && frame.indexOf('\n') === frame.length - 1 && Buffer.byteLength(frame) <= maximumWireBytes);
    const expected = this.previous ? keyRequest(this.previous, toggle) : openRequest(sourceText);
    requireObservation(isDeepStrictEqual(JSON.parse(frame), expected));
    this.pending = true;
  }
  chunk(buffer: Buffer) {
    requireObservation(this.pending && this.bytes.length + buffer.length <= maximumWireBytes);
    this.bytes = Buffer.concat([this.bytes, buffer]);
    const end = this.bytes.indexOf(lineFeed);
    if (end < 0) return;
    requireObservation(end === this.bytes.length - 1);
    const reply = decodeReply(new TextDecoder('utf-8', { fatal: true }).decode(this.bytes), this.previous, ++this.ordinal);
    const before = this.previous;
    const requestBasis = before?.basis ?? null;
    const requestSequence = before ? before.sequence + 1 : null;
    requireObservation(reply.kind !== OBSTRUCTED || reply.message === refusalMessage);
    const value: Exchange['reply'] = reply.kind === OBSTRUCTED ? { kind: reply.kind, code: reply.code, message: refusalMessage } : projected(reply);
    if (reply.kind !== OBSTRUCTED) {
      requireObservation(!before || reply.sequence === requestSequence);
      this.previous = reply;
    } else this.refused = true;
    const row = { ordinal: this.ordinal, writer: this.writer, requestBasis, requestSequence, reply: value };
    writeExchange(this.records, row);
    this.pending = false;
    this.bytes = Buffer.alloc(0);
  }
  finish() {
    requireObservation(this.ordinal > 0 && !this.pending && !this.bytes.length);
    this.records.write(recordNames.complete, { count: this.ordinal, writer: this.writer });
  }
}

function attach(child: ChildProcess, expectedHost: string, records: PrivateRecords, status: ObserverStatus) {
  const { stdin, stdout, pid } = child;
  requireObservation(child.spawnfile === expectedHost && pid !== undefined && !!stdin && !!stdout);
  requireObservation(isDeepStrictEqual(child.spawnargs, [expectedHost, '--jim']));
  const exchange = new Exchanges(records, pid);
  stdin.write = new Proxy(stdin.write, {
    apply(target, receiver, args) {
      status.inspect(() => { requireObservation(typeof args[0] === 'string'); exchange.request(args[0]); });
      return Reflect.apply(target, receiver, args);
    },
  });
  // Observe producer pushes. No data listener, read(), iterator or change of flow mode.
  stdout.push = new Proxy(stdout.push, {
    apply(target, receiver, args) {
      if (args[0] !== null) status.inspect(() => { requireObservation(Buffer.isBuffer(args[0])); exchange.chunk(args[0]); });
      return Reflect.apply(target, receiver, args);
    },
  });
  return exchange;
}

export function observeHost(host: string, records: PrivateRecords, status: ObserverStatus) {
  let seen: ChildProcess | undefined;
  let exchange: Exchanges | undefined;
  channel('child_process').subscribe(message => {
    status.inspect(() => {
      requireObservation(!seen && typeof message === 'object' && !!message && 'process' in message && message.process instanceof ChildProcess);
      seen = message.process;
    });
  });
  // Node publishes from the constructor before assigning pipes. Attach to the
  // correlated instance immediately after its ordinary spawn has initialized them.
  childProcess.spawn = new Proxy(childProcess.spawn, {
    apply(target, receiver, args) {
      const child = Reflect.apply(target, receiver, args);
      status.inspect(() => {
        requireObservation(child === seen && child instanceof ChildProcess && !exchange);
        exchange = attach(child, host, records, status);
      });
      return child;
    },
  });
  syncBuiltinESMExports();
  return () => { requireObservation(!!exchange); exchange.finish(); };
}
