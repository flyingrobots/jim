import { posixExtname } from '../../ports/posix-path.js';

const MARKDOWN_EXTENSIONS: ReadonlySet<string> = new Set([
  '.md',
  '.markdown',
] as const);

export function isMarkdownFile(path: string): boolean {
  return MARKDOWN_EXTENSIONS.has(posixExtname(path).toLowerCase());
}
