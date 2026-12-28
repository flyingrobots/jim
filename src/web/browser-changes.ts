import { isWorkspaceForceQuitKey } from '../app/workspace/workspace-key.js';
import type { KeyMsg } from '@flyingrobots/bijou-tui';
import { WorkspaceMessageTypes } from '../app/workspace/msg.js';
import type { WorkspaceRuntimeMsg } from '../app/workspace/workspace-runtime-dependencies.js';
import {
  canReadingReplaceWholeEditor,
  projectedSourceWindow,
  WorkspaceTextAuthorityKinds,
  WorkspaceTextIntentStatuses,
  type WorkspaceTextAuthority,
  type WorkspaceTextAuthorityOpened,
} from '../app/workspace/workspace-text-authority.js';
import { materializeWorkspaceTextReadingCache } from '../app/workspace/workspace-text-reading-cache.js';

export type BrowserChangeHandler = (filePath: string, content: string) => void;

function pending(authority: WorkspaceTextAuthority) {
  return authority.kind === WorkspaceTextAuthorityKinds.Opened
    && (authority.pendingIntentStatus === WorkspaceTextIntentStatuses.Predicted
      || authority.pendingIntentStatus === WorkspaceTextIntentStatuses.Submitted);
}

function admittedText(authority: WorkspaceTextAuthorityOpened) {
  if (authority.unobservedTextBasis != null) return;
  if (authority.readOnly || authority.pendingIntentStatus !== WorkspaceTextIntentStatuses.Admitted) return;
  if (!canReadingReplaceWholeEditor(authority.cache) || projectedSourceWindow(authority) == null) return;
  return materializeWorkspaceTextReadingCache(authority.cache);
}

function deliver(onChange: BrowserChangeHandler, authority: WorkspaceTextAuthorityOpened) {
  const text = admittedText(authority);
  if (text == null) return false;
  try {
    onChange(authority.filePath, text);
    return true;
  } catch (error) {
    globalThis.reportError?.(error);
    return false;
  }
}

const MAX_BUFFERED_KEYS = 256;

// Keep only input events, never a speculative document. On overflow discard the whole batch so a
// truncated command (including a mode change) cannot unexpectedly execute when Echo responds.
function createInputBuffer(dispatch: (key: KeyMsg) => void, blocked: () => boolean) {
  const queue: KeyMsg[] = [];
  let overflowed = false;
  const clear = () => { overflowed = false; queue.length = 0; };
  const drain = () => {
    while (!blocked()) {
      const key = queue.shift();
      if (!key) return;
      dispatch(key);
    }
  };
  const input = (key: KeyMsg) => {
    if (overflowed) return;
    if (queue.length === MAX_BUFFERED_KEYS) {
      overflowed = true;
      queue.length = 0;
      globalThis.reportError?.(new RangeError('Jim input queue full. Discarded pending keys.'));
      return;
    }
    queue.push(key);
    drain();
  };
  return { input, drain, clear, overflowed: () => overflowed };
}

export function createBrowserChanges(
  onChange: BrowserChangeHandler,
  current: () => WorkspaceTextAuthority,
  dispatch: (key: KeyMsg) => void,
) {
  let stopped = false;
  let delivering = false;
  const keys = createInputBuffer(dispatch, () => stopped || delivering || pending(current()));
  const settle = (msg: WorkspaceRuntimeMsg, before: WorkspaceTextAuthority) => {
    const next = current();
    if (next.kind !== WorkspaceTextAuthorityKinds.Opened || !sameBuffer(before, next)) {
      keys.clear();
      return;
    }
    if (!settlesEdit(msg, before)) return;
    delivering = true;
    const delivered = deliver(onChange, next);
    delivering = false;
    if (!delivered || keys.overflowed()) keys.clear();
    else keys.drain();
  };
  return {
    settle,
    input(key: KeyMsg) {
      if (stopped) return;
      if (isWorkspaceForceQuitKey(key)) dispatch(key);
      else keys.input(key);
    },
    stop() { stopped = true; keys.clear(); },
  };
}

function sameBuffer(before: WorkspaceTextAuthority, next: WorkspaceTextAuthorityOpened): before is WorkspaceTextAuthorityOpened {
  return before.kind === WorkspaceTextAuthorityKinds.Opened
    && before.bufferId === next.bufferId && before.filePath === next.filePath;
}

function settlesEdit(msg: WorkspaceRuntimeMsg, before: WorkspaceTextAuthorityOpened) {
  if (msg.type === WorkspaceMessageTypes.TextEditResult) {
    return pending(before) && before.pendingClientSeq === msg.requestId;
  }
  return msg.type === WorkspaceMessageTypes.TextReadResult && before.unobservedTextBasis != null;
}
