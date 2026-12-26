import { createWorkspaceRuntime } from '../app/workspace/runtime.js';
import { openWorkspaceFileEntry } from '../app/workspace/file-tree.js';
import { closeStartupFileModal } from '../app/workspace/startup-file-modal.js';
import type { WorkspaceRuntime, WorkspaceRuntimeResult } from '../app/workspace/workspace-runtime-dependencies.js';
import { FileEntryKinds } from '../ports/file-system.js';
import { normalizePosix, posixBasename } from '../ports/posix-path.js';
import type { WebFileSystemBundle } from '../adapters/web/web-filesystem.js';
import type { WebWorkspaceRuntimeDependencies } from './web-workspace-deps.js';

export interface JimBrowserRuntimeOptions {
  readonly fsBundle: WebFileSystemBundle;
  readonly initialFile?: string;
}

/**
 * The workspace runtime for a browser mount. When `initialFile` names a file
 * in the mount's virtual file system, startup opens it through the same path
 * as opening it from the file tree; otherwise startup is unchanged.
 */
export function createJimBrowserRuntime(
  deps: WebWorkspaceRuntimeDependencies,
  options: JimBrowserRuntimeOptions,
): WorkspaceRuntime {
  const runtime = createWorkspaceRuntime(deps);
  return {
    ...runtime,
    init: () => openInitialFile(deps, options, runtime.init()),
  };
}

function openInitialFile(
  deps: WebWorkspaceRuntimeDependencies,
  options: JimBrowserRuntimeOptions,
  started: WorkspaceRuntimeResult,
): WorkspaceRuntimeResult {
  if (options.initialFile === undefined) return started;
  const path = normalizePosix(options.initialFile);
  if (!options.fsBundle.hasFile(path)) return started;
  const [model, commands] = started;
  const [opened, openCommands] = openWorkspaceFileEntry(
    model,
    { kind: FileEntryKinds.File, name: posixBasename(path), path },
    deps.nowMs,
    deps,
  );
  return [closeStartupFileModal(opened), [...commands, ...openCommands]];
}
