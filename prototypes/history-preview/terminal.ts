import { emitKeypressEvents } from 'node:readline';
import { Scene, undo, redo, type Exercise } from './scene.ts';
import { frame } from './frame.ts';

const escape = '\x1b';
const enter = '\r';
const commandLimit = 16;

function command(scene: Scene, key: string) {
  if (key === enter) {
    if (scene.command === ':history') {
      scene.focus = scene.opened = true;
      scene.note = scene.inspection;
    } else scene.note = 'Try :history';
    scene.command = '';
  } else if (key === escape) scene.command = '';
  else if (key === '\b' || key === '\x7f') scene.command = scene.command.slice(0, -1);
  else if (/^[a-z]$/i.test(key) && scene.command.length < commandLimit) scene.command += key;
}

const actions = new Map<string, (scene: Scene) => void>([
  ['1', s => s.load(1)], ['2', s => s.load(2)], ['3', s => s.load(3)],
  ['?', s => { s.help = true; }], [':', s => { s.command = ':'; }],
  [escape, s => { s.focus = s.opened = false; s.note = ':history to reopen'; }],
  ['\t', s => s.toggle()], ['\x1b[Z', s => s.toggle()],
  ['u', s => s.reverse(undo)], ['\x12', s => s.reverse(redo)],
]);

const movement = new Map([['j', -1], ['k', 1], ['G', -Infinity]]);

export function press(scene: Scene, key: string) {
  if (scene.command) return command(scene, key);
  if (scene.help) {
    if (key === escape || key === '?') scene.help = false;
    return;
  }
  const twice = scene.prefix && key === 'g';
  scene.prefix = scene.focus && key === 'g' && !twice;
  const action = actions.get(key);
  if (action) return action(scene);
  if (!scene.focus) return;
  if (key === enter) scene.confirm();
  else scene.move(twice ? Infinity : movement.get(key) ?? 0);
}

const aliases = new Map([['up', 'k'], ['down', 'j'], ['enter', enter], ['return', enter]]);

export function run(exercise: Exercise) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY) throw new Error('Run in an interactive terminal');
  const scene = new Scene(exercise);
  const paint = () => {
    const lines = frame(scene, stdout.columns, stdout.rows);
    stdout.write('\x1b[H' + lines.map(line => highlight(line, scene)).join('\r\n'));
  };
  process.once('exit', () => {
    stdin.setRawMode(false);
    stdout.write('\x1b[?25h\x1b[?1049l');
  });
  stdin.setRawMode(true);
  stdout.write('\x1b[?1049h\x1b[?25l');
  emitKeypressEvents(stdin);
  stdin.on('keypress', (_text, key) => {
    if (key.sequence === '\x03' || (key.sequence === 'q' && !scene.command)) process.exit();
    press(scene, aliases.get(key.name) ?? key.sequence);
    paint();
  });
  stdout.on('resize', paint);
  paint();
}

function highlight(line: string, scene: Scene) {
  const mark = '\x1b[1;7m$&\x1b[0m';
  const bold = '\x1b[1m$&\x1b[0m';
  return line.replace(/› E.+$/, scene.focus ? mark : bold)
    .replace(/ HISTORY (?= DEMO)/, scene.focus ? mark : bold)
    .replace(/LIVE EDITOR|Esc  Back/, mark)
    .replace(/PREVIEW S\d+|Inspecting E\d+/g, bold);
}
