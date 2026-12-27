import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parentPort } from 'node:worker_threads';
import { verifyAnchors, verifyPreview } from '../anchors/build.mts';
import { compileObserver } from '../replace-range/tests/rope-static-bound.mjs';
import { jimPrograms, verifyProgram } from './build.mts';
import { anchors, preview } from './verification-targets.mts';

const { ECHO_REPO } = process.env;
const [, , compiler, template, program] = process.argv;
if (!parentPort || !ECHO_REPO || !compiler || !template || !program) throw new Error('Missing worker inputs');
const build = compileObserver(compiler);
if (program === anchors) verifyAnchors(ECHO_REPO, build);
else if (program === preview) verifyPreview(ECHO_REPO, build);
else {
  if (!jimPrograms.includes(program)) throw new Error('Unexpected Jim program ' + program);
  const cwd = mkdtempSync(join(tmpdir(), 'jim-program-'));
  try {
    cpSync(template, cwd, { recursive: true });
    verifyProgram(cwd, program, build);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
parentPort.postMessage(program);
