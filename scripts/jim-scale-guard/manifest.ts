import { createHash } from 'node:crypto';
import { isAbsolute, normalize } from 'node:path';
import { sandboxArgs } from './confinement.ts';
import type { openVolume } from './volume.ts';
import { ceilings } from './trial.ts';

export const measureKey = 'host/services/jim-scale-measurement/';
export const guardVersion = 'jim-scale-guard/1';
export const evidenceBytes = 64 * 1024;
export const idleMs = 25;
export const sampleMs = 2_000;
export const controlVolumeBytes = 8 * 1024 * 1024;
export const teardownMs = 3_000;
export const privateMode = 'private-control';
export const productMode = 'product';
export interface Inventory {
  build: string[]; data: string[]; logs: string[]; evidence: string[]; backing: string[];
}
export interface Grant {
  mode: string; job: string; acquisition: string; key: string;
}
export interface Plan {
  version: string; ceilings: typeof ceilings; lease: Grant; inventory: Inventory;
  cwd: string; writableVolume: string | null; backingImage: string | null; streamBytes: number;
  argv: string[]; env: Record<string, string>; profile: string;
  terminal: "pipe" | "pty";
}
export type ImageIdentity = NonNullable<Awaited<ReturnType<typeof openVolume>>>['imageIdentity'];
function enforcementFor(copy: Plan) {
  return { profile: sandboxArgs(copy), imageFormat: 'UDRW', fs: 'hfs', evidenceBytes, sampleMs, teardownMs, controlVolumeBytes };
}
export interface FrozenTrial {
  plan: Plan; digest: string; image: ImageIdentity | null; enforcement: ReturnType<typeof enforcementFor>;
}
export function freezeTrial(plan: Plan): FrozenTrial { return sealManifest(plan, null); }
export function sealManifest(plan: Plan, image: ImageIdentity | null): FrozenTrial {
  const copy = structuredClone(plan);
  const enforcement = enforcementFor(copy);
  const digest = createHash('sha256').update(JSON.stringify({ plan: copy, image, enforcement })).digest('hex');
  return { plan: copy, image: structuredClone(image), enforcement, digest };
}
export function privateControl(cwd: string, argv: string[]): Plan {
  return {
    version: guardVersion, ceilings, lease: { mode: privateMode, key: '', job: '', acquisition: '' },
    inventory: { build: [], data: [], logs: [], evidence: [cwd], backing: [cwd] },
    cwd, writableVolume: null, backingImage: null, streamBytes: 4096, argv, env: {}, profile: 'disposable-control', terminal: 'pipe',
  };
}
const pathValid = (path: string) => typeof path === 'string' && isAbsolute(path)
  && normalize(path) === path && !/[\u0000-\u001f]/u.test(path);
function pathsValid(i: Inventory) {
  return [i.build, i.data, i.logs, i.evidence, i.backing]
    .every(paths => Array.isArray(paths) && paths.every(pathValid)) && i.backing.length > 0;
}
function custodyValid(plan: Plan) {
  const lease = plan.lease;
  if (lease.mode === privateMode) return plan.profile === 'disposable-control' && plan.inventory.evidence.length === 1;
  if (!plan.writableVolume || plan.profile === 'disposable-control') return false;
  const inventory = plan.inventory;
  if ([inventory.build, inventory.data, inventory.logs, inventory.evidence].some(roots => !roots.length)) return false;
  return lease.mode === productMode && lease.key === measureKey && lease.job.length > 0 && lease.acquisition.length > 0;
}
export function validManifest(frozen: FrozenTrial) {
  return validPlan(frozen) && (frozen.plan.writableVolume === null ? frozen.image === null : frozen.image != null);
}
export function validPlan(frozen: FrozenTrial) {
  const p = frozen.plan;
  return JSON.stringify(frozen.enforcement) === JSON.stringify(enforcementFor(p))
    && frozen.digest === sealManifest(p, frozen.image).digest && p.version === guardVersion
    && JSON.stringify(p.ceilings) === JSON.stringify(ceilings) && pathsValid(p.inventory) && custodyValid(p)
    && Buffer.byteLength(JSON.stringify(p)) <= evidenceBytes / 4
    && (p.writableVolume === null ? p.backingImage === null : typeof p.backingImage === 'string' && pathValid(p.backingImage))
    && pathValid(p.cwd) && (p.writableVolume === null || pathValid(p.writableVolume))
    && (p.terminal === "pipe" || p.terminal === "pty")
    && Array.isArray(p.argv) && p.argv.length > 0 && p.argv.every(a => typeof a === 'string' && !a.includes('\0'))
    && pathValid(p.argv[0] ?? '') && typeof p.profile === 'string' && p.profile.length > 0
    && Number.isSafeInteger(p.streamBytes) && p.streamBytes > 0 && p.streamBytes <= ceilings.logs
    && typeof p.env === 'object' && p.env !== null && !Array.isArray(p.env)
    && Object.entries(p.env).every(([name, value]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
      && typeof value === 'string' && !value.includes('\0'));
}
