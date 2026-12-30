import { FOOTER_COPY } from '../app/workspace/footer-copy.js';
import type { WorkspaceModel } from '../app/workspace/model.js';
import { settingsRows } from '../app/workspace/settings.js';
import { displayFilepath } from './filepath-display.js';
import { visibleLineLength } from './fit-line.js';
import { FOOTER_GAP } from './footer-layout.js';
import type { FooterSurfaceObservation } from './footer-layout-view.js';
import { resolveSettingsDrawerWidth } from './settings-drawer.js';

const OVERLAY_COPY = Object.freeze({
  StartupTitle: FOOTER_COPY.StartupTitle, SettingsMode: FOOTER_COPY.Settings, LeaderCapture: FOOTER_COPY.LeaderCapture,
  LeaderCaptureShort: FOOTER_COPY.LeaderCaptureShort,
} as const);

/** The footer segment of the overlay that owns the keyboard, if one does. */
export function focusedOverlay(model: WorkspaceModel): FooterSurfaceObservation | undefined {
  if (model.startupFileModalOpen) return {
    label: model.i18n.t(OVERLAY_COPY.StartupTitle).toUpperCase(), identity: displayFilepath(model.cwd, model), detail: '',
    active: true, x: 0, width: model.columns,
  };
  if (!model.settingsOpen) return undefined;
  const row = settingsRows(model)[model.settingsFocusIndex];
  const segment = {
    label: model.i18n.t(OVERLAY_COPY.SettingsMode).toUpperCase(), identity: row?.label ?? '', detail: row?.valueLabel ?? '',
    active: true, x: 0, width: resolveSettingsDrawerWidth(model.columns),
  };
  return model.leaderCaptureActive === true ? captureSegment(model, segment) : segment;
}

/** While Settings waits for a key, its segment grows past the drawer until the hint fits beside the label. */
function captureSegment(model: WorkspaceModel, segment: FooterSurfaceObservation): FooterSurfaceObservation {
  const detail = model.i18n.t(OVERLAY_COPY.LeaderCapture);
  const needed = visibleLineLength(segment.label) + FOOTER_GAP.length + visibleLineLength(detail);
  return {
    ...segment, detail, detailShort: model.i18n.t(OVERLAY_COPY.LeaderCaptureShort),
    width: Math.min(model.columns, Math.max(segment.width, needed)),
  };
}
