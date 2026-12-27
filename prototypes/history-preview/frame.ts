import { previewHint, state, unavailable, type Scene } from './scene.ts';

const minimumWidth = 24, minimumHeight = 12, wideWidth = 76;
const tallHeight = 18, diffHeight = 15, footerHeight = 3;
const gutterWidth = 54, compactWidth = 48, fullHints = 68;

class Canvas {
  readonly lines: string[];
  readonly width: number;
  readonly height: number;
  readonly pad: number;
  readonly wide: boolean;
  readonly split: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.lines = Array.from({ length: height }, () => ' '.repeat(width));
    this.pad = width >= gutterWidth ? 2 : 0;
    this.wide = width >= wideWidth;
    const minDrawer = 39, maxDrawer = 56;
    this.split = width - Math.max(minDrawer, Math.min(maxDrawer, Math.floor(width / 2)));
  }

  put(y: number, x: number, text: string) {
    const line = this.lines[y];
    if (!line || x >= this.width - 1) return;
    const part = text.slice(0, this.width - x - 1);
    this.lines[y] = line.slice(0, x) + part + line.slice(x + part.length);
  }
}

function editor(c: Canvas, s: Scene, shown: string) {
  const { height: h, pad } = c;
  const title = s.preview ? ' PREVIEW ' + state(s.pick) + ' ' : ' EDITOR ';
  c.put(0, pad, s.focus ? title : ' LIVE EDITOR ');
  c.put(0, pad + 15, 'greeting.txt');
  c.put(2, pad, '  1   ' + shown);
  for (let y = 3; y < h - 4; y++) c.put(y, pad, '  ~');
  if (s.preview && s.focus && h >= diffHeight && !s.partial) {
    c.put(5, pad, 'IF YOU PRESS ENTER');
    c.put(6, pad, s.live === shown ? 'No text change' : '− ' + s.live);
    if (s.live !== shown) c.put(7, pad, '+ ' + shown);
  }
  const end = c.wide && s.opened ? c.split : c.width;
  const labWidth = 35;
  if (h >= tallHeight && end >= labWidth) {
    c.put(h - 8, pad, 'JIM   /   HISTORY LAB');
    c.put(h - 7, pad, 'Sample data only. No file writes.');
    c.put(h - 5, pad, '1  Reset    2  Redo    3  Partial');
  }
  if (c.wide && s.opened) {
    for (let y = 0; y < h - footerHeight; y++) c.put(y, c.split - 1, '│');
  }
}

function details(c: Canvas, s: Scene, x: number, bottom: number) {
  const row = s.selected;
  const reverse = s.rows.find(event => event.source === s.pick);
  const relation = [row.source && 'Reverses E' + row.source,
    reverse && 'Reversed by E' + reverse.number].filter(Boolean).join('  ');
  const inspecting = 'Inspecting E' + s.pick;
  if (c.height >= tallHeight) {
    c.put(bottom, x, '─'.repeat(c.width - x - 1));
    c.put(bottom + 1, x, inspecting);
    c.put(bottom + 2, x, 'Before   ' + (row.before || '(empty)'));
    c.put(bottom + 3, x, 'After    ' + row.after);
  } else c.put(bottom, x, inspecting);
  c.put(c.height - 4, x, relation || row.title);
}

function drawer(c: Canvas, s: Scene, shown: string) {
  const x = c.wide ? c.split + 1 : c.pad;
  const width = c.width - x - 1;
  const stacked = s.preview && !c.wide;
  c.put(0, x, stacked ? 'PREVIEW ' + state(s.pick) : ' HISTORY ');
  c.put(0, x + (stacked ? 13 : 10), 'DEMO ' + s.scenario);
  if (stacked) c.put(1, x, shown);
  const countThreshold = 32;
  if (width > countThreshold) c.put(0, c.width - 14, String(s.rows.length).padStart(4) + ' loaded');
  const summary = s.summary();
  ['Live', 'Undo', 'Redo'].forEach((label, index) => {
    const y = index + (stacked ? 2 : 1);
    c.put(y, x, label);
    c.put(y, x + 6, summary[index] ?? '');
  });
  const start = (c.height >= diffHeight ? 5 : 4) + Number(stacked);
  const bottom = c.height - footerHeight - (c.height >= tallHeight ? 5 : 2);
  if (c.height >= diffHeight) c.put(start - 1, x, '─'.repeat(width));
  const slots = bottom - start;
  const index = s.last.number - s.pick;
  const offset = Math.max(0, Math.min(index - Math.floor(slots / 2), s.rows.length - slots));
  s.rows.toReversed().slice(offset, offset + slots).forEach((row, i) => {
    const line = (row.number === s.pick ? '›' : ' ') + ' E' + row.number + '  ' + row.title;
    c.put(start + i, x, line.slice(0, width - 5).padEnd(width - 4) + state(row.number));
  });
  details(c, s, x, bottom);
}

function help(c: Canvas, s: Scene) {
  const restore = s.partial ? unavailable : 'Enter Restore as new';
  const lines = [
    s.preview ? 'j/k   Preview older/newer' : 'j/k   Older / newer',
    'gg/G  First / last row',
    s.preview ? 'Tab   Live / preview' : 'Tab   Switch focus',
    s.preview ? restore : 'Esc   Back / close',
    ':history   Reopen', 'u     Undo in editor', '^R    Redo in editor',
    '1     New edit', '2     Redo example', '3     Partial history', 'q     Quit demo',
  ];
  lines.forEach((line, i) => c.put(i, c.pad, line));
  c.put(c.height - 1, c.pad, 'Esc  Back');
}

function hint(s: Scene, width: number) {
  if (width < (s.preview ? fullHints : compactWidth)) {
    if (!s.focus) return 'u  ^R';
    return s.preview ? 'j/k   Esc' : 'Esc Close';
  }
  if (!s.focus) return s.opened ? 'u Undo  ^R Redo  Tab Focus' : ':history  Open';
  if (!s.preview) return 'j/k Move  Tab Focus  Esc Close';
  return s.partial ? 'j/k Preview  Tab Live  Esc Cancel' : 'j/k Preview  Enter Restore  Tab Live  Esc Cancel';
}

export function frame(s: Scene, width: number, height: number) {
  const c = new Canvas(width, height);
  if (width < minimumWidth || height < minimumHeight) {
    c.put(0, 0, 'Resize to 24 x 12');
    c.put(1, 0, 'q  Quit');
  } else if (s.help) help(c, s);
  else {
    const shown = s.preview && s.focus ? s.selected.after : s.live;
    if (!s.focus || c.wide) editor(c, s, shown);
    if (s.opened && (c.wide || s.focus)) drawer(c, s, shown);
    c.put(height - footerHeight, 0, '─'.repeat(width - 1));
    const short = width < compactWidth && s.note === previewHint;
    c.put(height - 2, c.pad, s.command || (short ? 'Enter restores as new' : s.note));
    const quitThreshold = 28;
    c.put(height - 1, c.pad, hint(s, width) + (s.preview && width < quitThreshold ? '  ? Help  q' : '  ? Help  q Quit'));
  }
  return c.lines;
}
