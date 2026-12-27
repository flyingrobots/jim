import { extname } from 'node:path';

const emphasis = '\x1b[1m$1\x1b[22m';
const patterns = {
  heading: /^(#{1,6})(?=\s)/u,
  command: /^(\\[A-Za-z]+)/u,
  source: /^(fn|let|const|function|class|export|import)\b/u,
  config: /^([\w.-]+)(?=\s*=)/u,
  plain: null,
};

function mode<const L extends string, R extends keyof typeof patterns>(language: L, render: R) {
  return Object.freeze({ language, render });
}

const plain = mode('text', 'plain');
const markdown = mode('markdown', 'heading');
const extensions = {
  '.md': markdown,
  '.markdown': markdown,
  '.tex': mode('tex', 'command'),
  '.rs': mode('rust', 'source'),
  '.ts': mode('typescript', 'source'),
  '.js': mode('javascript', 'source'),
  '.toml': mode('toml', 'config'),
  '.txt': plain,
};

export type FileMode = typeof extensions[keyof typeof extensions];
const byExtension = new Map<string, FileMode>(Object.entries(extensions));

export function fileModeFor(file: string): FileMode {
  return byExtension.get(extname(file).toLowerCase()) ?? plain;
}

export function paintPrefix(line: string, selection?: FileMode): string {
  const pattern = selection && patterns[selection.render];
  return pattern ? line.replace(pattern, emphasis) : line;
}
