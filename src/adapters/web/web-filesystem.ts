import {
  EditorFileLoadKinds,
  directoryEditorFile,
  missingEditorFile,
  type EditorFileLoadResult,
  type EditorFilePort,
} from '../../ports/editor-file.js';
import { editorFileFingerprintFromText } from '../../ports/editor-file-fingerprint.js';
import {
  FilePreviewKinds,
  FILE_PREVIEW_MAX_LINES,
  type FilePreviewResult,
  type FilePreviewSource,
} from '../../ports/file-preview.js';
import {
  FileEntryKinds,
  type DirectoryAction,
  type DirectoryIssue,
  type FileEntry,
  type FileSystemPort,
} from '../../ports/file-system.js';
import { normalizePosix, posixBasename, posixDirname, posixJoin, posixResolve } from '../../ports/posix-path.js';
import { EchoTextHostBasisKinds, EchoTextHostOutcomeKinds, type EchoTextContractHostPort } from '../../ports/echo-text-contract-host.js';

export interface WebImport {
  readonly path: string;
  readonly content: string;
  readonly readOnly?: boolean;
  readonly expectedHeadId?: string;
}

export interface WebVirtualFile {
  content: string;
  readOnly: boolean;
}

export interface WebFileSystemBundle {
  readonly fileSystem: FileSystemPort;
  readonly editorFile: EditorFilePort;
  readonly filePreviewSource: FilePreviewSource;
  readonly importFile: (request: WebImport) => Promise<boolean>;
  readonly hasFile: (filePath: string) => boolean;
}

export interface WebFileSystemOptions {
  readonly echoHost?: EchoTextContractHostPort;
  readonly onSave?: (filePath: string, content: string) => undefined;
}

function seedVirtualFiles(
  initialFiles: Readonly<Record<string, { readonly content: string; readonly readOnly?: boolean }>>,
): Map<string, WebVirtualFile> {
  const files = new Map<string, WebVirtualFile>();
  for (const [rawPath, spec] of Object.entries(initialFiles)) {
    const norm = normalizePosix(rawPath);
    files.set(norm, { content: spec.content, readOnly: Boolean(spec.readOnly) });
  }
  return files;
}

function pushDirectoryEntry(
  out: FileEntry[],
  dirs: Set<string>,
  dir: string,
  fullPath: string,
  rest: string,
): void {
  const slash = rest.indexOf('/');
  if (slash < 0) {
    if (rest.length > 0) out.push({ kind: FileEntryKinds.File, name: rest, path: fullPath });
    return;
  }
  const subName = rest.slice(0, slash);
  if (dirs.has(subName)) return;
  dirs.add(subName);
  out.push({ kind: FileEntryKinds.Directory, name: subName, path: posixJoin(dir, subName) });
}

function collectDirectoryEntries(files: ReadonlyMap<string, WebVirtualFile>, cwd: string): readonly FileEntry[] {
  const dir = normalizePosix(cwd);
  const prefix = dir === '/' ? '/' : `${dir}/`;
  const dirs = new Set<string>();
  const out: FileEntry[] = dir === '/' ? [] : [{ kind: FileEntryKinds.Parent, name: '..', path: posixDirname(dir) }];
  for (const fullPath of files.keys()) {
    if (fullPath.startsWith(prefix)) {
      pushDirectoryEntry(out, dirs, dir, fullPath, fullPath.slice(prefix.length));
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function isVirtualDirectory(files: ReadonlyMap<string, WebVirtualFile>, normalized: string): boolean {
  const prefix = normalized === '/' ? '/' : `${normalized}/`;
  for (const fullPath of files.keys()) if (fullPath.startsWith(prefix)) return true;
  return false;
}

function canImport(files: ReadonlyMap<string, WebVirtualFile>, path: string): boolean {
  if (!path.startsWith('/') || path === '/' || path !== normalizePosix(path) || isVirtualDirectory(files, path)) return false;
  for (let parent = posixDirname(path); parent !== '/'; parent = posixDirname(parent)) {
    if (files.has(parent)) return false;
  }
  return true;
}

async function importFile(
  files: Map<string, WebVirtualFile>,
  host: EchoTextContractHostPort | undefined,
  { path, content, readOnly, expectedHeadId }: WebImport,
): Promise<boolean> {
  if (!host?.refreshBuffer || !canImport(files, path)) return false;
  const fingerprint = editorFileFingerprintFromText(content);
  const result = await host.refreshBuffer({
    bufferKey: path, projectionPath: path, initialText: content, expectedHeadId,
    hostBasis: { kind: EchoTextHostBasisKinds.File, sha256: fingerprint.digest, byteLength: fingerprint.byteLength },
  });
  if (result.kind === EchoTextHostOutcomeKinds.Obstructed) return false;
  files.set(path, { content, readOnly: readOnly ?? files.get(path)?.readOnly ?? false });
  return true;
}

const MISSING_EXPORT_SINK = 'Browser export sink unavailable.';

function createEditorFileAdapter(files: Map<string, WebVirtualFile>, opts: WebFileSystemOptions): EditorFilePort {
  return {
    loadEditorFile(filePath: string): EditorFileLoadResult {
      const normalized = normalizePosix(filePath);
      const entry = files.get(normalized);
      if (!entry) return isVirtualDirectory(files, normalized) ? directoryEditorFile(normalized) : missingEditorFile(normalized);
      return {
        kind: EditorFileLoadKinds.File,
        lines: entry.content.split('\n'),
        readOnly: entry.readOnly,
        fingerprint: editorFileFingerprintFromText(entry.content),
      };
    },
    saveEditorFile(filePath: string, lines: readonly string[]): void {
      const normalized = normalizePosix(filePath);
      if (files.get(normalized)?.readOnly) return;
      const content = lines.join('\n');
      if (!opts.onSave) throw new TypeError(MISSING_EXPORT_SINK);
      const result = opts.onSave(normalized, content);
      if (result !== undefined) {
        void Promise.resolve(result).catch(() => undefined);
        throw new TypeError('Export requires a synchronous sink returning undefined');
      }
      // Keep the exported file fingerprint available for the next save preflight.
      files.set(normalized, { content, readOnly: false });
    },
  };
}

function createPreviewAdapter(files: ReadonlyMap<string, WebVirtualFile>): FilePreviewSource {
  return {
    loadFilePreview(filePath: string): FilePreviewResult {
      const entry = files.get(normalizePosix(filePath));
      if (!entry) return { kind: FilePreviewKinds.Unavailable };
      const allLines = entry.content.split('\n');
      const truncated = allLines.length > FILE_PREVIEW_MAX_LINES;
      return {
        kind: FilePreviewKinds.Loaded,
        lines: truncated ? allLines.slice(0, FILE_PREVIEW_MAX_LINES) : allLines,
        truncated,
      };
    },
  };
}

export function createWebFileSystem(
  initialFiles: Readonly<Record<string, { readonly content: string; readonly readOnly?: boolean }>>,
  optionsOrOnSave?: WebFileSystemOptions['onSave'] | WebFileSystemOptions,
): WebFileSystemBundle {
  const opts = typeof optionsOrOnSave === 'function' ? { onSave: optionsOrOnSave } : optionsOrOnSave ?? {};
  const files = seedVirtualFiles(initialFiles);
  const fileSystem: FileSystemPort = {
    loadEntries: (cwd) => collectDirectoryEntries(files, cwd),
    describeDirectoryIssue: (_action: DirectoryAction, cwd: string, cause: Error | string): DirectoryIssue => ({
      title: `Directory unavailable: ${posixBasename(cwd)}`,
      message: typeof cause === 'string' ? cause : cause.message,
    }),
    dirname: posixDirname,
    join: posixJoin,
    resolve: posixResolve,
  };
  return {
    fileSystem,
    editorFile: createEditorFileAdapter(files, opts),
    filePreviewSource: createPreviewAdapter(files),
    importFile: request => importFile(files, opts.echoHost, request),
    hasFile: (filePath) => files.has(normalizePosix(filePath)),
  };
}
