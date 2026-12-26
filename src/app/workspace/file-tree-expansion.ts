import type { Cmd, KeyMsg } from '@flyingrobots/bijou-tui';
import { DIRECTORY_ACTION_OPEN, FileEntryKinds, type FileEntry, type FileSystemPort } from '../../ports/file-system.js';
import { directoryChangeFailure, type DirectoryExpansionContext } from './directory-change-failure.js';
import {
  EMPTY_FILE_SEARCH, fileSearchEntries, fileSearchWithInput, selectedFileSearchEntry,
} from './file-search.js';
import type { WorkspaceModel } from './model.js';
import type { WorkspaceMsg } from './msg.js';
import { WorkspaceKeys } from './workspace-key.js';

export interface FileTreeNode {
  readonly depth: number;
  readonly parentPath?: string;
  readonly expanded: boolean;
}
const ROOT_DEPTH = 0;
const CHILD_DEPTH = 1;
const FIRST_CHILD_OFFSET = 1;
const COLLAPSE_KEYS = new Set<string>([WorkspaceKeys.ArrowLeft, WorkspaceKeys.H]);
const TOGGLE_KEYS = new Set<string>([WorkspaceKeys.Enter]);
const EXPAND_KEYS = new Set<string>([WorkspaceKeys.ArrowRight, WorkspaceKeys.L]);
type Result = [WorkspaceModel, Cmd<WorkspaceMsg>[]];

/**
 * The cwd's own entries, without rows the inline tree spliced in for expanded
 * folders. Commands, completion and the startup picker resolve names against
 * these so explorer state never changes which file `:e name` opens.
 */
export function cwdEntries(model: Pick<WorkspaceModel, 'entries' | 'fileTree'>): readonly FileEntry[] {
  const tree = model.fileTree;
  return tree == null ? model.entries : model.entries.filter((entry) => tree[entry.path]?.parentPath == null);
}

export function toggleFileTreeDirectory(model: WorkspaceModel, context: DirectoryExpansionContext): Result {
  const entry = selectedFileSearchEntry(model);
  if (entry?.kind !== FileEntryKinds.Directory) return [model, []];
  if (model.fileTree?.[entry.path]?.expanded) return [collapseDirectory(model), []];
  try { return [expandDirectory(model, context), []]; }
  catch (cause) {
    return directoryChangeFailure(model, entry.path, DIRECTORY_ACTION_OPEN, cause instanceof Error ? cause : String(cause), context);
  }
}

export function updateInlineDirectoryKey(msg: KeyMsg, model: WorkspaceModel, context: DirectoryExpansionContext): Result | undefined {
  const entry = selectedFileSearchEntry(model);
  if (COLLAPSE_KEYS.has(msg.key)) return collapseOrParent(model);
  if (entry?.kind !== FileEntryKinds.Directory) return undefined;
  if (TOGGLE_KEYS.has(msg.key)) return toggleFileTreeDirectory(model, context);
  if (!EXPAND_KEYS.has(msg.key)) return undefined;
  return expandOrEnterChild(model, context);
}

function expandOrEnterChild(model: WorkspaceModel, context: DirectoryExpansionContext): Result {
  const entry = model.entries[model.selectedIndex];
  if (entry == null) return [model, []];
  if (!model.fileTree?.[entry.path]?.expanded) return toggleFileTreeDirectory(model, context);
  const child = fileSearchEntries(model).find((row) => row.index > model.selectedIndex);
  const parentPath = child == null ? undefined : model.fileTree?.[child.entry.path]?.parentPath;
  return [parentPath === entry.path && child != null ? { ...model, selectedIndex: child.index } : model, []];
}

// Left/h never leave the tree: Backspace and Alt+Up own explorer-root navigation.
function collapseOrParent(model: WorkspaceModel): Result {
  const entry = selectedFileSearchEntry(model);
  const node = entry == null ? undefined : model.fileTree?.[entry.path];
  if (node?.expanded) return [collapseDirectory(model), []];
  const parent = model.entries.findIndex((candidate) => candidate.path === node?.parentPath);
  return [parent < 0 ? model : { ...model, selectedIndex: parent, fileHoveredIndex: undefined }, []];
}

function expandDirectory(model: WorkspaceModel, context: DirectoryExpansionContext): WorkspaceModel {
  const entry = model.entries[model.selectedIndex];
  if (entry == null) return model;
  const node = model.fileTree?.[entry.path] ?? { depth: ROOT_DEPTH, expanded: false };
  const paths = new Set(model.entries.map((row) => row.path));
  const children = context.fileSystem.loadEntries(entry.path).filter((row) => row.kind !== FileEntryKinds.Parent && !paths.has(row.path));
  const fileTree = { ...model.fileTree, [entry.path]: { ...node, expanded: true } };
  for (const child of children) fileTree[child.path] = { depth: node.depth + CHILD_DEPTH, parentPath: entry.path, expanded: false };
  const entries = [...model.entries.slice(0, model.selectedIndex + FIRST_CHILD_OFFSET), ...children,
    ...model.entries.slice(model.selectedIndex + FIRST_CHILD_OFFSET)];
  return { ...model, entries, fileTree, fileHoveredIndex: undefined };
}

function collapseDirectory(model: WorkspaceModel): WorkspaceModel {
  const entry = model.entries[model.selectedIndex];
  if (entry == null) return model;
  const node = model.fileTree?.[entry.path];
  if (node == null) return model;
  const end = descendantEnd(model, node.depth);
  const removed = new Set(model.entries.slice(model.selectedIndex + FIRST_CHILD_OFFSET, end).map((row) => row.path));
  const fileTree = Object.fromEntries(Object.entries(model.fileTree ?? {}).filter(([path]) => !removed.has(path)));
  fileTree[entry.path] = { ...node, expanded: false };
  const next = { ...model, fileTree, entries: [...model.entries.slice(0, model.selectedIndex + FIRST_CHILD_OFFSET), ...model.entries.slice(end)],
    fileHoveredIndex: undefined };
  const visible = fileSearchEntries(next);
  if (visible.some((row) => row.index === model.selectedIndex)) return { ...next, selectedIndex: model.selectedIndex };
  // Only an active filter can hide the collapsed folder: it matched the folder's
  // descendants alone, so the filter is cleared and the folder stays selected.
  return { ...fileSearchWithInput(next, EMPTY_FILE_SEARCH), selectedIndex: model.selectedIndex };
}

function descendantEnd(model: WorkspaceModel, depth: number, index = model.selectedIndex): number {
  let end = index + FIRST_CHILD_OFFSET;
  while (end < model.entries.length && rowDepth(model, end) > depth) end += FIRST_CHILD_OFFSET;
  return end;
}

function rowDepth(model: WorkspaceModel, index: number): number {
  const path = model.entries[index]?.path;
  return path == null ? ROOT_DEPTH : model.fileTree?.[path]?.depth ?? ROOT_DEPTH;
}

// An import adds at most one row to the visible tree. New intermediate
// directories start collapsed, and existing collapsed branches stay closed.
export function includeNewFile(model: WorkspaceModel, path: string, files: FileSystemPort): WorkspaceModel {
  let child = path;
  let parent = files.dirname(child);
  while (parent !== model.cwd && !model.fileTree?.[parent]?.expanded) {
    if (child === parent) return model;
    child = parent;
    parent = files.dirname(child);
  }
  if (model.entries.some(entry => entry.path === child)) return model;
  const siblings = files.loadEntries(parent).filter(entry => entry.kind !== FileEntryKinds.Parent);
  const position = siblings.findIndex(entry => entry.path === child);
  const entry = siblings[position];
  if (!entry) return model;
  const following = siblings[position + FIRST_CHILD_OFFSET];
  const index = following ? model.entries.findIndex(row => row.path === following.path) : endOfListing(model, parent);
  return insertRow(model, parent, entry, index);
}

function endOfListing(model: WorkspaceModel, parent: string): number {
  const node = model.fileTree?.[parent];
  if (!node) return model.entries.length;
  const parentIndex = model.entries.findIndex(row => row.path === parent);
  return descendantEnd(model, node.depth, parentIndex);
}

function insertRow(model: WorkspaceModel, parent: string, entry: FileEntry, index: number): WorkspaceModel {
  const entries = [...model.entries];
  entries.splice(index, 0, entry);
  const node = model.fileTree?.[parent];
  const fileTree = node ? {
    ...model.fileTree, [entry.path]: { depth: node.depth + CHILD_DEPTH, parentPath: parent, expanded: false },
  } : model.fileTree;
  const hovered = model.fileHoveredIndex == null ? undefined : model.entries[model.fileHoveredIndex];
  const next = {
    ...model, entries, fileTree,
    fileHoveredIndex: hovered ? entries.indexOf(hovered) : undefined,
  };
  const selected = model.entries[model.selectedIndex];
  return selected ? { ...next, selectedIndex: entries.indexOf(selected) } : fileSearchWithInput(next, model.fileSearch);
}
