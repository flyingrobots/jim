import assert from 'node:assert/strict';
import test from 'node:test';
import { runGuardedTrial, ceilings, Outcome } from '../scripts/jim-scale-guard/trial.ts';
import type { GroupExit, GuardPorts, Usage } from '../scripts/jim-scale-guard/trial.ts';
import { guardedObserver } from '../scripts/jim-scale-guard/macos.ts';
import type { Session } from '../scripts/jim-scale-guard/group.ts';

for (const action of ['expire', 'cancel', 'continue']) {
  test('guarded terminal input checks ' + action + ' at the write inside the frame callback', () => {
    const deadline = 100;
    let now = deadline - 1;
    const controller = new AbortController();
    const delivered: number[] = [];
    const bytes = Uint8Array.of(126);
    let frames = 0;
    let held: Session | undefined;
    const callbacks = guardedObserver({
      onStarted: session => { held = session; },
      onBytes: () => {
        frames++;
        assert.ok(held);
        if (action === 'expire') now = deadline;
        if (action === 'cancel') controller.abort();
        if (action === 'continue') assert.equal(held.write(bytes), false);
        else assert.throws(() => held?.write(bytes), /deadline|cancelled/);
      },
    }, controller.signal, () => now >= deadline);
    callbacks.onStarted?.({ pid: 10, write: part => { delivered.push(...part); return false; }, end() {} });
    callbacks.onBytes?.(Buffer.from('frame'));
    assert.equal(frames, 1);
    assert.deepEqual(delivered, action === 'continue' ? [126] : []);
  });
}

test('terminal release checks elapsed time again after synchronous preparation', () => {
  let expired = false;
  const guarded = guardedObserver({ onRelease: () => { expired = true; } }, new AbortController().signal, () => expired);
  assert.throws(() => guarded.onRelease?.(), /deadline/);
  const cancelled = guardedObserver({}, AbortSignal.abort(), () => false);
  assert.throws(() => cancelled.onRelease?.(), /cancelled/);
});

const usage: Usage = {
  measuredMs: 100, build: 10, data: 20, logs: 2, free: ceilings.free + 100,
  pendingData: 60, pendingLogs: 10, pendingBacking: 60, backing: [{ path: '/', bytes: ceilings.free + 100 }], quotaFree: null, pressure: false,
};
const childExit: GroupExit = { code: 0, signal: null, quiescent: true };
function fixture() {
  const controller = new AbortController();
  const state = { launches: 0, stops: 0, time: 100, finished: false, rounds: 0 };
  const ports: GuardPorts = {
    now: () => state.time,
    wait: async () => { state.time++; state.finished = true; },
    enforce: async () => {}, admitted: async () => true,
    measure: async () => { state.rounds++; return { ...usage, measuredMs: state.time }; },
    launch: async () => {
      state.launches++;
      return {
        exited: () => state.finished,
        fault: () => false,
        settle: async (stop) => { if (stop) state.stops++; return childExit; },
      };
    },
  };
  return { state, ports, controller, run: () => runGuardedTrial(ports, controller.signal) };
}

test('admission demands fresh complete bytes and enough room for every pending write', async () => {
  const cases = [
    { measuredMs: -1 }, { measuredMs: 101 }, { build: NaN }, { data: -1 },
    { backing: [] }, { quotaFree: -1 }, { pressure: true }, { pendingData: Infinity }, { pendingLogs: 61 }, { logs: 21 },
    { data: ceilings.data - 59 }, { build: ceilings.build + 1 },
    { logs: ceilings.logs - 9, data: ceilings.logs }, { free: ceilings.free + 59 },
  ];
  for (const change of cases) {
    const f = fixture();
    f.ports.measure = async () => ({ ...usage, ...change });
    assert.equal((await f.run()).outcome, Outcome.Denied, JSON.stringify(change));
    assert.equal(f.state.launches, 0);
  }
});

test('a positive but expired sample refuses before launch', async () => {
  const f = fixture();
  f.state.time = usage.measuredMs + ceilings.freshnessMs + 1;
  f.ports.measure = async () => usage;
  assert.equal((await f.run()).outcome, Outcome.Denied);
  assert.equal(f.state.launches, 0);
});

test('inclusive ceilings admit exactly the reserved capacity and record final usage', async () => {
  const f = fixture();
  f.ports.measure = async () => ({
    ...usage, measuredMs: f.state.time, build: ceilings.build, data: ceilings.data - 60,
    free: ceilings.free + 60, logs: ceilings.logs - 10,
  });
  const receipt = await f.run();
  assert.equal(receipt.outcome, Outcome.Completed);
  assert.deepEqual(receipt.exit, childExit);
  assert.equal(receipt.initial?.build, ceilings.build);
  assert.equal(receipt.final?.measuredMs, 101);
});

test('missing enforcement or unavailable custody prevents launch', async () => {
  const f = fixture();
  f.ports.admitted = async () => false;
  assert.equal((await f.run()).outcome, Outcome.Denied);
  assert.equal(f.state.launches, 0);
});

test('expiry, lost custody, monitor loss, pressure and cancellation stop the group', async () => {
  for (const cause of ['deadline', 'custody', 'monitor', 'pressure', 'cancel']) {
    const f = fixture();
    f.ports.wait = async () => {
      if (cause === 'deadline') f.state.time += ceilings.durationMs;
      if (cause === 'custody') f.ports.admitted = async () => false;
      if (cause === 'monitor') f.ports.measure = async () => { throw new RangeError(); };
      if (cause === 'pressure') f.ports.measure = async () => ({ ...usage, data: ceilings.data });
      if (cause === 'cancel') f.controller.abort();
    };
    const receipt = await f.run();
    assert.equal(receipt.outcome, Outcome.Stopped, cause);
    assert.equal(f.state.stops, 1, cause);
    assert.equal(receipt.exit?.quiescent, true, cause);
  }
});

test('surviving writers and missing final usage prevent success', async () => {
  for (const survivor of [true, false]) {
    const f = fixture();
    f.ports.launch = async () => ({
      exited: () => true, fault: () => false,
      settle: async () => {
        if (!survivor) f.ports.measure = async () => { throw new RangeError(); };
        return { ...childExit, quiescent: !survivor };
      },
    });
    assert.equal((await f.run()).outcome, Outcome.Stopped);
  }
});

test('unavailable kernel enforcement prevents launch before measurements', async () => {
  const f = fixture();
  f.ports.enforce = async () => { throw new RangeError('quota unavailable'); };
  const receipt = await f.run();
  assert.equal(receipt.reason, 'quota unavailable');
  assert.equal(receipt.outcome, Outcome.Denied);
  assert.equal(f.state.launches, 0);
  assert.equal(f.state.rounds, 0);
});

test('the backing floor reserves a whole image rewrite even when its extents are allocated', async () => {
  const f = fixture();
  f.ports.measure = async () => ({ ...usage, pendingBacking: 101 });
  assert.equal((await f.run()).outcome, Outcome.Denied);
  assert.equal(f.state.launches, 0);
});

test('a failing usage observer cannot discard the final storage or child exit receipt', async () => {
  const trial = fixture();
  trial.ports.onUsage = sample => {
    sample.logs = 999;
    if (trial.state.rounds === 3) throw new RangeError('observer failed');
  };
  const receipt = await trial.run();
  assert.equal(receipt.outcome, Outcome.Stopped);
  assert.equal(receipt.reason, 'observer failed');
  assert.deepEqual(receipt.exit, childExit);
  assert.equal(receipt.final?.logs, usage.logs);
});

test('a slow final custody check cannot certify a cancelled or stale run', async () => {
  for (const outcome of ['cancel', 'stale', 'deadline']) {
    const f = fixture();
    let settled = false;
    f.ports.launch = async () => ({
      exited: () => true, fault: () => false, settle: async () => { settled = true; return childExit; },
    });
    f.ports.admitted = async () => {
      if (settled && outcome === 'cancel') f.controller.abort();
      if (settled && outcome === 'stale') f.state.time += ceilings.freshnessMs + 1;
      if (settled && outcome === 'deadline') f.state.time += ceilings.durationMs;
      return true;
    };
    assert.equal((await f.run()).outcome, Outcome.Stopped, outcome);
  }
});

test('an unlisted low-space backing of a declared data root refuses before launch', async () => {
  const { backingCensus } = await import('../scripts/jim-scale-guard/storage.ts');
  const { privateControl } = await import('../scripts/jim-scale-guard/manifest.ts');
  const plan = privateControl('/worker', ['/usr/bin/true']);
  plan.inventory.data.push('/external-fixtures');
  const backing = await backingCensus(plan, async path => path === '/external-fixtures' ? 1 : ceilings.free + 100);
  const f = fixture();
  f.ports.measure = async () => ({ ...usage, free: Math.min(...backing.map(b => b.bytes)), backing });
  assert.equal((await f.run()).outcome, Outcome.Denied);
  assert.equal(f.state.launches, 0);
});
