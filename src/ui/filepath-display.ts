import { posixIsAbsolute, posixRelative } from '../ports/posix-path.js';
import { FILEPATH_STYLE, type FilepathStyle } from '../ports/filepath-style.js';
const PARENT_SEGMENT = '..';
const ROOT_DISPLAY = '.';
export interface FilepathDisplayOptions { readonly filepathStyle?: FilepathStyle; readonly gitRoot?: string }
export function displayFilepath(path: string, options: FilepathDisplayOptions): string {
  if (options.filepathStyle === FILEPATH_STYLE.Absolute || options.gitRoot == null) return path;
  const local = posixRelative(options.gitRoot, path);
  if (posixIsAbsolute(local) || local === PARENT_SEGMENT || local.startsWith(`${PARENT_SEGMENT}/`)) return path;
  return local || ROOT_DISPLAY;
}
