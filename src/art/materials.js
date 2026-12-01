// Shared materials, created once (§2 "Shared Palette Materials"). Every mesh in the
// game references one of these. ~90% of the scene is matte; gloss is reserved for
// the goggle visor and the board base.
import * as THREE from 'three';
import { PALETTE, FINISH } from './palette.js';

/**
 * Soft Fresnel rim (§2): adds a low-intensity tint at grazing angles so rolling snow
 * gets a velvety, sunlit sheen. Injected into MeshStandardMaterial's shader.
 */
function addRim(material, color, strength) {
  const uniforms = { uRimColor: { value: new THREE.Color(color) }, uRimStrength: { value: strength } };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRimColor;\nuniform float uRimStrength;')
      .replace(
        '#include <opaque_fragment>',
        `float rimF = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
        outgoingLight += uRimColor * rimF * uRimStrength;
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => 'rim';
  return material;
}

export function createMaterials() {
  const std = (o) => new THREE.MeshStandardMaterial({ metalness: 0, ...o });
  return {
    terrain: addRim(std({ vertexColors: true, roughness: FINISH.matte }), PALETTE.skyHorizon, FINISH.rimStrength),
    tree: std({ vertexColors: true, roughness: FINISH.matteFoliage }),
    rock: std({ color: 0xffffff, roughness: FINISH.matteRock, flatShading: true }),
    jacket: std({ color: PALETTE.coral, roughness: FINISH.matteFoliage }),
    pants: std({ color: PALETTE.rockBoulder, roughness: FINISH.matteRock }),
    helmet: std({ color: PALETTE.snowLit, roughness: FINISH.matte }),
    visor: std({ color: PALETTE.visor, roughness: FINISH.glossy, metalness: 0.3 }),
    board: std({ color: PALETTE.mustard, roughness: FINISH.semiMatte }),
    boardBase: std({ color: PALETTE.boardBase, roughness: FINISH.glossy, metalness: 0.2 }),
    trim: std({ color: PALETTE.cyan, emissive: PALETTE.cyan, emissiveIntensity: FINISH.emissive, roughness: FINISH.semiMatte }),
    // Tiny spheres are mostly seen from their shaded side; a little self-light keeps them reading as snow.
    puff: std({ color: PALETTE.snowLit, roughness: FINISH.matte, emissive: PALETTE.snowLit, emissiveIntensity: 0.35 }),
  };
}

export function disposeMaterials(mats) {
  for (const m of Object.values(mats)) m.dispose();
}
