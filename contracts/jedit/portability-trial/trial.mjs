// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import { resolve } from 'node:path';
import { corpus, request } from './files.mjs';
import { pin, replay, run } from './runner.mjs';

const badInput = 2;
const divergent = 1;
const length = value => value === undefined ? undefined : Number(value);

function main([command, path, key, name, size]) {
  const data = corpus();
  if (command === 'input') return request(data, path, length(key));
  if (!path) throw new RangeError('Supply input NAME or pin, run or replay DIRECTORY');
  const root = resolve(path);
  if (command === 'pin') return pin(root, process.env, data);
  if (command === 'run') {
    const report = run(root, data, process.env, key, name);
    process.exitCode = divergent;
    return report;
  }
  if (command === 'replay') {
    const report = replay(root, data, key, name, length(size));
    if (report.first !== null) process.exitCode = divergent;
    return report;
  }
  throw new RangeError('Expected input, pin, run or replay');
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2))));
} catch (error) {
  process.exitCode = badInput;
  console.error(JSON.stringify({ error: error.message }));
}
