import { stringToSurface } from "@flyingrobots/bijou";

function surfaceOnlyApp(initialModel = mockPerfTitleModel()) {
  return {
    init: () => [initialModel, []],
    update: (msg, model) => [
      msg.type === "toggle-perf"
        ? { ...model, perfVisible: !model.perfVisible }
        : model,
      [],
    ],
    view: (model) => stringToSurface("workspace", model.columns, model.rows),
    routeRuntimeIssue: (issue) => issue,
  };
}

function mockPerfTitleModel(titleScreen = titleScreenFallback()) {
  return {
    editor: undefined,
    columns: 40,
    rows: 20,
    footerVisible: true,
    fileDrawerProgress: 0,
    graftDrawerProgress: 0,
    perfVisible: true,
    frameTimeMs: 20,
    frameTimeHistory: [16, 20],
    titleSceneSeed: 0.5,
    titleSceneName: "default-scene",
    titleRenderMode: titleScreen.TITLE_RENDER_MODE.Braille,
    titleMeshes: {},
    sceneOverride: {
      camera: { angle: 0, radius: 8 },
      objects: [
        {
          kind: "mesh",
          mesh: {
            triangles: [
              [0, 1, 2],
              [0, 2, 3],
              [0, 3, 1],
            ],
          },
          radius: 1,
          footprintRadius: 1,
          height: 1,
          color: [255, 255, 255],
          reflectivity: 0,
        },
      ],
    },
  };
}

function titleScreenFallback() {
  return {
    TITLE_RENDER_MODE: {
      Braille: "braille",
    },
  };
}

function mockProfileMemory() {
  return {
    heapUsedBytes: 10,
    heapTotalBytes: 20,
    rssBytes: 30,
    externalBytes: 40,
    arrayBuffersBytes: 50,
  };
}

export {
  surfaceOnlyApp,
  mockPerfTitleModel,
  mockProfileMemory,
};
