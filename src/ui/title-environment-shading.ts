import type { TitleEnvironmentSurfaceHit } from "./title-scene-environment.js";
import {
  addColor,
  mixColor,
  scaleColor,
  type TitleSceneColor3,
} from "./title-scene-math.js";
import type { TitleFloorLightEffects } from "./title-screen.js";

// Lights an environment hit and then applies its visibility fade toward the
// background exactly once. Environment hits carry the unfaded surface colour,
// so both the primary renderer and floor reflections shade through here.
export function titleEnvironmentLitColor(
  background: TitleSceneColor3,
  hit: TitleEnvironmentSurfaceHit,
  effects: TitleFloorLightEffects,
  causticColor: TitleSceneColor3,
): TitleSceneColor3 {
  const litColor = addColor(
    scaleColor(hit.color, effects.shadowMultiplier * effects.contactShadowMultiplier),
    causticColor,
  );
  return mixColor(background, litColor, hit.visibility);
}
