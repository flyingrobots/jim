import type { TextByteRange } from '../domain/graph-rope-types.js';
import type { HotTextWindowProjection } from './text-window-projection.js';

export const JEDIT_TEXT_WINDOW_MATERIALIZATION_SCHEMA_VERSION = 1;
export const JEDIT_TEXT_WINDOW_MATERIALIZER_VERSION = 'jedit.text-window.materializer.v1';
export const JEDIT_TEXT_WINDOW_MATERIALIZATION_COMPLETENESS_COMPLETE = 'complete';

export interface JeditTextWindowMaterializationBasis {
  readonly worldlineId: string;
  readonly headId: string;
  /** Request namespace only. This is not evidence of an Echo-admitted frontier. */
  readonly requestFrontierRef: string;
}

export interface JeditTextWindowMaterializationKey {
  readonly schemaVersion: typeof JEDIT_TEXT_WINDOW_MATERIALIZATION_SCHEMA_VERSION;
  readonly materializerVersion: string;
  readonly basis: JeditTextWindowMaterializationBasis;
  readonly coverage: TextByteRange;
  readonly observerPlanId: string;
  readonly policyDigest: string;
  readonly coordinateDigest: string;
  readonly cacheKeyDigest: string;
}

export interface JeditTextWindowMaterializationProvenance {
  readonly key: JeditTextWindowMaterializationKey;
  readonly completeness: typeof JEDIT_TEXT_WINDOW_MATERIALIZATION_COMPLETENESS_COMPLETE;
  readonly materializedProjectionBytes: number;
  /** Absent for identities the host reported as Echo's; `host-local` when the host built them itself. */
  readonly identitySource?: 'host-local';
  /**
   * A display label for the host's logical clock at this reading, made below
   * the app boundary. App code prints it and never reads or compares it.
   */
  readonly authorityClockLabel?: string;
}

export interface JeditTextWindowMaterialization extends JeditTextWindowMaterializationProvenance {
  readonly projection: HotTextWindowProjection;
}
