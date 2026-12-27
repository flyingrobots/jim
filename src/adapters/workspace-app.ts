import { createFooterPreferences } from './footer-preferences.js';
import type { FooterPreferencesPort } from '../ports/footer-preferences.js';
import { filePreviewSource } from './file-preview.js';
import { FileSystemPortAdapter } from './filesystem.js';
import { createWorkspaceRuntime } from '../app/workspace/runtime.js';
import { createRaytracerProfilerPort } from './raytracer-profiler.js';
import { editorFilePort } from './editor-file.js';
import { createGraftSessionPort } from './graft-api-session.js';
import {
  createGraftDiagnosticsPort,
  createGraftSourceHighlighter,
} from './graft-source-highlighter.js';
import { createInitialModelSnapshot } from './workspace-initial-model-snapshot.js';
import { createPerfApp } from './workspace-perf-app.js';
import type { WorkspaceProductionTextDependencies } from './workspace-production-text-dependencies.js';
import {
  createStartupFileDrawerAnimationCmd,
  createWorkspaceDrawerAnimationCmd,
  createWorkspaceNotificationTickCmd,
  createWorkspaceTimeTickCmd,
} from './workspace-animation-commands.js';
import { createJimSettingsPort } from './jim-settings.js';
import type { JimSettingsPort } from '../ports/jim-settings.js';

export interface WorkspaceAppOptions {
  jimSettings?: JimSettingsPort;
  initialColumns: number;
  initialRows: number;
  initialWorkingDirectory: string;
  perfEnabled: boolean;
  profileEnabled?: boolean;
  nowMs?: () => number;
  footerPreferences?: FooterPreferencesPort;
  seed?: ReturnType<typeof createInitialModelSnapshot>;
}

export function createWorkspaceApp(
  options: WorkspaceAppOptions,
  productionText: WorkspaceProductionTextDependencies,
) {
  const nowMs = options.nowMs ?? (() => Date.now());
  const runtime = createWorkspaceRuntime(workspaceRuntimeDependencies(
    options,
    nowMs,
    productionText,
  ));
  return createPerfApp(workspaceRuntimeApp(runtime, productionText.history), {
    initialPerfVisible: options.perfEnabled,
  });
}

function workspaceRuntimeDependencies(
  options: WorkspaceAppOptions,
  nowMs: () => number,
  productionText: WorkspaceProductionTextDependencies,
) {
  const editorFile = editorFilePort;
  const footerPreferences = options.footerPreferences ?? createFooterPreferences();
  const graftDiagnostics = createGraftDiagnosticsPort();
  const graftSession = createGraftSessionPort();
  const sourceHighlighter = createGraftSourceHighlighter();
  return {
    footerPreferences,
    jimSettings: options.jimSettings ?? createJimSettingsPort(),
    filePreviewSource,
    initialColumns: options.initialColumns,
    initialRows: options.initialRows,
    initialWorkingDirectory: options.initialWorkingDirectory,
    fileSystem: FileSystemPortAdapter,
    editorFile,
    graftDiagnostics,
    productionTextSession: productionText.productionTextSession,
    receiptLog: productionText.receiptLog,
    graftSession,
    sourceHighlighter,
    previewHighlighter: sourceHighlighter,
    profiler: createRaytracerProfilerPort(nowMs),
    profileOnStartup: options.profileEnabled ?? false,
    initialModel: {
      ...(options.seed ?? createInitialModelSnapshot(nowMs(), options.initialWorkingDirectory)),
      footerLayout: footerPreferences.loadLayout(),
      filepathStyle: footerPreferences.loadFilepaths(),
    },
    nowMs,
    createTimeTickCmd: createWorkspaceTimeTickCmd,
    createNotificationTickCmd: createWorkspaceNotificationTickCmd,
    createDrawerAnimationCmd: createWorkspaceDrawerAnimationCmd,
    createStartupFileDrawerAnimationCmd,
  };
}

function workspaceRuntimeApp(
  runtime: ReturnType<typeof createWorkspaceRuntime>,
  history: WorkspaceProductionTextDependencies['history'],
) {
  return {
    init: runtime.init,
    update: (...[message, model]: Parameters<typeof runtime.update>) => {
      const result = runtime.update(message, model);
      history?.synchronize(model, message, result[0]);
      return result;
    },
    view: runtime.view,
    routeRuntimeIssue: runtime.routeRuntimeIssue,
  };
}
