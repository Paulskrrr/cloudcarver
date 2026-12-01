// Game flow: title -> playing, forever. A calm endless run: no fail state, no restart.
// The best distance is saved while riding. Owns the world, player and visual modules,
// and calls update(dt, playerState) on each.
import * as THREE from 'three';
import { PALETTE, AIR } from './art/palette.js';
import { createMaterials, disposeMaterials } from './art/materials.js';
import { Sky } from './art/sky.js';
import { Lighting } from './art/lighting.js';
import { Rider } from './art/rider.js';
import { Heightfield } from './world/heightfield.js';
import { Terrain } from './world/terrain.js';
import { Obstacles } from './world/obstacles.js';
import { Boosts } from './world/boosts.js';
import { Player } from './player/player.js';
import { ChaseCamera } from './camera/chaseCamera.js';
import { CarveTrail } from './fx/carveTrail.js';
import { SnowPuffs } from './fx/snowPuffs.js';
import { SnowEffects } from './fx/snowEffects.js';
import { WindStreaks } from './fx/windStreaks.js';
import { WingTrails } from './fx/wingTrails.js';
import { NitroJets } from './fx/nitroJets.js';
import { ChargeBurst } from './fx/chargeBurst.js';
import { GameAudio } from './audio/audio.js';
import { Hud } from './ui/hud.js';
import { Settings } from './ui/settings.js';
import { loadBest, saveBest } from './ui/storage.js';
import { randomSeed } from './core/rng.js';
import { CAMERA } from './config.js';

const SAVE_EVERY = 2; // s between best-distance saves while riding

export class Game {
  constructor(quality, input) {
    this.quality = quality;
    this.input = input;

    const scene = (this.scene = new THREE.Scene());
    scene.background = new THREE.Color(PALETTE.skyHorizon);
    // §3 fog, ending in the horizon colour at fogFar. Linear (smoothstep) from AIR.near
    // with a lilac middle distance (art/mountains.js), so the side mountains stay crisp.
    scene.fog = new THREE.Fog(PALETTE.skyHorizon, quality.fogFar * AIR.near, quality.fogFar);
    this.camera = new THREE.PerspectiveCamera(CAMERA.fovBase, 1, 0.1, quality.fogFar + 30);

    this.mats = createMaterials();
    this.hf = new Heightfield(randomSeed());
    this.sky = new Sky(scene, quality.fogFar);
    this.lighting = new Lighting(scene, quality);
    this.obstacles = new Obstacles(scene, this.hf, quality, this.mats);
    this.terrain = new Terrain(scene, this.hf, quality, this.mats, this.obstacles);
    this.player = new Player(this.hf, this.obstacles);
    this.boosts = new Boosts(scene, this.hf, quality, this.player); // after the player: reads its position
    this.rider = new Rider(scene, this.mats);
    this.chase = new ChaseCamera(this.camera, this.hf);
    this.trail = new CarveTrail(scene, quality, this.hf);
    this.puffs = new SnowPuffs(scene, quality, this.mats, this.camera);
    this.spray = new SnowEffects(this.puffs, this.hf, this.obstacles, quality);
    this.streaks = new WindStreaks(scene, quality, this.camera);
    this.wingTrails = new WingTrails(scene, this.rider, this.camera); // after the rider: reads its wing tips
    this.nitroJets = new NitroJets(scene, this.rider, quality); // after the rider: reads its jet nozzles
    this.chargeBurst = new ChargeBurst(scene, quality);
    this.visuals = [this.boosts, this.obstacles.landmarks, this.lighting, this.rider, this.trail, this.spray, this.puffs, this.streaks, this.wingTrails, this.nitroJets, this.chargeBurst];

    this.hud = new Hud();
    this.hud.bindWing(() => input.pressWing());
    this.hud.bindNitro(() => input.pressNitro());
    this.audio = new GameAudio();
    this.settings = new Settings((s) => {
      this.hud.applySettings(s);
      this.audio.setEnabled(s.sound);
      this.audio.setMusic(s.music);
    });
    this.best = loadBest();
    this.mode = 'title';
    this.saveTimer = 0;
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
    const wing = input.consumeWing();
    const nitro = input.consumeNitro();
    const player = this.player;

    if (this.mode === 'title') {
      // An open settings panel swallows Space / taps, so a toggle never starts the ride.
      if (action && !this.settings.open) this.start();
    } else {
      player.update(dt, { steer: input.steer, fwd: input.fwd, action, wing, nitro });
      this.saveTimer += dt;
      if (this.saveTimer > SAVE_EVERY) this.saveProgress();
    }

    const ps = player.snapshot;
    this.terrain.update(-player.pos.z, player.pos.x);
    for (const v of this.visuals) v.update(dt, ps);
    this.audio.update(dt, ps);
    this.chase.update(dt, ps);
    this.sky.update(this.camera);
    if (this.mode === 'playing') this.hud.update(ps, Math.max(this.best, Math.floor(ps.distance)), dt);
  }

  /** Persist the best distance. Called periodically and when the page is hidden. */
  saveProgress() {
    this.saveTimer = 0;
    if (this.mode !== 'playing') return;
    const d = Math.floor(this.player.distance);
    if (d > this.best) {
      this.best = d;
      saveBest(d);
    }
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.chase.setAspect(w / h);
  }

  dispose() {
    this.audio.dispose();
    for (const v of this.visuals) v.dispose();
    this.sky.dispose();
    this.terrain.dispose();
    this.obstacles.dispose();
    disposeMaterials(this.mats);
  }
}
