// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import { cp } from "node:fs/promises";
import path from "node:path";

/** Preserve the relative layout of the host's compile-time package imports. */
export async function stageHostPackages(projectRoot: string, scratch: string): Promise<void> {
  for (const asset of ["jim/packages", "anchors/transform.cbor", "anchors/transform.sha256"]) {
    const relative = path.join("edict", asset);
    await cp(path.join(projectRoot, relative), path.join(scratch, relative), { recursive: true });
  }
}
