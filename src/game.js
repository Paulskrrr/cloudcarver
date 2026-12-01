// Game flow: title -> playing -> crashed -> (new seed) playing ...
// Owns the world, player and visual modules, and calls update(dt, playerState) on each.
import * as THREE from 'three';
import { PALETTE } from './art/palette.js';
import { createMaterials, disposeMaterials } from './art/materials.js';
import { Sky } from './art/sky.js';
import { Lighting } from './art/lighting.js';
import { Rider } from './art/rider.js';
import { Heightfield } from './world/heightfield.js';
import { Terrain } from './world/terrain.js';
import { Obstacles } from './world/obstacles.js';
import { Player } from './player/player.js';
import { ChaseCamera } from './camera/chaseCamera.js';
import { CarveTrail } from './fx/carveTrail.js';
import { SnowPuffs } from './fx/snowPuffs.js';
import { WindStreaks } from './fx/windStreaks.js';
import { Hud } from './ui/hud.js';
import { loadBest, saveBest } from './ui/storage.js';
import { randomSeed } from './core/rng.js';
import { CAMERA } from './config.js';

const RESTART_DELAY = 0.6; // s before the crash screen accepts input (no accidental restarts)

export class Game {
  constructor(quality, input) {
    this.quality = quality;
    this.input = input;

    const scene = (this.scene = new THREE.Scene());
    scene.background = new THREE.Color(PALETTE.skyHorizon);
    scene.fog = new THREE.Fog(PALETTE.skyHorizon, quality.fogNear, quality.fogFar);
    this.camera = new THREE.PerspectiveCamera(CAMERA.fovBase, 1, 0.1, quality.fogFar + 30);

    this.mats = createMaterials();
    this.hf = new Heightfield(randomSeed());
    this.sky = new Sky(scene, quality.fogFar);
    this.lighting = new Lighting(scene, quality);
    this.obstacles = new Obstacles(scene, this.hf, quality, this.mats);
    this.terrain = new Terrain(scene, this.hf, quality, this.mats, this.obstacles);
    this.player = new Player(this.hf, this.obstacles);
    this.rider = new Rider(scene, this.mats);
    this.chase = new ChaseCamera(this.camera, this.hf);
    this.trail = new CarveTrail(scene, quality);
    this.puffs = new SnowPuffs(scene, quality);
    this.streaks = new WindStreaks(scene, quality, this.camera);
    this.visuals = [this.lighting, this.rider, this.trail, this.puffs, this.streaks];

    this.hud = new Hud();
    this.best = loadBest();
    this.mode = 'title';
    this.crashTime = 0;
    this.viewH = 800;
    this.newRun(false);
    this.hud.showTitle(this.best);
  }

  /** Fresh seed, fresh world, rider at the top. */
  newRun(randomize = true) {
    if (randomize) this.hf.setSeed(randomSeed());
    this.terrain.reset(0);
    this.player.reset(0);
    for (const v of this.visuals) v.reset?.();
    this.chase.snap(this.player.snapshot);
  }

  start() {
    this.mode = 'playing';
    this.hud.showPlaying();
  }

  update(dt) {
    const input = this.input;
    input.update(dt);
    const action = input.consumeAction();
    const player = this.player;

    if (this.mode === 'title') {
      if (action) this.start();
    } else if (this.mode === 'playing') {
      player.update(dt, { steer: input.steer, action });
      if (player.crashDone) this.onCrash();
    } else if (this.mode === 'crashed') {
      player.update(dt, { steer: 0, action: false });
      this.crashTime += dt;
      if (action && this.crashTime > RESTART_DELAY) {
        this.newRun(true);
        this.start();
      }
    }

    const ps = player.snapshot;
    this.terrain.update(-player.pos.z);
    for (const v of this.visuals) v.update(dt, ps);
    this.chase.update(dt, ps);
    this.puffs.setViewport(this.viewH, this.camera.fov);
    this.sky.update(this.camera);
    if (this.mode === 'playing') this.hud.update(ps);
  }

  onCrash() {
    const d = Math.floor(this.player.distance);
    const isNew = d > this.best;
    if (isNew) {
      this.best = d;
      saveBest(d);
    }
    this.mode = 'crashed';
    this.crashTime = 0;
    this.hud.showCrash(d, this.best, isNew);
  }

  resize(w, h, pixelRatio) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.chase.setAspect(w / h);
    this.viewH = h * pixelRatio;
  }

  dispose() {
    for (const v of this.visuals) v.dispose();
    this.sky.dispose();
    this.terrain.dispose();
    this.obstacles.dispose();
    disposeMaterials(this.mats);
  }
}
