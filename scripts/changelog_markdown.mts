// SPDX-License-Identifier: Apache-2.0
// Python str.isspace includes the four information separators in addition to Unicode White_Space.
const space = /[\p{White_Space}\x1c-\x1f]/u;
const leading = new RegExp('^' + space.source + '+', 'u');
const trimStart = (text: string) => text.replace(leading, '');
function trimEnd(text: string) {
  let end = text.length;
  while (end && space.test(text[end - 1])) end--;
  return text.slice(0, end);
}
const trimMarkdown = (text: string) => trimStart(trimEnd(text));

const list = new RegExp('^((?:[-*+]|\\p{Nd}+[.)])' + space.source + '+)(.*)$', 'su');
const omission = new RegExp('^none:' + space.source + '*(.*)$', 'isu');
const heading = new RegExp('^ {0,3}#{1,6}' + space.source, 'u');
const sectionHeading = new RegExp('^##' + space.source + '+changelog' + space.source + '*$', 'iu');
const nextHeading = new RegExp('^#{1,2}' + space.source, 'u');
const entry = 'entry';
const omitted = 'none';
const empty = {kind:'empty',text:''};
const missing = {kind:'missing',text:''};
const malformed = (text: string) => ({kind:'malformed',text});
const margin = 3;
const nestedMargin = 5;
const strip = (text: string) => text.replace(/^\n+|\n+$/g,'');
const clean = (text: string) => text.replaceAll('\r\n','\n').replace(/<!--.*?-->/gs,'').split('\n');
type Line = { text:string; outside:boolean; nested:boolean; closing:boolean };

function scan(lines: string[]) {
  const marked: Line[] = [];
  let closer: RegExp | undefined;
  let inList = false;
  let nested = false;
  for (const text of lines) {
    if (closer) {
      const closing = closer.test(text);
      marked.push({ text, outside:false, nested, closing });
      if (closing) closer = undefined;
      continue;
    }
    if (text && !text.startsWith(' ')) inList = list.test(text);
    const opener = /^( *)([\x60]{3,}|~{3,})/.exec(text);
    const opens = opener && opener[1].length <= (inList ? nestedMargin : margin);
    nested = Boolean(opens && opener[1].length > margin);
    marked.push({ text, outside:!opens, nested, closing:false });
    if (opens) {
      const fence = opener[2];
      closer = new RegExp('^ {0,' + (nested ? nestedMargin : margin) + '}' + fence[0] + '{' + fence.length + ',}' + space.source + '*$', 'u');
    }
  }
  return { marked, unfinished:Boolean(closer) };
}

function classify(lines: string[]) {
  const { marked, unfinished } = scan(lines);
  const text = strip(lines.map(trimEnd).join('\n')).replace(/\n{3,}/g,'\n\n');
  if (!trimMarkdown(text)) return empty;
  if (unfinished) return malformed('an unclosed code fence');
  if (text.includes('<!--')) return malformed('an unterminated \x60<!--\x60 comment');
  if (marked.some(line => line.outside && heading.test(line.text))) return malformed('a heading inside the section');
  const match = omission.exec(trimMarkdown(text));
  if (!match) return { kind:entry, text };
  const reason = trimMarkdown(match[1]);
  if (reason.includes('\n\n') || reason.split('\n').some(line => list.test(trimStart(line)) || omission.test(trimStart(line)))) {
    return malformed('entries after \x60none:\x60');
  }
  return reason ? {kind:omitted,text:reason} : empty;
}

export function extract(body: string) {
  const lines = clean(body);
  const { marked } = scan(lines);
  const start = marked.findIndex(line => line.outside && sectionHeading.test(line.text));
  if (start < 0) return missing;
  const end = marked.findIndex((line,i) => i > start && line.outside && nextHeading.test(line.text));
  return classify(lines.slice(start+1,end < 0 ? undefined : end));
}

export function parseFragment(raw: string) {
  if (/[\0\ufeff]|\r(?!\n)/.test(raw)) throw Error('invalid fragment encoding');
  const lines = clean(raw);
  const section = classify(lines);
  if (section.kind !== entry && section.kind !== omitted) throw Error(section.kind + ' fragment ' + section.text);
  if (section.kind === entry && scan(lines).marked.some(line => line.outside && omission.test(trimMarkdown(line.text)))) {
    throw Error('mixed omission and public entry');
  }
  return section;
}

function blocks(text: string) {
  const { marked, unfinished } = scan(text.split('\n'));
  if (unfinished) throw Error('unclosed code fence in entry');
  const result: Line[][] = [[]];
  for (const line of marked) {
    if (line.outside && !trimMarkdown(line.text)) result.push([]);
    else result[result.length-1].push(line);
  }
  return result.filter(block => block.length);
}

function continuation(line: Line) {
  if (!line.text || line.nested) return line.text;
  return '  ' + (line.closing ? line.text.replace(/^ +/,'') : line.text);
}

export function renderEntry(number: number | bigint, text: string, reconstructed = false) {
  const ref = '(#' + number + ')' + (reconstructed ? ' **Reconstructed**' : '');
  const out: string[] = [];
  for (const block of blocks(text)) {
    const first = block[0];
    if (first.outside && list.test(first.text)) {
      for (const line of block) {
        const top = line.outside && list.exec(line.text);
        out.push(top ? top[1] + ref + ' ' + top[2] : line.text);
      }
      continue;
    }
    if (out.length) out.push('');
    else if (!first.outside) out.push('- ' + ref,'');
    else {
      out.push('- ' + ref + ' ' + first.text);
      block.shift();
    }
    for (const line of block) out.push(continuation(line));
  }
  return out;
}

export function formatRelease(version: string,date: string,entries: string[]) {
  const heading = '## [' + version + '] - ' + date + '\n';
  return entries.length ? heading + '\n' + entries.join('\n') + '\n' : heading;
}

export function renderRelease(version: string,date: string,prs: {number:number;body:string|null}[]) {
  const entries: string[] = [];
  const absent: number[] = [];
  for (const pr of prs) {
    const section = pr.body === null ? missing : extract(pr.body);
    if (section.kind === entry) entries.push(...renderEntry(pr.number,section.text));
    else if (section.kind !== omitted) absent.push(pr.number);
  }
  return {text:formatRelease(version,date,entries),missing:absent};
}

export function insertRelease(original: string, section: string) {
  const changelog = original.endsWith('\n') ? original : original + '\n';
  const [heading,...rest] = section.split('\n');
  const entries = strip(rest.join('\n'));
  const version = heading.split(']')[0] + ']';
  const lines = changelog.split('\n');
  const {marked,unfinished} = scan(lines);
  if (unfinished) throw Error('unclosed code fence in CHANGELOG.md');
  const existing = marked.findIndex(line => line.outside && line.text.startsWith(version));
  const index = existing >= 0 ? existing : marked.findIndex(line => line.outside && /^## \[?Unreleased\]?[ \t]*$/i.test(line.text));
  if (index < 0) throw Error('CHANGELOG.md has no \x60## Unreleased\x60 heading');
  const next = marked.findIndex((line,i) => i > index && line.outside && line.text.startsWith('## '));
  const prefix = lines.slice(0,index+1).join('\n') + '\n';
  const body = strip(lines.slice(index+1,next < 0 ? undefined : next).join('\n'));
  if (existing >= 0) {
    if (trimEnd(lines[index]) !== trimEnd(heading)) throw Error('Conflicting release date: pass its --date');
    if (!entries || body === entries || body.startsWith(entries + '\n')) return changelog;
    return prefix + '\n' + entries + '\n' + changelog.slice(prefix.length);
  }
  const release = [heading,entries,body].filter(Boolean).join('\n\n') + '\n';
  return prefix + '\n' + release + (next < 0 ? '' : '\n' + lines.slice(next).join('\n'));
}

export function checkMessage(section: ReturnType<typeof extract>) {
  if (section.kind === missing.kind) return 'The PR description is missing a `## Changelog` section (a line reading exactly `## Changelog`).';
  if (section.kind === empty.kind) return 'The `## Changelog` section is empty: describe the change, or write `none: <reason>`.';
  if (section.kind === 'malformed') return 'The `## Changelog` section has ' + section.text + '; `none: <reason>` must be the whole section.';
  return null;
}
