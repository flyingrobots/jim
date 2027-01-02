import type { Plan } from '../jim-scale-guard/macos.ts';
import { Phase, type PhaseName } from './timing.ts';
const key = 'JIM_METRICS_PHASES';
const names = new Set<string>(Object.values(Phase));
const isPhase = (name: string): name is PhaseName => names.has(name);
export function metricSchedule(plan: Plan): readonly PhaseName[] {
  const phases = plan.env[key]?.split(',');
  if (!phases?.length || !phases.every(isPhase) || !(phases[0] === Phase.ColdImport || phases[0] === Phase.Reopen)) {
    throw new RangeError('missing or invalid frozen metric schedule');
  }
  return Object.freeze(phases);
}
export function withMetricSchedule(plan: Plan, phases: readonly PhaseName[]): Plan {
  const result = { ...plan, env: { ...plan.env, [key]: phases.join(',') } };
  metricSchedule(result);
  return result;
}
