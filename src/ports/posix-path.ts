export function posixExtname(filePath: string): string {
  const base = posixBasename(filePath);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot) : '';
}

export function posixBasename(filePath: string): string {
  const trimmed = filePath.endsWith('/') && filePath.length > 1 ? filePath.slice(0, -1) : filePath;
  const idx = trimmed.lastIndexOf('/');
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

export function posixDirname(filePath: string): string {
  const trimmed = filePath.endsWith('/') && filePath.length > 1 ? filePath.slice(0, -1) : filePath;
  const idx = trimmed.lastIndexOf('/');
  if (idx < 0) return '.';
  return idx === 0 ? '/' : trimmed.slice(0, idx);
}

export function posixJoin(...parts: readonly string[]): string {
  const joined = parts.filter((p) => p.length > 0).join('/');
  return normalizePosix(joined || '.');
}

/** Like Node's `path.posix.resolve` without a process working directory: the right-most absolute part wins. */
export function posixResolve(...parts: readonly string[]): string {
  let start = 0;
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (posixIsAbsolute(parts[i] ?? '')) {
      start = i;
      break;
    }
  }
  return posixJoin(...parts.slice(start));
}

function applySegment(stack: string[], seg: string, mode: 'absolute' | 'relative'): void {
  if (!seg || seg === '.') return;
  if (seg !== '..') {
    stack.push(seg);
    return;
  }
  if (stack.length > 0 && stack[stack.length - 1] !== '..') stack.pop();
  else if (mode === 'relative') stack.push('..');
}

export function normalizePosix(filePath: string): string {
  const mode = filePath.startsWith('/') ? 'absolute' : 'relative';
  const stack: string[] = [];
  for (const seg of filePath.split('/')) {
    applySegment(stack, seg, mode);
  }
  const res = (mode === 'absolute' ? '/' : '') + stack.join('/');
  return res || (mode === 'absolute' ? '/' : '.');
}

export function posixIsAbsolute(filePath: string): boolean {
  return filePath.startsWith('/');
}

export function posixRelative(fromPath: string, toPath: string): string {
  const fromParts = normalizePosix(fromPath).split('/').filter(Boolean);
  const toParts = normalizePosix(toPath).split('/').filter(Boolean);
  let i = 0;
  while (i < fromParts.length && i < toParts.length && fromParts[i] === toParts[i]) {
    i += 1;
  }
  const ups = Array.from({ length: fromParts.length - i }, () => '..');
  return [...ups, ...toParts.slice(i)].join('/');
}
