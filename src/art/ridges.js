// Distant ridgelines (§3 "distant mountains dissolve into pastel silhouettes"): two
// bands of mountain silhouettes all round the horizon, far range behind near range, and
// two fainter ones below it, which fill the open air down-valley (past the end of the
// fogged terrain, seen from flight altitude) with receding foothills.
// Pinned to the far plane like the sky dome and parented to it, so they follow the
// camera (infinitely far, no parallax) and every piece of terrain draws over them.
// Unfogged and not tone mapped, like the sky: the foot of each band is exactly the fog
// colour, so it melts into the fogged end of the slope; crests pick up a lilac (far) or
// periwinkle (near) tint, a little lighter toward the sun. One draw call, 2k triangles.
import * as THREE from 'three';
import { PALETTE, LIGHT } from './palette.js';
import { hash3 } from '../core/rng.js';

const SEG = 256;
const ROWS = 2; // foot, crest
const DEG = Math.PI / 180;
const FOOT = -12 * DEG; // well below the horizon: ranges rise out of the fogged valley
// Below-horizon bands: mean crest elevation, peak height (deg), how far below that mean
// each has faded back into the fog colour (deg) and its strength at the crest.
const VALLEY = [
  { crest: -6.5, height: 3.2, fade: 4, strength: 0.3 },
  { crest: -11.5, height: 4, fade: 5, strength: 0.36 },
];

const vert = /* glsl */ `
  attribute float aLayer; // 0 = far range, 1 = near range, 2.. = valley bands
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
  uniform vec3 uHorizon;
  uniform vec3 uFar;
  uniform vec3 uNear;
  uniform vec3 uLit;
  uniform vec3 uSunDir;
  uniform vec2 uStrength;
  uniform vec4 uBand; // fade-out and full-tint elevation (deg) of the two valley bands
  varying float vLayer;
  varying vec3 vDir;
  void main() {
    // Aerial haze by elevation, not by position on the band: the lower a point sits
    // the more fog it's seen through. (Interpolating foot -> crest instead streaks
    // vertically under every peak.)
    float elev = asin(clamp(normalize(vDir).y, -1.0, 1.0)) * 57.2958;
    float near = min(vLayer, 1.0);
    float a = smoothstep(mix(-1.5, -3.5, near), mix(6.0, 3.5, near), elev) * mix(0.42, 0.56, near);
    // Valley bands: tinted along the top, melting into the fog below (by elevation too).
    if (vLayer > 1.5) {
      vec2 band = vLayer > 2.5 ? uBand.zw : uBand.xy;
      a = smoothstep(band.x, band.y, elev) * (vLayer > 2.5 ? uStrength.y : uStrength.x);
    }
    vec3 col = mix(uHorizon, mix(uFar, uNear, near), a);
    // The sun side of the sky reads warmer and lighter.
    float sun = max(dot(normalize(vDir.xz), normalize(uSunDir.xz)), 0.0);
    col = mix(col, uLit, sun * sun * 0.25 * a);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

/**
 * Crest elevation (radians above the horizon) of a range at azimuth a: broad massifs
 * plus ridged octaves (1 - |sin|) for sharp, readable peaks. Integer frequencies, so
 * the profile closes seamlessly all the way round.
 */
function crest(a, layer) {
  if (layer > 1) {
    const band = VALLEY[layer - 2];
    let e = 0;
    const s = 101 + layer * 17;
    for (const [o, f, w] of [[0, 7, 0.5], [1, 16, 0.35], [2, 31, 0.15]]) e += w * (1 - Math.abs(Math.sin(a * f + hash3(s, o, 1) * Math.PI * 2)));
    // a = 0 is straight downhill: dip there, so the valley reads as an opening.
    const gap = Math.pow(Math.max(0, Math.cos(a)), 6);
    return (band.crest + band.height * (e * e - 0.35) - 1.5 * gap) * DEG;
  }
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
  for (let layer = 0; layer < 2 + VALLEY.length; layer++) {
    const base = verts.length / 3;
    const R = radius * (0.97 - 0.02 * layer);
    for (let i = 0; i <= SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      const top = crest(a, layer);
      for (let r = 0; r < ROWS; r++) {
        const foot = layer > 1 ? (VALLEY[layer - 2].crest - VALLEY[layer - 2].fade - 2) * DEG : FOOT;
        const e = r === 0 ? foot : top;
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
      uHorizon: { value: new THREE.Color(PALETTE.skyHorizon) },
      uStrength: { value: new THREE.Vector2(VALLEY[0].strength, VALLEY[1].strength) },
      uBand: { value: new THREE.Vector4(...VALLEY.flatMap((b) => [b.crest - b.fade, b.crest + 0.4 * b.height])) },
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
