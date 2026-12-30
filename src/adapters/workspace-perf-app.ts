import {
  perfOverlaySurface,
  type Surface,
} from "@flyingrobots/bijou";
import {
  compositeSurface,
  type App,
  type ViewOutput,
} from "@flyingrobots/bijou-tui";
import type { WorkspaceModel } from "../app/workspace/model.js";
import type { WorkspaceMsg } from "../app/workspace/msg.js";

const MINIMUM_SURFACE_DIMENSION = 0;
const SURFACE_METHODS: readonly (keyof Surface)[] = [
  "clear",
  "get",
  "set",
  "setRGB",
  "fill",
  "blit",
  "transform",
  "getRow",
  "setRow",
  "clone",
];

export interface PerfAppOptions {
  readonly initialPerfVisible: boolean;
}

export function createPerfApp(
  realApp: App<WorkspaceModel, WorkspaceMsg>,
  options: PerfAppOptions,
): App<WorkspaceModel, WorkspaceMsg> {
  return {
    init: () => {
      const [model, cmds] = realApp.init();
      return [
        {
          ...model,
          perfVisible: options.initialPerfVisible || model.perfVisible,
        },
        cmds,
      ];
    },
    update: realApp.update,
    view: (model) => {
      const viewOutput = realApp.view(model);
      const surface = toSurfaceView(viewOutput);
      if (model.perfVisible) {
        const memory = process.memoryUsage();
        return compositeSurface(surface, perfOverlays(model, memory));
      }
      return surface;
    },
    routeRuntimeIssue: realApp.routeRuntimeIssue,
  };
}

function perfOverlays(model: WorkspaceModel, memory: NodeJS.MemoryUsage) {
  const perfSurface = jeditPerfSurface(model, memory);
  return [{ content: "", surface: perfSurface, row: 0, col: 0 }];
}

function jeditPerfSurface(
  model: WorkspaceModel,
  memory: NodeJS.MemoryUsage,
): Surface {
  return perfOverlaySurface(
    {
      width: model.columns,
      height: model.rows,
      fps: model.frameTimeMs <= 0 ? 0 : Math.round(1000 / model.frameTimeMs),
      frameTimeMs: model.frameTimeMs,
      frameTimeHistory: model.frameTimeHistory,
      heapUsedMB: bytesToMegabytes(memory.heapUsed),
      rssMB: bytesToMegabytes(memory.rss),
    },
    {
      title: "jedit perf",
    },
  );
}

function bytesToMegabytes(bytes: number): number {
  return bytes / 1024 / 1024;
}

function toSurfaceView(viewOutput: ViewOutput): Surface {
  if (isSurface(viewOutput)) {
    return viewOutput;
  }
  throw new WorkspacePerfOverlayError(
    "perf overlay requires surface view output",
  );
}

function isSurface(value: ViewOutput): value is Surface {
  return (
    value != null &&
    typeof value === "object" &&
    "cells" in value &&
    isSurfaceDimension(value.width) &&
    isSurfaceDimension(value.height) &&
    Array.isArray(value.cells) &&
    SURFACE_METHODS.every((method) => typeof value[method] === "function")
  );
}

function isSurfaceDimension(value: number): boolean {
  return Number.isSafeInteger(value) && value >= MINIMUM_SURFACE_DIMENSION;
}

class WorkspacePerfOverlayError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "WorkspacePerfOverlayError";
    if (Error.captureStackTrace != null) {
      Error.captureStackTrace(this, WorkspacePerfOverlayError);
    }
  }
}
