// Inverse of three.js's ACES filmic tone mapping, for the speed blur's render-target path.
//
// The sky dome, the ridge silhouettes and the fog colour are meant to reach the screen
// exactly as authored: on the direct path three.js tone-maps lit surfaces and then mixes
// fog in, and the sky shaders skip tone mapping. Rendering into a render target, three.js
// skips tone mapping for everything, and the blur pass applies ACES to the whole frame
// at the end, so the sky and the fog got tone-mapped too: past ~108 km/h (board dive,
// nitro) the sunset sky flipped to a pale, washed-out haze. While the blur renders, these
// colours go through untoneACES first, so the blur pass's ACES lands them back where
// they started.
import * as THREE from 'three';
import { LIGHT } from './palette.js';

/** Shared uniforms: the sky and ridge materials hold these objects; SpeedBlur flips `on`. */
export const UNTONE = {
  uUntone: { value: 0 },
  uUntoneExposure: { value: LIGHT.exposure },
};

export const UNTONE_GLSL = /* glsl */ `
  uniform float uUntone;
  uniform float uUntoneExposure;
  vec3 untoneACES(vec3 y) {
    const mat3 IN = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
    const mat3 OUT = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
    vec3 f = inverse(OUT) * clamp(y, 0.0, 0.985);
    // RRTAndODTFit is (v^2 + 0.0245786 v - 0.000090537) / (0.983729 v^2 + 0.432951 v + 0.238081):
    // solve that quadratic in v for each channel.
    vec3 a = 1.0 - 0.983729 * f;
    vec3 b = 0.0245786 - 0.432951 * f;
    vec3 c = -(0.000090537 + 0.238081 * f);
    vec3 v = (-b + sqrt(max(b * b - 4.0 * a * c, 0.0))) / (2.0 * a);
    return max(inverse(IN) * v, 0.0) * (0.6 / uUntoneExposure);
  }
  vec3 untoneIfBlurring(vec3 col) {
    return uUntone > 0.5 ? untoneACES(col) : col;
  }
`;

// Same maths on the CPU, for the fog colour.
const IN = new THREE.Matrix3().set(0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777);
const OUT = new THREE.Matrix3().set(1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602);
const IN_INV = IN.clone().invert();
const OUT_INV = OUT.clone().invert();
const _v = new THREE.Vector3();

/** Linear colour `c` -> the linear colour that ACES (at `exposure`) maps back to `c`. */
export function untoneColor(c, exposure, target) {
  _v.set(Math.min(c.r, 0.985), Math.min(c.g, 0.985), Math.min(c.b, 0.985)).applyMatrix3(OUT_INV);
  const solve = (f) => {
    const a = 1 - 0.983729 * f;
    const b = 0.0245786 - 0.432951 * f;
    const cc = -(0.000090537 + 0.238081 * f);
    return (-b + Math.sqrt(Math.max(b * b - 4 * a * cc, 0))) / (2 * a);
  };
  _v.set(solve(_v.x), solve(_v.y), solve(_v.z)).applyMatrix3(IN_INV).multiplyScalar(0.6 / exposure);
  return target.setRGB(Math.max(_v.x, 0), Math.max(_v.y, 0), Math.max(_v.z, 0));
}
