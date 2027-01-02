// Build once before dispatch. Each worker owns one application directory.
import { Worker } from 'node:worker_threads';
import { rmSync } from 'node:fs';
import { buildCompiler } from '../replace-range/tests/compiler.mjs';
import { compileObserver } from '../replace-range/tests/rope-static-bound.mjs';
import { jimPrograms, prepareJim } from './build.mts';
import { anchors, preview } from './verification-targets.mts';

const concurrency = 2;
type Inputs = Readonly<{ echo: string, edict: string, rust: string }>;

function check(program: string, compiler: string, template: string) {
  return new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL('./verify-program.mts', import.meta.url), {
      argv: [compiler, template, program],
    });
    let verified = false;
    let failure: Error | undefined;
    worker.once('message', result => { verified = result === program; });
    worker.once('error', error => { failure = error; });
    worker.once('exit', code => {
      if (code === 0 && verified && !failure) resolve();
      else reject(new Error(program + ' verification failed (exit ' + code + ')', { cause: failure }));
    });
  });
}

export async function verifyPackages({ echo, edict, rust }: Inputs) {
  const compiler = buildCompiler(edict, rust);
  const template = prepareJim(echo, compileObserver(compiler));
  const pending = [...jimPrograms, anchors, preview].values();

  async function consume() {
    for (const program of pending) await check(program, compiler, template);
  }

  try {
    const results = await Promise.allSettled(Array.from({ length: concurrency }, consume));
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason;
    }
  } finally {
    rmSync(template, { recursive: true, force: true });
  }
}
