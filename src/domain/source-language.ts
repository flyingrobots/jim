/** Language names by file extension, for the status line. Names are not translated. */
const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = Object.freeze({
  rs: 'Rust',
  ts: 'TypeScript',
  tsx: 'TypeScript',
  js: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  jsx: 'JavaScript',
  json: 'JSON',
  md: 'Markdown',
  py: 'Python',
  go: 'Go',
  c: 'C',
  h: 'C',
  cpp: 'C++',
  hpp: 'C++',
  java: 'Java',
  rb: 'Ruby',
  sh: 'Shell',
  bash: 'Shell',
  toml: 'TOML',
  yaml: 'YAML',
  yml: 'YAML',
  html: 'HTML',
  css: 'CSS',
  graphql: 'GraphQL',
  sql: 'SQL',
});
const EXTENSION_SEPARATOR = '.';
const PATH_SEPARATOR = '/';
const NOT_FOUND = -1;

/** The language a path's extension names, or undefined when it names none. */
export function sourceLanguageForPath(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf(PATH_SEPARATOR) + 1);
  const dot = name.lastIndexOf(EXTENSION_SEPARATOR);
  if (dot === NOT_FOUND) return undefined;
  return LANGUAGE_BY_EXTENSION[name.slice(dot + 1).toLowerCase()];
}
