import type { KeyMsg } from '@flyingrobots/bijou-tui';
import { createPassThrough, createWebInteractiveIO } from '@flyingrobots/bijou-web';
import { CommittedText } from '../app/workspace/committed-text.js';

export function bindBrowserInput(container: HTMLElement, canvas: HTMLCanvasElement, dispatch: (key: KeyMsg) => void) {
  const textarea = document.createElement('textarea');
  textarea.tabIndex = -1;
  textarea.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
  textarea.spellcheck = false;
  textarea.ariaLabel = 'Jim editor';
  container.appendChild(textarea);
  const browserShortcut = createPassThrough('other');
  // Bijou checks shortcuts only for keydown and emits each accepted key synchronously.
  // Paste, composition and input bypass that check, even for a single letter.
  let physicalKey = false;
  const io = createWebInteractiveIO({
    textarea,
    passThrough(event) {
      physicalKey = !event.meta && !browserShortcut(event);
      return !physicalKey;
    },
  });
  io.keyInput(({ key, ctrl, alt, shift, text }) => {
    const fromKeydown = physicalKey;
    physicalKey = false;
    dispatch(text && (!fromKeydown || text.length > 1)
      ? new CommittedText(text)
      : { type: 'key', key, ctrl, alt, shift });
  });
  const focus = () => textarea.focus({ preventScroll: true });
  canvas.addEventListener('focus', focus);
  return () => {
    canvas.removeEventListener('focus', focus);
    io.dispose();
    textarea.remove();
  };
}
