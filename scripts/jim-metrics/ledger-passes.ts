import { requireLedger } from './wal-metadata.ts';

const Phase = Object.freeze({ Prepare: 'prepare', Settle: 'settle', Replay: 'replay' });
interface Pass { phase: string; executions: string[] }
const tinyCommands = 2;
const hash = /^[a-f0-9]{64}$/u;

// Model the pinned evaluate loop, visiting retained action identities before the candidate.
function evaluate(phase: string, retained: readonly string[], candidate: string): Pass {
  const executions = [...retained, candidate];
  return { phase, executions };
}

export function modelTinyPasses(live: readonly string[], cold: readonly string[]) {
  requireLedger(live.length === tinyCommands && cold.length === tinyCommands, 'expected two live and two cold proposals');
  const passes: Pass[] = [], settled: string[] = [], replayed: string[] = [];
  for (const proposal of live) {
    passes.push(evaluate(Phase.Prepare, settled, proposal));
    passes.push(evaluate(Phase.Settle, settled, proposal));
    settled.push(proposal);
  }
  for (const proposal of cold) {
    passes.push(evaluate(Phase.Replay, replayed, proposal));
    replayed.push(proposal);
  }
  return passes;
}

export function reconcileTinyPasses(trace: readonly Pass[], live: readonly string[]) {
  const [a, b] = live;
  requireLedger(live.length === tinyCommands && a !== undefined && b !== undefined && hash.test(a) && hash.test(b) && a !== b,
    'expected two distinct live stamps');
  // Explicit oracle for this two-toggle control, independent of the enumeration and the closed forms.
  const expected = [
    [Phase.Prepare, [a]], [Phase.Settle, [a]], [Phase.Prepare, [a, b]],
    [Phase.Settle, [a, b]], [Phase.Replay, [a]], [Phase.Replay, [a, b]],
  ] satisfies [string, string[]][];
  requireLedger(trace.length === expected.length, 'missing or surplus pass');
  let nthCommand = 0, session = 0, coldRecovery = 0;
  for (const [index, [phase, actions]] of expected.entries()) {
    const pass = trace[index];
    requireLedger(pass !== undefined && pass.phase === phase && pass.executions.length === actions.length
      && actions.every((id, i) => pass.executions[i] === id), 'incorrect modeled execution pass');
    if (phase === Phase.Replay) coldRecovery += pass.executions.length;
    else {
      session += pass.executions.length;
      if (pass.executions.at(-1) === b) nthCommand += pass.executions.length;
    }
  }
  return { nthCommand, session, coldRecovery };
}
