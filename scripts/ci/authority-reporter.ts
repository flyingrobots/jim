import { relative } from 'node:path';
import type { TestEvent } from 'node:test/reporters';
import { buildIdentity, emptyGate, HOST_SPEC, Observation, SHARDS } from './authority-observation.ts';

// Node emits both per-file summaries and a final runner summary. Count the latter once.
export default async function* report(source: AsyncIterable<TestEvent>) {
  const gate = emptyGate(SHARDS.parse(process.env['JIM_SHARD_EVIDENCE']));
  const build = buildIdentity();
  const observed = new Set<string>();
  for await (const event of source) {
    if (event.type === 'test:pass' || event.type === 'test:fail') {
      const data = event.data;
      if (!data.file || relative(process.cwd(), data.file) !== HOST_SPEC || data.nesting !== 0) continue;
      const witness = gate.witnesses.find(item => item.name === data.name);
      if (!witness) continue;
      if (observed.has(data.name)) throw Error('duplicate required witness');
      observed.add(data.name);
      witness.outcome = data.skip || data.todo ? 'skipped' : event.type === 'test:pass' ? 'passed' : 'failed';
    }
    if (event.type !== 'test:summary' || event.data.file != null) continue;
    const { passed, skipped, cancelled, todo, tests } = event.data.counts;
    const failed = tests - passed - skipped - cancelled - todo;
    gate.counts = { passed, failed, skipped, cancelled, todo };
    const complete = gate.witnesses.every(witness => witness.outcome === 'passed');
    gate.outcome = event.data.success && passed > 0 && complete ? 'passed' : 'failed';
    yield JSON.stringify(Observation.parse({ build, gate }));
  }
}
