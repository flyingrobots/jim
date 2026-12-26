import {
  animate,
  type Cmd,
  type SpringConfig,
} from '@flyingrobots/bijou-tui';
import { createNotificationTickCmd } from '../ui/feedback.js';
import type { DrawerKind } from '../ui/drawer-layout.js';
import { WorkspaceMessageTypes, type WorkspaceMsg } from '../app/workspace/msg.js';

const INITIAL_TIME_SECONDS = 0;
const DRAWER_DURATION_MS = 160;
// The startup drawer animates its open fraction from 0 to 1, so the spring
// works in normalised units: mass is 1 (dimensionless), stiffness is in
// 1/s^2 per unit mass, damping in 1/s per unit mass, and precision is a
// fraction of the drawer's travel (0.1%), applied by bijou to both the offset
// and the velocity. Stiffness 170 matches bijou's default spring. The damping
// ratio is 1 (critical damping, damping = 2 * sqrt(stiffness * mass)), the
// fastest response that never overshoots, so the drawer opens without bounce
// and settles in about 1.1 s at 60 frames per second.
const STARTUP_FILE_DRAWER_SPRING_MASS = 1;
const STARTUP_FILE_DRAWER_SPRING_STIFFNESS = 170;
const STARTUP_FILE_DRAWER_SPRING_PRECISION = 0.001;
const CRITICAL_DAMPING_COEFFICIENT = 2;
export const STARTUP_FILE_DRAWER_DAMPING_RATIO = 1;
export const STARTUP_FILE_DRAWER_SPRING = {
  mass: STARTUP_FILE_DRAWER_SPRING_MASS,
  stiffness: STARTUP_FILE_DRAWER_SPRING_STIFFNESS,
  damping:
    STARTUP_FILE_DRAWER_DAMPING_RATIO *
    CRITICAL_DAMPING_COEFFICIENT *
    Math.sqrt(
      STARTUP_FILE_DRAWER_SPRING_STIFFNESS * STARTUP_FILE_DRAWER_SPRING_MASS,
    ),
  precision: STARTUP_FILE_DRAWER_SPRING_PRECISION,
} satisfies SpringConfig;

export function createWorkspaceTimeTickCmd(): Cmd<WorkspaceMsg> {
  return (emit, capabilities) => {
    let timeSeconds = INITIAL_TIME_SECONDS;
    return capabilities.onPulse((dt) => {
      timeSeconds += dt;
      emit({
        type: WorkspaceMessageTypes.TimeTick,
        time: timeSeconds,
      });
    });
  };
}

export function createWorkspaceNotificationTickCmd(): Cmd<WorkspaceMsg> {
  return createNotificationTickCmd((atMs) => ({
    type: WorkspaceMessageTypes.NotificationTick,
    atMs,
  }));
}

export function createWorkspaceDrawerAnimationCmd(
  kind: DrawerKind,
  from: number,
  to: number,
): Cmd<WorkspaceMsg>[] {
  return [
    animate<WorkspaceMsg>({
      type: 'tween',
      from,
      to,
      duration: DRAWER_DURATION_MS,
      onFrame: (value) => ({ type: WorkspaceMessageTypes.DrawerProgress, kind, value }),
    }),
  ];
}

export function createStartupFileDrawerAnimationCmd(
  from: number,
  to: number,
): Cmd<WorkspaceMsg>[] {
  return [
    animate<WorkspaceMsg>({
      from,
      to,
      spring: STARTUP_FILE_DRAWER_SPRING,
      onFrame: (value) => ({
        type: WorkspaceMessageTypes.StartupFileDrawerProgress,
        value,
      }),
    }),
  ];
}
