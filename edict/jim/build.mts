import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode } from 'cbor-x';
import { ropeLawpack } from '../replace-range/tests/rope-lawpack.mjs';
import { canonicalArtifactDigest } from '../replace-range/tests/verification-evidence.mjs';

const here = import.meta.dirname;
const rope = join(here, '../replace-range/rope');
const packages = join(here, 'packages');
const stages = ['request', 'observe', 'decide', 'apply', 'settle', 'resolve'];
const proof = ['selectToggle', 'checkToggle', 'reportStop'];
type Build = (cwd: string, field: string) => void;

function checkedPackage(cwd: string) {
  const output = join(cwd, '.build/application');
  const bytes = readFileSync(join(output, 'executable-operation-package.cbor'));
  const report = decode(readFileSync(join(output, 'verification-report.cbor')));
  assert.equal(report.apiVersion, 'echo.operation-package-verifier-report/v1');
  assert.equal(report.outcome, 'accepted');
  assert.equal(report.package.id, 'executable-operation-package.echo');
  const digest = canonicalArtifactDigest('echo.operation-package/v1', bytes);
  assert.deepEqual(report.package.digest, ['sha256', digest]);
  return bytes;
}

function stageLawpack(cwd: string, echo: string, observer: string) {
  mkdirSync(join(cwd, 'src'));
  cpSync(join(echo, 'schemas/edict-provider/package/v1'), join(cwd, '.build/echo-provider'), { recursive: true });
  const lawpack = ropeLawpack({ closure: false, observer });
  writeFileSync(join(cwd, 'edict.lawpack.json'), JSON.stringify(lawpack, null, 2) + '\n');
}

const branch = ['branchRequest', 'branchObserve', 'branchDecide', 'branchApply', 'branchSettle', 'branchResolve'];
export const jimPrograms = Object.freeze([...stages, ...proof, ...branch]);

export function prepareJim(echo: string, build: Build) {
  const cwd = mkdtempSync(join(tmpdir(), 'jim-'));
  try {
    for (const name of ['jim', 'jimBranch']) {
      const template = join(cwd, name);
      mkdirSync(template);
      stageLawpack(template, echo, name);
      build(template, 'lawpack');
    }
    return cwd;
  } catch (error) {
    rmSync(cwd, { recursive: true, force: true });
    throw error;
  }
}

export function verifyProgram(cwd: string, stage: string, build: Build) {
  cwd = join(cwd, branch.includes(stage) ? 'jimBranch' : 'jim');
  stageApplication(cwd, stage);
  build(cwd, 'application');
  const bytes = checkedPackage(cwd);
  const expected = readFileSync(join(packages, stage + '.cbor'));
  assert.ok(bytes.equals(expected), stage + ' differs from the verified Jim package');
}

export function verifyJim(echo: string, build: Build) {
  const cwd = prepareJim(echo, build);
  try {
    for (const stage of jimPrograms) verifyProgram(cwd, stage, build);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function operation(path: string) {
  const source = readFileSync(path, 'utf8');
  const body = source.slice(source.indexOf('\n{\n', source.indexOf('\nintent ')) + 3, source.lastIndexOf('  return '));
  assert.ok(body.startsWith('  let bufferAtom:') && body.endsWith('\n'), 'unexpected operation structure in ' + path);
  return body;
}

// Bind the two existing operations to the sequence envelopes. All effects,
// guards, schedules and return expressions are authored in Edict.
function program(stage: string) {
  const [shared, ...intents] = readFileSync(join(here, 'src/Jim.edict'), 'utf8').split('\nintent ');
  assert.ok(shared, 'Jim source header missing');
  const [types, ...entries] = readFileSync(join(here, 'src/Obstruction.edict'), 'utf8').split('\nintent ');
  const extra = proof.includes(stage);
  if (extra) intents.push(...entries);
  if (branch.includes(stage)) return branchProgram(stage, shared, intents);
  const entry = intents.find(body => body.startsWith(stage + '('));
  assert.ok(entry, 'missing Jim intent ' + stage);
  const read = operation(join(here, '../observer/src/TextWindow.edict'));
  const replace = operation(join(rope, 'src/ReplaceRange.edict'))
    .replace(/input\.(warpId|bufferId|basisHeadId)\b/g, 'input.event.$1');
  const header = stage === 'apply' || stage === 'decide' ? shared : shared
    .replace(/^use module jedit\.text\.(closure|plan|proposal)@.*\n/gm, '')
    .replace(/type Pair = [\s\S]+?(?=type Outcome = )/, '');
  const decision = intents.find(body => body.startsWith('decide('));
  assert.ok(decision);
  const start = decision.indexOf('  let canonical:');
  const end = decision.indexOf('  // Terminals');
  assert.ok(start >= 0 && end > start, 'missing Jim decision guards');
  const current = decision.slice(start, end);
  const body = entry.replace('  // Include current state', current.trimEnd());
  const source = header + (extra ? types : '') + '\nintent ';
  const writes = replace.indexOf('  require p.code != plan.headMalformed()');
  assert.ok(writes > 0);
  return source + body.replace('  // Include TextWindow', read)
    .replace('  // Include ReplaceRange reads', replace.slice(0, writes))
    .replace('    // Include ReplaceRange writes', replace.slice(writes));
}

function branchProgram(stage: string, shared: string, intents: string[]) {
  const [types, ...entries] = readFileSync(join(here, 'src/BranchStep.edict'), 'utf8').split('\nintent ');
  const find = (name: string) => {
    const entry = intents.find(body => body.startsWith(name + '('));
    assert.ok(entry);
    return entry;
  };
  const header = shared.replace(/^use lawpack .*$/m, types.slice(types.indexOf('use lawpack'), types.indexOf('type BranchRequest')).trimEnd())
    .replace(/^use module jedit\.text\.(closure|plan|proposal)@.*\n/gm, '')
    .replace(/type Request = [\s\S]+?(?=type Projection = )/, '')
    .replace('type Event = {', 'type Event = { leftId: Id, rightId: Id,');
  const resolve = find('resolve').replace('resolve(', 'branchResolve(').replaceAll('text.jim', 'text.jimBranch');
  const entry = [...entries, resolve].find(body => body.startsWith(stage + '('));
  assert.ok(entry);
  const request = find('request');
  const guards = request.slice(request.indexOf('  let canonical:'), request.indexOf('  let startByte ='));
  const decision = find('decide');
  const current = decision.slice(decision.indexOf('  let canonical:'), decision.indexOf('  // Terminals'));
  const read = operation(join(here, '../observer/src/BranchWindow.edict'))
    .replaceAll('text.outgoing({ edgeType: ids.leftEdge()', 'text.childLinks({ edgeType: ids.leftEdge()')
    .replaceAll('text.outgoing({ edgeType: ids.rightEdge()', 'text.childLinks({ edgeType: ids.rightEdge()');
  return header + types.slice(types.indexOf('type BranchRequest')) + '\nintent ' + entry.replace('  // Include BranchWindow', read)
    .replace('  // Include current state', current.trimEnd()).replace('  // Include request guards', guards.trimEnd());
}

function stageApplication(cwd: string, stage: string) {
  const base = JSON.parse(readFileSync(join(rope, 'edict.application.json'), 'utf8'));
  const shared: string[] = stage === 'apply' || stage === 'decide'
    ? base.sources.slice(1) : ['src/Identity.edict', 'src/Codec.edict', 'src/Octets.edict'];
  for (const path of shared) cpSync(join(rope, path), join(cwd, path));
  const entry = 'src/Jim.edict';
  writeFileSync(join(cwd, entry), program(stage));
  const application = { ...base, coordinate: 'jim.application@1', sources: [entry, ...shared] };
  writeFileSync(join(cwd, 'edict.application.json'), JSON.stringify(application, null, 2) + '\n');
}
