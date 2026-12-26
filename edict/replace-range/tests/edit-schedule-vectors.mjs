// The edit-schedule vectors (jedit#432 R5): every fixture case's exact
// canonical invocation input, schedule included, as the reference TS builder
// writes it. Jim's own builder in native/jedit-echo-host (rope::edit_schedule)
// must reproduce each one byte for byte from the rope rows in Echo's graph
// store; tests/replace_range_edit_schedule.rs checks that side.
//
// Regenerate: node edict/replace-range/tests/edit-schedule-vectors.mjs --write
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeCases } from './runtime-cases.mjs';

export const VECTORS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'contracts', 'jedit',
  'acceptance', 'replace-range-schema-2', 'edit-schedule-v1.vectors.json');

export function scheduleVectors() {
  return runtimeCases().map((item) => ({ id: item.id, inputHex: item.input.inputHex,
    ...(item.builderError === undefined ? {} : { builderError: item.builderError }) }));
}

export const render = (vectors) => `${JSON.stringify({ scheduleVersion: 1, vectors }, null, 1)}\n`;

if (process.argv.includes('--write')) writeFileSync(VECTORS, render(scheduleVectors()));
else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stdout.write(readFileSync(VECTORS, 'utf8') === render(scheduleVectors()) ? 'current\n' : 'stale\n');
}
