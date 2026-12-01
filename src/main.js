// Boot: renderer, quality tier, resize, main loop, adaptive resolution.
import * as THREE from 'three';
import './style.css';
import { detectQuality } from './quality.js';
import { LIGHT } from './art/palette.js';
import { Input } from './input/input.js';
import { Game } from './game.js';
import { SpeedBlur } from './fx/speedBlur.js';

const quality = detectQuality();
const canvas = document.getElementById('game');
const debug = new URLSearchParams(location.search).has('debug');

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: quality.antialias,
  powerPreference: 'high-performance',
  stencil: false,
});
// §3 renderer settings. PCFSoftShadowMap was removed in three r180+ (it falls back to
// PCF with a warning); PCFShadowMap is soft-filtered now, blurred via shadow.radius.
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = LIGHT.exposure;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const input = new Input(canvas);
const game = new Game(quality, input);
const blur = new SpeedBlur(renderer, quality);
renderer.info.autoReset = false; // two renders per frame while blurring: count both

let pixelRatio = quality.pixelRatio;
function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(w, h, false);
  game.resize(w, h);
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  blur.setSize(size.x, size.y);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', resize);
resize();

// Adaptive resolution (mobile tier): if frames are consistently slow, step the
// pixel ratio down. Cheap insurance for the 60 fps target on weaker phones.
let slowTime = 0;
let fpsAcc = 0;
let fpsFrames = 0;
function adapt(dt) {
  if (!quality.adaptive) return;
  if (dt > 1 / 50 && dt < 0.1) slowTime += dt;
  else slowTime = Math.max(0, slowTime - dt * 0.5);
  if (slowTime > 2 && pixelRatio > quality.minPixelRatio) {
    pixelRatio = Math.max(quality.minPixelRatio, pixelRatio - 0.25);
    slowTime = 0;
    resize();
  }
}

// Phones are landscape-only. While a touch device is held in portrait, the rotate
// prompt is up (CSS) and the ride is paused; taps made meanwhile are dropped.
const portrait = matchMedia('(orientation: portrait) and (pointer: coarse)');

// Android can lock orientation, but only in fullscreen and from a user gesture: try once
// on the first tap. iOS has no lock API (the rotate prompt covers it); errors are ignored.
function tryLandscapeLock() {
  if (!matchMedia('(pointer: coarse)').matches || !document.fullscreenEnabled) return;
  if (document.fullscreenElement || !screen.orientation || !screen.orientation.lock) return;
  document.documentElement
    .requestFullscreen({ navigationUI: 'hide' })
    .then(() => screen.orientation.lock('landscape'))
    .catch(() => {});
}
canvas.addEventListener('pointerup', tryLandscapeLock, { once: true });

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  if (portrait.matches) {
    input.consumeAction();
    input.consumeWing();
  } else game.update(dt);
  adapt(dt); // before drawing: a resize clears the canvas
  renderer.info.reset();
  blur.update(dt, game.player.snapshot, game.camera);
  blur.render(game.scene, game.camera);
  if (debug) {
    fpsAcc += dt;
    fpsFrames++;
    if (fpsAcc > 0.5) {
      const info = renderer.info.render;
      game.hud.setFps(`${Math.round(fpsFrames / fpsAcc)} fps · ${quality.name} · dpr ${pixelRatio} · ${info.calls} calls · ${(info.triangles / 1000).toFixed(0)}k tris · chunk ${game.terrain.lastBuildMs.toFixed(1)} ms`);
      fpsAcc = 0;
      fpsFrames = 0;
    }
  }
});

// Don't count time spent in the background as one giant frame; save the best on the way out.
document.addEventListener('visibilitychange', () => {
  clock.getDelta();
  if (document.hidden) game.saveProgress();
});
window.addEventListener('pagehide', () => game.saveProgress());

if (debug) window.__cloudcarver = { game, renderer, quality, blur };
