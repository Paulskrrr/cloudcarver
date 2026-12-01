// Distant ridgelines (§3 "distant mountains dissolve into pastel silhouettes"): two
// bands of mountain silhouettes all round the horizon, far range behind near range.
// Pinned to the far plane like the sky dome and parented to it, so they follow the
// camera (infinitely far, no parallax) and every piece of terrain draws over them.
// Unfogged and not tone mapped, like the sky: the foot of each band is exactly the fog
// colour, so it melts into the fogged end of the slope; crests pick up a lilac (far) or
// periwinkle (near) tint, a little lighter toward the sun. One draw call, 1k triangles.
import * as THREE from 'three';
import { UNTONE, UNTONE_GLSL } from './untone.js';
import { PALETTE, LIGHT } from './palette.js';
import { hash3 } from '../core/rng.js';

const SEG = 256;
const ROWS = 2; // foot, crest
const DEG = Math.PI / 180;
const FOOT = -12 * DEG; // well below the horizon: ranges rise out of the fogged valley

const vert = /* glsl */ `
  attribute float aLayer; // 0 = far range, 1 = near range
  varying float vLayer;
  varying vec3 vDir;
  void main() {
    vLayer = aLayer;
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww; // far plane: behind everything but the sky
  }
`;

const frag = /* glsl */ `
  ${UNTONE_GLSL}
  uniform vec3 uHorizon;
  uniform vec3 uFar;
  uniform vec3 uNear;
  uniform vec3 uLit;
  uniform vec3 uSunDir;
  varying float vLayer;
  varying vec3 vDir;
  void main() {
    // Aerial haze by elevation, not by position on the band: the lower a point sits
    // the more fog it's seen through. (Interpolating foot -> crest instead streaks
    // vertically under every peak.)
    float elev = asin(clamp(normalize(vDir).y, -1.0, 1.0)) * 57.2958;
    float a = smoothstep(mix(-1.5, -3.5, vLayer), mix(6.0, 3.5, vLayer), elev) * mix(0.42, 0.56, vLayer);
    vec3 col = mix(uHorizon, mix(uFar, uNear, vLayer), a);
    // The sun side of the sky reads warmer and lighter.
    float sun = max(dot(normalize(vDir.xz), normalize(uSunDir.xz)), 0.0);
    col = mix(col, uLit, sun * sun * 0.25 * a);
    gl_FragColor = vec4(untoneIfBlurring(col), 1.0);
    #include <colorspace_fragment>
  }
`;

/**
 * Crest elevation (radians above the horizon) of a range at azimuth a: broad massifs
 * plus ridged octaves (1 - |sin|) for sharp, readable peaks. Integer frequencies, so
 * the profile closes seamlessly all the way round.
 */
function crest(a, layer) {
  const s = 101 + layer * 17;
  const oct = layer === 0 ? [[3, 0.4], [8, 0.35], [17, 0.18], [37, 0.05]] : [[5, 0.4], [11, 0.35], [23, 0.18], [47, 0.05]];
  let e = 0;
  for (let o = 0; o < oct.length; o++) {
    const [f, w] = oct[o];
    const v = Math.sin(a * f + hash3(s, o, 1) * Math.PI * 2);
    e += w * (o === 0 ? 0.5 + 0.5 * v : 1 - Math.abs(v));
  }
  e = e * e; // most of the line low, a few broad summits
  return layer === 0 ? (1 + 7 * e) * DEG : (-0.5 + 4.5 * e) * DEG;
}

export function buildRidges(radius) {
  const verts = [];
  const layerA = [];
  const index = [];
  for (let layer = 0; layer < 2; layer++) {
    const base = verts.length / 3;
    const R = radius * (layer === 0 ? 0.97 : 0.93);
    for (let i = 0; i <= SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      const top = crest(a, layer);
      for (let r = 0; r < ROWS; r++) {
        const e = r === 0 ? FOOT : top;
        verts.push(Math.sin(a) * Math.cos(e) * R, Math.sin(e) * R, -Math.cos(a) * Math.cos(e) * R);
        layerA.push(layer);
      }
    }
    for (let i = 0; i < SEG; i++) {
      for (let r = 0; r < ROWS - 1; r++) {
        const a = base + i * ROWS + r;
        const b = a + ROWS;
        index.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('aLayer', new THREE.Float32BufferAttribute(layerA, 1));
  geo.setIndex(index);
  const material = new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms: {
      ...UNTONE,
      uHorizon: { value: new THREE.Color(PALETTE.skyHorizon) },
      uFar: { value: new THREE.Color(PALETTE.skyMid) },
      uNear: { value: new THREE.Color(PALETTE.snowShade) },
      uLit: { value: new THREE.Color(PALETTE.snowLit) },
      uSunDir: { value: new THREE.Vector3(...LIGHT.sunDir).normalize() },
    },
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -0.5; // after the sky dome, before everything else
  return mesh;
}
