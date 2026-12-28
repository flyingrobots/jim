import assert from "node:assert/strict";
import test from "node:test";
import { importDist, mockDeps, mockRuntime } from "./workspace-helpers.mjs";
import { appliedTextOutcome, textWindowReading, textWorkspaceModel } from "./workspace-text-cutover-fixtures.mjs";

function oneShotRefusalSession() {
  let text = "abc def";
  let refuse = true;
  return {
    replaceRange: async ({ startByte, endByte, insertText }) => {
      text = text.slice(0, startByte.value) + insertText + text.slice(endByte.value);
      return appliedTextOutcome("receipt:change", text);
    },
    insertText: async ({ startByte, insertText, basisHeadId }) => {
      assert.equal(basisHeadId, "fixture:head:receipt:change");
      text = text.slice(0, startByte.value) + insertText + text.slice(startByte.value);
      return appliedTextOutcome("receipt:insert", text);
    },
    observeWindow: async ({ basisHeadId, byteRange }) => {
      if (refuse) {
        refuse = false;
        const issue = { message: "read-back failed", level: "error", source: "command", atMs: 12 };
        return { kind: "obstructed", obstruction: { issue } };
      }
      const value = textWindowReading({ lines: [text], textBasis: { basisHeadId, byteRange } });
      return { kind: "observed", observed: { value } };
    },
  };
}

test("cw recovers Insert mode at the admitted head and x inserts rather than deleting", async () => {
  const [viewer, runtimeModule, mode, authority, profile] = await Promise.all([
    importDist("app", "workspace", "viewer-key.js"),
    importDist("app", "workspace", "runtime.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "text-runtime-profile.js"),
  ]);
  const session = oneShotRefusalSession();
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime({ productionTextSession: session }));
  const model = textWorkspaceModel(mode, authority, profile, { lines: ["abc def"] });
  const press = (key, current) => viewer.updateViewerFromKey(
    { key, ctrl: false, alt: false, shift: false }, current, mockDeps().sourceHighlighter, session,
  );
  const [changing] = press("c", model);
  const [pending, edit] = press("w", changing);
  const [failed, recovery] = runtime.update(await edit[0](), pending);
  assert.equal(failed.textAuthority.lastObstruction.message, "read-back failed");
  assert.equal(failed.editor.mode, mode.EditorModes.Normal);
  const messages = await Promise.all(recovery.map(command => command()));
  const read = messages.find(message => message?.type === "text-read-result");
  const stale = { ...read, result: { ...read.result, cache: model.textAuthority.cache } };
  const [ignored] = runtime.update(stale, failed);
  assert.equal(ignored.editor.mode, mode.EditorModes.Normal);
  assert.equal(ignored.textAuthority.pendingEditorMode, mode.EditorModes.Insert);
  const [recovered] = runtime.update(read, ignored);
  assert.deepEqual(recovered.editor.lines, [" def"]);
  assert.equal(recovered.editor.mode, mode.EditorModes.Insert);
  assert.equal(recovered.textAuthority.pendingEditorMode, undefined);
  const [queued, next] = press("x", recovered);
  const [edited] = runtime.update(await next[0](), queued);
  assert.deepEqual(edited.editor.lines, ["x def"]);
  assert.equal(edited.textAuthority.lastReceiptId, "receipt:insert");
});
