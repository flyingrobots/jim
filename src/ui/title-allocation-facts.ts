export const TITLE_RAY_ALLOCATION_POSTURE = {
  Unmeasured: "unmeasured",
  Allocating: "allocating",
  BoundedAfterWarmup: "bounded-after-warmup",
  ZeroHotLoop: "zero-hot-loop",
} as const;

export type TitleRayAllocationPosture =
  (typeof TITLE_RAY_ALLOCATION_POSTURE)[keyof typeof TITLE_RAY_ALLOCATION_POSTURE];

export const TITLE_RAY_ALLOCATION_RENDERER = "title-braille-full";
const SAMPLED_RENDERER = "title-braille-sampled";
export const FULL_PHASE_COUNT = 1;
export const BRAILLE_PHASE_COUNTS = Object.freeze([FULL_PHASE_COUNT, 2, 4, 8]);
export const SCENE_SOURCE = { BuiltIn: "built-in", File: "file" } as const;

interface AllocationWorkload {
  readonly sceneName: string;
  readonly sceneSource: (typeof SCENE_SOURCE)[keyof typeof SCENE_SOURCE];
  readonly braillePhaseCount: number;
}

function allocationWorkload(input: AllocationWorkload): AllocationWorkload {
  const { sceneName, sceneSource, braillePhaseCount } = input;
  if (typeof sceneName !== "string" || !sceneName.trim()) {
    throw new RangeError("Expected a scene name.");
  }
  if (!Object.values(SCENE_SOURCE).includes(sceneSource)) {
    throw new RangeError("Expected a scene source.");
  }
  if (!BRAILLE_PHASE_COUNTS.includes(braillePhaseCount)) {
    throw new RangeError("Unsupported Braille phase count.");
  }
  return { sceneName, sceneSource, braillePhaseCount };
}

export const TITLE_RAY_ALLOCATION_RENDER_MODE = "braille";

export type TitleRayAllocationRenderMode =
  typeof TITLE_RAY_ALLOCATION_RENDER_MODE;

export interface TitleRayAllocationFacts extends AllocationWorkload {
  readonly renderer: typeof TITLE_RAY_ALLOCATION_RENDERER | typeof SAMPLED_RENDERER;
  readonly width: number;
  readonly height: number;
  readonly renderMode: TitleRayAllocationRenderMode;
  readonly warmupFrames: number;
  readonly measuredFrames: number;
  readonly posture: TitleRayAllocationPosture;
  readonly retainedHeapDeltaBytes?: number;
  readonly allocatedBytes?: number;
  readonly allocationEvents?: number;
  readonly notes: readonly string[];
}

export interface TitleRayAllocationFactsInput extends AllocationWorkload {
  readonly width: number;
  readonly height: number;
  readonly renderMode: string;
  readonly warmupFrames: number;
  readonly measuredFrames: number;
  readonly posture: TitleRayAllocationPosture;
  readonly retainedHeapDeltaBytes?: number;
  readonly allocatedBytes?: number;
  readonly allocationEvents?: number;
  readonly notes?: readonly string[];
}

const ZERO_MEASUREMENT = 0;

interface TitleRayAllocationMeasurements {
  readonly retainedHeapDeltaBytes: number | undefined;
  readonly allocatedBytes: number | undefined;
  readonly allocationEvents: number | undefined;
}

// Each posture is a claim, and these rules say which measurements support it.
// `unmeasured` carries no allocation counts and at most a zero retained-heap
// delta (a positive delta proves allocation). `allocating` needs one positive
// measurement. `bounded-after-warmup` needs a measured zero retained delta and
// measured allocation bytes and events. `zero-hot-loop` needs zero measured
// allocation bytes and events, with no positive retained delta.
const POSTURE_EVIDENCE: Readonly<
  Record<TitleRayAllocationPosture, (m: TitleRayAllocationMeasurements) => boolean>
> = {
  [TITLE_RAY_ALLOCATION_POSTURE.Unmeasured]: (m) =>
    m.allocatedBytes == null &&
    m.allocationEvents == null &&
    !isPositive(m.retainedHeapDeltaBytes),
  [TITLE_RAY_ALLOCATION_POSTURE.Allocating]: (m) =>
    isPositive(m.retainedHeapDeltaBytes) ||
    isPositive(m.allocatedBytes) ||
    isPositive(m.allocationEvents),
  [TITLE_RAY_ALLOCATION_POSTURE.BoundedAfterWarmup]: (m) =>
    m.retainedHeapDeltaBytes === ZERO_MEASUREMENT &&
    m.allocatedBytes != null &&
    m.allocationEvents != null,
  [TITLE_RAY_ALLOCATION_POSTURE.ZeroHotLoop]: (m) =>
    m.allocatedBytes === ZERO_MEASUREMENT &&
    m.allocationEvents === ZERO_MEASUREMENT &&
    !isPositive(m.retainedHeapDeltaBytes),
};

const MINIMUM_POSITIVE_INTEGER = 1;
const MINIMUM_NON_NEGATIVE_INTEGER = 0;

export function createTitleRayAllocationFacts(
  input: TitleRayAllocationFactsInput,
): TitleRayAllocationFacts {
  assertPositiveInteger(input.width, "width");
  assertPositiveInteger(input.height, "height");
  assertBrailleRenderMode(input.renderMode);
  assertNonNegativeInteger(input.warmupFrames, "warmupFrames");
  assertPositiveInteger(input.measuredFrames, "measuredFrames");
  assertTitleRayAllocationPosture(input.posture);
  const { retainedHeapDeltaBytes, allocatedBytes, allocationEvents } =
    titleRayAllocationMeasurements(input);
  assertPostureSupported(input.posture, {
    retainedHeapDeltaBytes,
    allocatedBytes,
    allocationEvents,
  });
  const workload = allocationWorkload(input);
  return {
    ...workload,
    renderer: workload.braillePhaseCount === FULL_PHASE_COUNT
      ? TITLE_RAY_ALLOCATION_RENDERER
      : SAMPLED_RENDERER,
    width: input.width,
    height: input.height,
    renderMode: TITLE_RAY_ALLOCATION_RENDER_MODE,
    warmupFrames: input.warmupFrames,
    measuredFrames: input.measuredFrames,
    posture: input.posture,
    ...(retainedHeapDeltaBytes == null ? {} : { retainedHeapDeltaBytes }),
    ...(allocatedBytes == null ? {} : { allocatedBytes }),
    ...(allocationEvents == null ? {} : { allocationEvents }),
    notes: [...(input.notes ?? [])],
  };
}

function assertPositiveInteger(value: number, fieldName: string): void {
  if (!Number.isInteger(value) || value < MINIMUM_POSITIVE_INTEGER) {
    throw new RangeError(`${fieldName} must be a positive integer.`);
  }
}

function assertNonNegativeInteger(value: number, fieldName: string): void {
  if (!Number.isInteger(value) || value < MINIMUM_NON_NEGATIVE_INTEGER) {
    throw new RangeError(`${fieldName} must be a non-negative integer.`);
  }
}

function optionalNonNegativeInteger(
  value: number | undefined,
  fieldName: string,
): number | undefined {
  if (value == null) {
    return undefined;
  }
  assertNonNegativeInteger(value, fieldName);
  return value;
}

function assertBrailleRenderMode(renderMode: string): void {
  if (renderMode !== TITLE_RAY_ALLOCATION_RENDER_MODE) {
    throw new RangeError("title allocation facts only support Braille mode.");
  }
}

function assertTitleRayAllocationPosture(
  posture: TitleRayAllocationPosture,
): void {
  if (!Object.values(TITLE_RAY_ALLOCATION_POSTURE).includes(posture)) {
    throw new RangeError("unknown title allocation posture.");
  }
}

function titleRayAllocationMeasurements(
  input: TitleRayAllocationFactsInput,
): TitleRayAllocationMeasurements {
  return {
    retainedHeapDeltaBytes: optionalNonNegativeInteger(
      input.retainedHeapDeltaBytes,
      "retainedHeapDeltaBytes",
    ),
    allocatedBytes: optionalNonNegativeInteger(
      input.allocatedBytes,
      "allocatedBytes",
    ),
    allocationEvents: optionalNonNegativeInteger(
      input.allocationEvents,
      "allocationEvents",
    ),
  };
}

function assertPostureSupported(
  posture: TitleRayAllocationPosture,
  measurements: TitleRayAllocationMeasurements,
): void {
  if (!POSTURE_EVIDENCE[posture](measurements)) {
    throw new RangeError(
      `title allocation posture ${posture} is not supported by its measurements.`,
    );
  }
}

function isPositive(value: number | undefined): boolean {
  return value != null && value > ZERO_MEASUREMENT;
}
