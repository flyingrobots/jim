import { evidenceBytes } from './manifest.ts';
import type { Plan } from './manifest.ts';
import { output, Unavailable } from './system.ts';
import type { Usage } from './trial.ts';
import { openVolume, freeBytes, canonical, within } from './volume.ts';

const KiB = 1024;
async function measureRoots(roots: string[]) {
  if (!roots.length) return 0;
  const lines = (await output('/usr/bin/du', ['-s', '-k', ...roots])).trimEnd().split('\n');
  if (lines.length !== roots.length) throw new Unavailable('incomplete inventory measurement');
  return lines.reduce((sum, line, index) => {
    const match = /^(\d+)\t(.+)$/.exec(line);
    if (!match || match[2] !== roots[index]) throw new Unavailable('unrecognized inventory measurement');
    return sum + Number(match[1]) * KiB;
  }, 0);
}
export class Storage {
  readonly plan: Plan;
  private volume: Awaited<ReturnType<typeof openVolume>> = null;
  constructor(plan: Plan) { this.plan = plan; }
  async prepare() {
    const { cwd, inventory: i } = this.plan;
    const roots = [...i.build, ...i.data, ...i.logs, ...i.evidence];
    await Promise.all([cwd, ...roots, ...i.backing].map(canonical));
    if (!roots.length || roots.some((p, ix) => p === '/' || roots.some((q, j) => ix !== j && within(p, q)))) {
      throw new Unavailable('missing or overlapping inventory roots');
    }
    this.volume = await openVolume(this.plan, roots);
  }
  async measure(streamed: number): Promise<Usage> {
    const measuredMs = performance.now();
    const i = this.plan.inventory;
    const backing = new Set(['/', ...i.backing]);
    if (this.plan.backingImage) backing.add(this.plan.backingImage);
    const [build, other, logs, quota, free] = await Promise.all([
      measureRoots(i.build), measureRoots([...i.data, ...i.evidence]), measureRoots(i.logs),
      this.volume?.(), Promise.all(Array.from(backing, async path => ({ path, bytes: await freeBytes(path) }))),
    ]);
    const pendingLogs = this.plan.streamBytes - streamed;
    return {
      measuredMs, build, logs: logs + streamed, data: other + logs + (quota?.used ?? 0) + streamed,
      free: Math.min(...free.map(f => f.bytes)), backing: free, quotaFree: quota?.free ?? null,
      pressure: quota?.pressure ?? false, pendingLogs, pendingBacking: (quota?.rewrite ?? 0) + pendingLogs + evidenceBytes, pendingData: (quota?.pending ?? 0) + pendingLogs + evidenceBytes,
    };
  }
}
