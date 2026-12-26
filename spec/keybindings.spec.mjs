import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, ensureDistBuilt } from './dist-helpers.mjs';

const KEYBINDINGS_PATH = path.join(REPO_ROOT, 'dist', 'app', 'keybindings.js');
let keybindingsBuildPromise;

async function loadKeybindingsModule() {
  if (keybindingsBuildPromise == null) {
    keybindingsBuildPromise = ensureDistBuilt();
  }
  await keybindingsBuildPromise;

  return import(pathToFileURL(KEYBINDINGS_PATH).href);
}

test('jedit keybindings reject duplicate physical keys across actions', async () => {
  const keybindings = await loadKeybindingsModule();
  const duplicate = {
    action: keybindings.JEDIT_KEY_ACTION.ToggleMarkdownPreview,
    key: keybindings.JEDIT_SETTINGS_TOGGLE_KEY,
    label: keybindings.JEDIT_SETTINGS_TOGGLE_LABEL,
  };

  assert.doesNotThrow(() => keybindings.ensureUniqueJeditKeyBindings(keybindings.JEDIT_KEY_BINDINGS));
  assert.throws(
    () => keybindings.ensureUniqueJeditKeyBindings([...keybindings.JEDIT_KEY_BINDINGS, duplicate]),
    /Duplicate jedit key binding/,
  );
});

test('settings and markdown preview use different function keys', async () => {
  const keybindings = await loadKeybindingsModule();

  assert.equal(keybindings.JEDIT_SETTINGS_TOGGLE_KEY, 'f2');
  assert.equal(keybindings.JEDIT_MARKDOWN_PREVIEW_TOGGLE_KEY, 'f3');
  assert.notEqual(keybindings.JEDIT_SETTINGS_TOGGLE_KEY, keybindings.JEDIT_MARKDOWN_PREVIEW_TOGGLE_KEY);
});

test('jedit keybindings treat letter case as the same chord and keep modifiers distinct', async () => {
  const { ensureUniqueJeditKeyBindings } = await loadKeybindingsModule();
  const bind = (action, key, mods = {}) => ({ action, key, label: `${action}-${key}`, ...mods });

  assert.throws(
    () => ensureUniqueJeditKeyBindings([bind('a', 't', { ctrl: true }), bind('b', 'T', { ctrl: true })]),
    /Duplicate jedit key binding/,
  );
  assert.doesNotThrow(() => ensureUniqueJeditKeyBindings([
    bind('a', 't', { ctrl: true }),
    bind('b', 't', { ctrl: true, shift: true }),
    bind('c', 't', { ctrl: true, alt: true }),
    bind('d', 't'),
  ]));
});
