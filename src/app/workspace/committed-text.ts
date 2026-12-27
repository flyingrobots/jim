import type { KeyMsg } from '@flyingrobots/bijou-tui';

/** A composition or paste is one insertion, even if its spelling names a command. */
export class CommittedText implements KeyMsg {
  readonly type = 'key';
  readonly key = 'committed-text';
  readonly ctrl = false;
  readonly alt = false;
  readonly shift = false;

  constructor(readonly text: string) {}
}
