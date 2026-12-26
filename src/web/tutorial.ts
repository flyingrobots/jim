/**
 * The demo page's modal-editing tutorial. Pure logic: the page feeds it the
 * keys the learner presses, the buffer text the editor reports and the save
 * callback; each step completes only when the real keystrokes and edit happened.
 */

const KEY_DOWN = 'j';
const KEY_WORD = 'w';
const KEY_PARAGRAPH = '}';
const KEY_GO = 'g';
const KEY_DELETE = 'd';
const KEY_INSERT = 'i';
const KEY_ESCAPE = 'Escape';
const MOVE_DOWN_COUNT = 3;
const WORD_COUNT = 2;

export interface TutorialObservation {
  /** DOM key names pressed since the step began. */
  readonly keys: readonly string[];
  /** Buffer text when the step began. */
  readonly baseline: string;
  /** Latest buffer text reported by the editor. */
  readonly text: string;
}

export interface TutorialStep {
  readonly id: string;
  readonly title: string;
  readonly instruction: string;
  readonly isDone: (observation: TutorialObservation) => boolean;
}

export interface TutorialState {
  readonly index: number;
  readonly done: boolean;
  readonly step: TutorialStep | undefined;
}

const count = (keys: readonly string[], wanted: string): number => keys.filter((k) => k === wanted).length;

function hasSequence(keys: readonly string[], first: string, second: string): boolean {
  return keys.some((k, i) => k === first && keys[i + 1] === second);
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = Object.freeze([
  {
    id: 'move',
    title: 'Move',
    instruction: 'You start in normal mode, where keys are commands. Press j three times to move down.',
    isDone: (o) => count(o.keys, KEY_DOWN) >= MOVE_DOWN_COUNT,
  },
  {
    id: 'words',
    title: 'Jump by word',
    instruction: 'Press w twice to jump forward word by word.',
    isDone: (o) => count(o.keys, KEY_WORD) >= WORD_COUNT,
  },
  {
    id: 'paragraph',
    title: 'Jump by paragraph',
    instruction: 'Press } to jump to the next blank line.',
    isDone: (o) => o.keys.includes(KEY_PARAGRAPH),
  },
  {
    id: 'top',
    title: 'Jump to the top',
    instruction: 'Press g twice (gg) to jump back to the first line.',
    isDone: (o) => hasSequence(o.keys, KEY_GO, KEY_GO),
  },
  {
    id: 'delete-word',
    title: 'Delete a word',
    instruction: 'Press d then w (dw) to delete from the cursor to the next word.',
    isDone: (o) => hasSequence(o.keys, KEY_DELETE, KEY_WORD) && o.text.length < o.baseline.length,
  },
  {
    id: 'insert',
    title: 'Insert text',
    instruction: 'Press i to start inserting, type a few letters, then press Escape to return to normal mode.',
    isDone: (o) => {
      const at = o.keys.indexOf(KEY_INSERT);
      return at >= 0 && o.keys.indexOf(KEY_ESCAPE, at) > at && o.text !== o.baseline;
    },
  },
]);

export interface Tutorial {
  state(): TutorialState;
  observeKey(key: string): void;
  observeText(text: string): void;
  skip(): void;
  reset(): void;
  onAdvance(listener: (step: TutorialStep) => void): void;
}

class TutorialRunner implements Tutorial {
  private index = 0;
  private keys: string[] = [];
  private baseline: string;
  private text: string;
  private readonly listeners: Array<(step: TutorialStep) => void> = [];

  constructor(
    private readonly steps: readonly TutorialStep[],
    initialText: string,
  ) {
    this.baseline = initialText;
    this.text = initialText;
  }

  state(): TutorialState {
    return { index: this.index, done: this.index >= this.steps.length, step: this.steps[this.index] };
  }

  observeKey(key: string): void {
    this.keys.push(key);
    this.check();
  }

  observeText(next: string): void {
    this.text = next;
    this.check();
  }

  skip(): void {
    if (this.index < this.steps.length) this.begin(this.index + 1);
  }

  reset(): void {
    this.begin(0);
  }

  onAdvance(listener: (step: TutorialStep) => void): void {
    this.listeners.push(listener);
  }

  private begin(next: number): void {
    this.index = next;
    this.keys = [];
    this.baseline = this.text;
  }

  private check(): void {
    const step = this.steps[this.index];
    if (!step?.isDone({ keys: this.keys, baseline: this.baseline, text: this.text })) return;
    this.begin(this.index + 1);
    for (const listener of this.listeners) listener(step);
  }
}

export function createTutorial(steps: readonly TutorialStep[], initialText: string): Tutorial {
  return new TutorialRunner(steps, initialText);
}
