import assert from "node:assert/strict";
import test from "node:test";
import {
  importDist,
  mockKeyBindingContext,
  mockTitleScreenModel,
} from "./workspace-helpers.mjs";

function keyMessage(key, shift = false) {
  return { type: "key", key, shift, ctrl: false, alt: false };
}

for (const [letter, filename] of [["a", "A.txt"], ["z", "Z.txt"]]) {
  test(`command-line edit retains the shifted letter in ${filename}`, async () => {
    const { updateFromKey } = await importDist("app", "workspace", "key-bindings.js");
    const titleScreen = await importDist("ui", "title-screen.js");
    const initial = mockTitleScreenModel(titleScreen, {
      editor: undefined,
      focusPane: "editor",
      startupIntroComplete: true,
    });
    const context = mockKeyBindingContext();
    const keys = [
      ...Array.from(":edit", key => keyMessage(key)),
      keyMessage("space"),
      keyMessage(letter, true),
      ...Array.from(".txt", key => keyMessage(key)),
    ];

    const result = keys.reduce((model, key) => updateFromKey(key, model, context)[0], initial);

    assert.equal(result.commandLine.input, `edit ${filename}`);
  });
}
