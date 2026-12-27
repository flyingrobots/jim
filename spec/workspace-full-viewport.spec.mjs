import assert from "node:assert/strict";
import test from "node:test";
import { importDist, surfaceText } from "./workspace-helpers.mjs";
import { projectedViewerModel, workspaceReadingCache } from "./workspace-text-cutover-fixtures.mjs";

test("full Echo readings follow vertical scrolling with absolute gutter numbers", async () => {
  const [viewer, mode, authority, profile] = await Promise.all([
    importDist("app", "workspace", "viewer-content.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "text-runtime-profile.js"),
  ]);
  const lines = Array.from({ length: 50 }, (_, index) => `echo row ${index}`);
  const model = projectedViewerModel(mode, authority, profile, lines.map(() => "stale local"));
  const opened = {
    ...model,
    textAuthority: { ...model.textAuthority, cache: workspaceReadingCache({ lines }) },
  };

  const text = surfaceText(viewer.renderViewer(opened, 80, 16));
  assert.match(text, /25\s*│ echo row 24/);
  assert.doesNotMatch(text, /echo row 0|stale local/);

  const end = { ...opened, editor: { ...opened.editor, scrollRow: 36, cursorRow: 49 } };
  assert.match(surfaceText(viewer.renderViewer(end, 80, 16)), /50\s*│ echo row 49/);

  const stale = {
    ...opened,
    textAuthority: { ...opened.textAuthority, lastCausalTransition: { nextHeadId: "head:later" } },
  };
  assert.doesNotMatch(surfaceText(viewer.renderViewer(stale, 80, 16)), /echo row|stale local/);
});
