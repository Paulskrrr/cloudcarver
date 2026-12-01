// Shared materials, created once (§2 "Shared Palette Materials"). Every mesh in the
// game references one of these. ~90% of the scene is matte; gloss is reserved for
// the goggle visor and the board base.
import * as THREE from 'three';
import { PALETTE, FINISH } from './palette.js';
import { addMountains, installAir } from './mountains.js';

installAir(); // before any material compiles

/**
 * Soft Fresnel rim (§2): adds a low-intensity tint at grazing angles so rolling snow
 * gets a velvety, sunlit sheen. Injected into MeshStandardMaterial's shader.
 * The sheen is warm peach on sun-facing slopes and cool lilac on the shadow side
 * (so shaded hollows don't glow orange), and fades out on dark albedo (rock), which
 * stays crisp and matte.
 */
function addRim(material, litColor, shadeColor, strength) {
  const uniforms = {
    uRimLit: { value: new THREE.Color(litColor) },
    uRimShade: { value: new THREE.Color(shadeColor) },
    uRimStrength: { value: strength },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRimLit;\nuniform vec3 uRimShade;\nuniform float uRimStrength;')
      .replace(
        '#include <opaque_fragment>',
        `float rimF = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.5);
        #if NUM_DIR_LIGHTS > 0
          float rimSun = saturate(dot(normal, directionalLights[0].direction) * 0.8 + 0.4);
        #else
          float rimSun = 0.5;
        #endif
        float rimSnow = smoothstep(0.3, 0.75, dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)));
        #ifdef MOUNTAIN_RIM
          rimSnow *= 1.0 - 0.85 * vMtn.x; // a glow along mountain silhouettes reads as blur
        #endif
        outgoingLight += mix(uRimShade * 0.7, uRimLit * 1.15, rimSun) * (rimF * uRimStrength * rimSnow);
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => 'rim2';
  return material;
}

export function createMaterials() {
  const std = (o) => new THREE.MeshStandardMaterial({ metalness: 0, ...o });
  return {
    terrain: addMountains(
      addRim(std({ vertexColors: true, roughness: FINISH.matte, defines: { STANDARD: '', MOUNTAIN_RIM: '' } }), PALETTE.skyHorizon, PALETTE.skyMid, FINISH.rimStrength),
    ),
    tree: std({ vertexColors: true, roughness: FINISH.matteFoliage }),
    rock: std({ vertexColors: true, roughness: FINISH.matteRock, flatShading: true }), // boulders + outcrops: facet colours and snow caps are per vertex
    // The whole rider (suit, trim, boots, board deck) in one matte vertex-coloured material;
    // only the visor and board base are glossy.
    rider: std({ vertexColors: true, roughness: FINISH.matteFoliage }),
    // Wingsuit membrane: thin, so both faces render.
    wing: std({ vertexColors: true, roughness: FINISH.semiMatte, side: THREE.DoubleSide }),
    visor: std({ color: PALETTE.visor, roughness: FINISH.glossy, metalness: 0.3 }),
    boardBase: std({ color: PALETTE.boardBase, roughness: FINISH.glossy, metalness: 0.2 }),
    trim: std({ color: PALETTE.cyan, emissive: PALETTE.cyan, emissiveIntensity: FINISH.emissive, roughness: FINISH.semiMatte }),
    // Lit windows and lamps on landmarks: warm, self-lit so they read in the shade.
    glow: std({ color: PALETTE.glow, emissive: PALETTE.glow, emissiveIntensity: 0.9, roughness: FINISH.semiMatte }),
    // Tiny spheres are mostly seen from their shaded side; a little self-light keeps them reading as snow.
    puff: std({ color: PALETTE.snowLit, roughness: FINISH.matte, emissive: PALETTE.snowLit, emissiveIntensity: 0.35 }),
  };
}

export function disposeMaterials(mats) {
  for (const m of Object.values(mats)) m.dispose();
}
