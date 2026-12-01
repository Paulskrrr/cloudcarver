// The side mountains' look: everything off the valley floor, seen from flight altitude.
//
// Their detail is made per pixel, so it stays crisp however far apart the terrain
// vertices are out there (up to ~25 m across): flat low-poly facets (a procedural
// triangle lattice that tilts the shading normal), hard-edged rock and snow picked per
// facet from the slope, quiet strata and snow lodged on the rock, and a soft bounce
// light so the flanks facing away from the sun keep their shape. Only shading: the
// geometry, heightfield and collisions are untouched. No textures.
//
// Also the air in front of them (installAir): fog that leaves the middle distance
// clear, turns it lilac, and only then melts it into the horizon colour.
import * as THREE from 'three';
import { PALETTE, MOUNTAIN, AIR } from './palette.js';

const glsl = (hex) => {
  // Raw sRGB components: the fog chunk runs after the colour space conversion.
  const c = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => (v / 255).toFixed(4));
  return `vec3(${c.join(', ')})`;
};

/**
 * Aerial perspective for every fogged material, used with THREE.Fog (linear). Distance
 * first tints toward AIR.haze, so far ridges stand as lilac silhouettes against the
 * peach sky, and the last stretch before fogFar blends into the fog colour itself, so
 * the end of the mesh still can't be seen. Must run before any material compiles.
 */
export function installAir() {
  THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
		vec3 airColor = mix( ${glsl(AIR.haze)}, fogColor, smoothstep( ${AIR.melt[0].toFixed(2)}, ${AIR.melt[1].toFixed(2)}, fogFactor ) );
		gl_FragColor.rgb = mix( gl_FragColor.rgb, airColor, fogFactor );
	#endif
#endif
`;
}

const VERT_DECL = /* glsl */ `
attribute vec2 aMtn;
varying vec2 vMtn;
varying vec3 vWPos;
varying vec3 vWNormal;
`;

// Chunk meshes sit at the origin with no transform: object space is world space.
const VERT_MAIN = /* glsl */ `
vMtn = aMtn;
vWPos = position;
vWNormal = normal;
`;

const FRAG_DECL = /* glsl */ `
varying vec2 vMtn;
varying vec3 vWPos;
varying vec3 vWNormal;
uniform vec3 uSnow;
uniform vec3 uSnowShade;
uniform vec3 uRockWarm;
uniform vec3 uRockCool;
uniform vec3 uBounce;
uniform vec3 uBounceDir;

float mHash(vec2 c) {
  c = mod(c, 289.0);
  vec3 p = fract(vec3(c.xyx) * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float mNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mHash(i), mHash(i + vec2(1.0, 0.0)), f.x), mix(mHash(i + vec2(0.0, 1.0)), mHash(i + 1.0), f.x), f.y);
}

// A lattice of triangles with a random height at every corner. Returns the slope of the
// triangle under p (xy, per cell) and one random value for that triangle (z).
vec3 mFacet(vec2 p) {
  vec2 i = floor(p + (p.x + p.y) * 0.3660254);
  vec2 a = p - i + (i.x + i.y) * 0.2113249;
  vec2 o = a.x > a.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  float h0 = mHash(i);
  float h1 = mHash(i + o);
  float h2 = mHash(i + 1.0);
  vec2 e1 = o - 0.2113249;
  vec2 e2 = vec2(0.5773503);
  float d1 = h1 - h0;
  float d2 = h2 - h0;
  float det = e1.x * e2.y - e1.y * e2.x;
  vec2 g = vec2(d1 * e2.y - e1.y * d2, e1.x * d2 - d1 * e2.x) / det;
  return vec3(g, fract(h0 * 7.13 + h1 * 11.71 + h2 * 5.37 + o.x * 0.5));
}

// 0 -> 1 where v crosses zero, one pixel wide: hard edges without aliasing.
float mEdge(float v) {
  return clamp(v / max(fwidth(v), 1e-4) + 0.5, 0.0, 1.0);
}
`;

// Runs after <color_fragment>: replaces the vertex colour on the mountains and leaves
// the faceted world normal in mNormal for the lighting.
const FRAG_COLOR = /* glsl */ `
vec3 mNormal = normalize(vWNormal);
float mWild = vMtn.x;
if (mWild > 0.001) {
  vec2 w = vWPos.xz;
  // Turn and bend the lattice so its lines never run along the fall line.
  vec2 q = mat2(0.906, 0.423, -0.423, 0.906) * w;
  q += 2.5 * vec2(sin(w.y * 0.071), sin(w.x * 0.093));
  vec3 fc = mFacet(q / vec2(${MOUNTAIN.facet[0].toFixed(1)}, ${MOUNTAIN.facet[1].toFixed(1)}));
  vec2 g = fc.xy / vec2(${MOUNTAIN.facet[0].toFixed(1)}, ${MOUNTAIN.facet[1].toFixed(1)});
  g = mat2(0.906, -0.423, 0.423, 0.906) * g;
  // Facets smaller than a few pixels fade out instead of sparkling.
  float fine = 1.0 - smoothstep(0.12, 0.3, length(fwidth(q)) / ${MOUNTAIN.facet[1].toFixed(1)});
  // The big planes under them: what still reads from far off.
  vec3 bc = mFacet(q / vec2(${MOUNTAIN.massif[0].toFixed(1)}, ${MOUNTAIN.massif[1].toFixed(1)}) + 37.0);
  vec2 bg = bc.xy / vec2(${MOUNTAIN.massif[0].toFixed(1)}, ${MOUNTAIN.massif[1].toFixed(1)});
  bg = mat2(0.906, -0.423, 0.423, 0.906) * bg;
  // The massif lattice is coarse, so its tilt is scaled up to a matching angle.
  vec2 tilt = g * (${MOUNTAIN.relief.toFixed(2)} * fine) + bg * ${(MOUNTAIN.massifRelief * 4).toFixed(2)} * mWild;
  vec3 base = mNormal;
  mNormal = normalize(base - vec3(tilt.x, 0.0, tilt.y));

  // Rock where it is steep. The facet's own tilt leads, so patches are whole triangles;
  // broad noise stretched across the wall (down its fall line) breaks the band into
  // ribs and snow chutes.
  float broad = mNoise(vec2(w.x / 46.0, w.y / 19.0));
  float steep = 1.0 - mix(base.y, mNormal.y, 0.8);
  float score = steep - ${MOUNTAIN.rockSteep.toFixed(3)} + (broad - 0.5) * ${MOUNTAIN.ribs.toFixed(3)};
  float rock = mEdge(score);
  float tone = mix(0.5, fc.z, fine);

  // Snow: cream, each facet a slightly different tone, bluer as it steepens or creases.
  // Broad hollows of the noise are the chutes: a cooler streak down the wall.
  float shade = 0.24 * tone + 0.12 * bc.z + 0.22 * smoothstep(0.55, 0.2, broad) + 0.9 * max(steep - 0.07, 0.0) + vMtn.y;
  shade = clamp(shade - 0.08, 0.0, 0.75);
  vec3 mtn = mix(uSnow, uSnowShade, shade);

  if (rock > 0.0) {
    // Whole massifs are terracotta or slate-violet, with a soft change between them.
    float patchN = mNoise(q / 83.0 + 19.0);
    vec3 stone = mix(uRockWarm, uRockCool, smoothstep(0.42, 0.62, patchN));
    stone = mix(stone, uSnow, 0.04) * (0.88 + 0.28 * tone);
    // Quiet strata following the base slope (y - ${MOUNTAIN.slope.toFixed(2)} z is level along the run).
    float level = (vWPos.y - ${MOUNTAIN.slope.toFixed(2)} * vWPos.z) / ${MOUNTAIN.strata.toFixed(1)} + broad * 0.8;
    float layer = abs(fract(level) - 0.5); // 0 mid-layer .. 0.5 at its edges
    float strataFade = 1.0 - smoothstep(0.12, 0.3, fwidth(level));
    stone = mix(stone, uSnow, 0.1 * mEdge(0.15 - layer) * strataFade);
    // Snow lodged in the rock: a few whole facets, on the gentler faces. They give the
    // faces their scale.
    float lodged = step(0.86, fc.z) * fine * (1.0 - smoothstep(0.32, 0.44, steep));
    stone = mix(stone, mix(uSnow, uSnowShade, 0.18), lodged);
    mtn = mix(mtn, stone, rock);
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, mtn, mWild);
}
`;

const FRAG_NORMAL = /* glsl */ `
if (mWild > 0.001) normal = normalize(mix(normal, normalize((viewMatrix * vec4(mNormal, 0.0)).xyz), mWild));
`;

// A soft second light from down-valley: the shaded flank keeps lit and unlit facets.
const FRAG_LIGHT = /* glsl */ `
if (mWild > 0.001) outgoingLight += diffuseColor.rgb * uBounce * (max(dot(mNormal, uBounceDir), 0.0) * mWild);
`;

/** Add the mountain shading to the terrain material (chains any earlier onBeforeCompile). */
export function addMountains(material) {
  const uniforms = {
    uSnow: { value: new THREE.Color(PALETTE.snowLit) },
    uSnowShade: { value: new THREE.Color(PALETTE.snowShade) },
    uRockWarm: { value: new THREE.Color(PALETTE.rockCliff) },
    // Slate lifted toward periwinkle: pure slate turns ink-dark on the shaded flank.
    uRockCool: { value: new THREE.Color(PALETTE.rockBoulder).lerp(new THREE.Color(PALETTE.snowShade), 0.3) },
    uBounce: { value: new THREE.Color(MOUNTAIN.bounce).multiplyScalar(MOUNTAIN.bounceIntensity) },
    uBounceDir: { value: new THREE.Vector3(...MOUNTAIN.bounceDir).normalize() },
  };
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_DECL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_DECL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAG_COLOR}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAG_NORMAL}`)
      .replace('#include <opaque_fragment>', `${FRAG_LIGHT}\n#include <opaque_fragment>`);
    before.call(material, shader, renderer);
  };
  material.customProgramCacheKey = () => `${key}-mtn1`;
  return material;
}
