export const drawer = Symbol(), instant = Symbol(), undo = Symbol(), redo = Symbol();
export type Exercise = typeof drawer | typeof instant;
const edit = 1, replay = 2, incomplete = 3;
type Example = typeof edit | typeof replay | typeof incomplete;
export const unavailable = 'Restore unavailable. Live text incomplete.';
export const previewHint = 'Preview only. Enter restores as a new change.';
export const state = (id: number) => 'S' + String(id).padStart(2, '0');

function change(number: number, title: string, before: string, after: string, source = 0) {
  return { number, title, before, after, source, restored: 0 };
}

function greeting(example: Example) {
  const rows = [
    change(1, 'Insert "hello"', '', 'hello'),
    change(2, 'Append " world"', 'hello', 'hello world'),
    change(3, 'Undo E2', 'hello world', 'hello', 2),
    example === replay ? change(4, 'Redo E3', 'hello', 'hello world', 3)
      : change(4, 'Append " James"', 'hello', 'hello James'),
  ];
  return example === incomplete ? rows.slice(1) : rows;
}

export class Scene {
  readonly preview: boolean;
  scenario: Example = edit;
  rows = greeting(edit);
  undo = 4;
  redo = 0;
  pick = 2;
  opened = true;
  focus = true;
  help = false;
  prefix = false;
  command = '';
  note = '';

  constructor(exercise: Exercise) {
    this.preview = exercise === instant;
    this.load(edit);
  }

  load(example: Example) {
    this.scenario = example;
    this.rows = greeting(example);
    this.undo = example === edit ? this.last.number : 0;
    this.redo = 0;
    this.pick = example === edit ? 2 : 3;
    this.opened = this.focus = true;
    this.prefix = false;
    this.note = this.preview ? this.inspection : 'Try u here, then Tab and u.';
    if (example === replay) this.note = 'E4 reverses the undo.';
    if (this.partial && !this.preview) this.note = 'Only E2 to E4 loaded.';
  }

  get partial() { return this.scenario === incomplete; }
  get live(): string { return this.partial ? 'hello again' : this.last.after; }
  get selected() { return this.event(this.pick); }
  get last() {
    const row = this.rows.at(-1);
    if (!row) throw new Error('Missing greeting');
    return row;
  }

  private event(id: number) {
    const row = this.rows.find(item => item.number === id);
    if (!row) throw new Error('Missing event E' + id);
    return row;
  }

  get inspection() {
    if (!this.preview) return 'Inspect only';
    if (this.partial) return unavailable;
    return this.selected.after === this.live ? 'Same text as live. No change needed.' : previewHint;
  }

  summary() {
    if (this.partial) return ['S09  outside', 'E7   outside', 'Unknown'];
    const empty = this.scenario === replay ? 'Unknown' : 'Nothing to undo';
    return [state(this.last.number) + '  ' + this.live,
      this.undo ? 'E' + this.undo : empty, this.redo ? 'E' + this.redo : 'Nothing to redo'];
  }

  move(delta: number) {
    const oldest = this.rows.at(0);
    if (!oldest) return;
    this.pick = Math.min(this.last.number, Math.max(oldest.number, this.pick + delta));
    this.note = this.preview ? this.inspection : 'Inspection only';
  }

  confirm() {
    if (!this.preview) return this.note = 'Preview reserved';
    if (this.partial) return this.note = unavailable;
    if (this.live === this.selected.after) return this.note = 'Same text. No change.';
    const id = this.last.number + 1;
    const label = state(this.pick);
    this.rows.push({ ...change(id, 'Restore ' + label, this.live, this.selected.after), restored: this.pick });
    this.undo = id;
    this.redo = 0;
    this.focus = false;
    this.note = 'Restored ' + label + ' as ' + state(id) + '. Press u to undo.';
  }

  reverse(direction: typeof undo | typeof redo) {
    const undoing = direction === undo;
    if (this.focus) return this.note = 'No change. Tab to editor.';
    if (this.scenario !== edit && !(this.undo || this.redo)) return this.note = 'Use 1 for undo demo.';
    const source = undoing ? this.undo : this.redo;
    if (!source) return this.note = undoing ? 'Nothing to undo' : 'Nothing to redo';
    const id = this.last.number + 1;
    const title = (undoing ? 'Undo E' : 'Redo E') + source;
    this.rows.push(change(id, title, this.live, this.event(source).before, source));
    this.undo = undoing ? 0 : id;
    this.redo = undoing ? id : 0;
    this.note = title + ' created ' + state(id) + '.';
  }

  toggle() {
    if (!this.opened) return;
    this.focus = !this.focus;
    this.note = this.focus ? this.inspection : 'Editor has focus.';
  }
}
