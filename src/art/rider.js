// §4 rider: a toy astro-snowboarder. White suit with orange trim, rounded helmet with a
// glossy visor, life-support pack with two hoses, chunky boots and gloves, orange
// twin-tip board. Leans with the carve, balances with its arms, tucks in the air and
// compresses on landing. Reads the player snapshot; never touches physics.
//
// Cheap by construction: every part is rigid, so the whole rider is ONE SkinnedMesh
// whose vertices are each bound 100% to a single bone (a "rigid skin"). That behaves
// like a tree of groups but draws in 3 calls (matte vertex-coloured body, glossy
// visor, glossy board base) instead of one per part. Bones also give real knees: a
// 2-bone IK keeps the boots planted on the board while the hips drop.
//
// Frame: board along local z (nose = -z), rider faces +x, y up; feet at the origin.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clamp, damp, smoothstep } from '../core/math.js';
import { PALETTE } from './palette.js';

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

// Rig dimensions (metres). Bind pose = straight legs, arms hanging.
const ANKLE_Y = 0.22;
const STANCE = 0.23; // half stance width (feet at z = ±STANCE)
const SHIN = 0.26;
const THIGH = 0.26;
const HIP_REST = ANKLE_Y + SHIN + THIGH; // 0.74
const SHOULDER = new THREE.Vector3(0, 1.12, 0.27);
const UPPER_ARM = 0.26;
const NECK = new THREE.Vector3(0.02, 1.22, 0);
const PACK = new THREE.Vector3(-0.29, 1.2, 0);
const TWIST = 0.5; // shoulders turned toward the nose, like a real rider

const C = {
  suit: PALETTE.riderSuit,
  shade: PALETTE.riderSuitShade,
  accent: PALETTE.riderAccent,
  dark: PALETTE.riderDark,
  board: PALETTE.riderBoard,
};

// ---------- geometry baking ----------
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

/**
 * Transform a primitive into rider space, paint it one colour and skin it. `bone` is a
 * bone index (rigid), or a function (x, y, z) of the bind-pose vertex returning
 * [boneA, boneB, t]: weight 1-t on A and t on B. Blended weights let a single limb
 * mesh bend smoothly through a joint instead of two parts meeting at a seam.
 */
function piece(geo, color, bone, pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1]) {
  // RoundedBoxGeometry is non-indexed; merging needs one kind, so flatten everything.
  if (geo.index) {
    const flat = geo.toNonIndexed();
    geo.dispose();
    geo = flat;
  }
  _q.setFromEuler(_e.set(rot[0], rot[1], rot[2]));
  geo.applyMatrix4(_m.compose(_p.set(pos[0], pos[1], pos[2]), _q, _s.set(scale[0], scale[1], scale[2])));
  geo.deleteAttribute('uv');
  geo.clearGroups();
  const pos3 = geo.attributes.position;
  const n = pos3.count;
  _c.setHex(color);
  const col = new Float32Array(n * 3);
  const si = new Uint16Array(n * 4);
  const sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
    if (typeof bone === 'number') {
      si[i * 4] = bone;
      sw[i * 4] = 1;
    } else {
      const [a, b, t] = bone(pos3.getX(i), pos3.getY(i), pos3.getZ(i));
      si[i * 4] = a;
      si[i * 4 + 1] = b;
      sw[i * 4] = 1 - t;
      sw[i * 4 + 1] = t;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  return geo;
}

const capsule = (r, len, cap = 4, rad = 14) => new THREE.CapsuleGeometry(r, len, cap, rad);
const box = (x, y, z) => new THREE.BoxGeometry(x, y, z); // tiny details only
const rbox = (x, y, z, r = 0.04, seg = 1) => new RoundedBoxGeometry(x, y, z, seg, r);
const ring = (r, tube, rad = 5, tub = 18, arc = Math.PI * 2) => new THREE.TorusGeometry(r, tube, rad, tub, arc);
const cyl = (r, h, seg = 14) => new THREE.CylinderGeometry(r, r, h, seg, 1);
const tube = (pts, r) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 16, r, 6);
const sphere = (r, w = 16, h = 11) => new THREE.SphereGeometry(r, w, h);

/**
 * A rounded, tapered limb or body as one lathe around +y: hemispherical caps at both
 * ends and a radius profile `keys` ([[y, r], ...] ascending, smooth in between).
 * One continuous surface per limb, so joints are skinned blends, not seams.
 */
function limb(keys, rad = 14, mid = 14, cap = 4) {
  const rAt = (y) => {
    if (y <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      const [y1, r1] = keys[i];
      if (y <= y1) {
        const [y0, r0] = keys[i - 1];
        return r0 + (r1 - r0) * smoothstep(y0, y1, y);
      }
    }
    return keys[keys.length - 1][1];
  };
  const yBot = keys[0][0];
  const yTop = keys[keys.length - 1][0];
  const rb = keys[0][1];
  const rt = keys[keys.length - 1][1];
  const pts = [];
  for (let i = 0; i <= cap; i++) {
    const a = -Math.PI / 2 + (Math.PI / 2) * (i / cap);
    pts.push(new THREE.Vector2(i === 0 ? 0 : rb * Math.cos(a), yBot + rb + rb * Math.sin(a)));
  }
  for (let j = 1; j < mid; j++) {
    const y = yBot + rb + (yTop - rt - (yBot + rb)) * (j / mid);
    pts.push(new THREE.Vector2(rAt(y), y));
  }
  for (let i = 0; i <= cap; i++) {
    const a = (Math.PI / 2) * (i / cap);
    pts.push(new THREE.Vector2(i === cap ? 0 : rt * Math.cos(a), yTop - rt + rt * Math.sin(a)));
  }
  return new THREE.LatheGeometry(pts, rad);
}

// Bone indices.
const B = { root: 0, shinL: 1, thighL: 2, shinR: 3, thighR: 4, pelvis: 5, spine: 6, head: 7, armL: 8, foreL: 9, armR: 10, foreR: 11, hose: 12 };

function buildGeometry() {
  const matte = [];
  const add = (...a) => matte.push(piece(...a));

  // Board: orange twin tip (same capsule as before so contact and length are unchanged),
  // a white centre stripe and dark highbacks.
  const board = capsule(0.17, 1.2, 6, 10).rotateX(Math.PI / 2);
  add(board.clone(), C.board, B.root, [0, 0.06, 0], [0, 0, 0], [1, 0.16, 1]);
  add(capsule(0.035, 0.95, 3, 8).rotateX(Math.PI / 2), C.suit, B.root, [0, 0.083, 0], [0, 0, 0], [1, 0.25, 1]);
  for (const z of [-STANCE, STANCE]) {
    add(box(0.04, 0.17, 0.19), C.dark, B.root, [-0.165, 0.19, z], [0, 0, 0.18]);
    // Chunky moon boots: dark sole, white shell, orange toe cap.
    add(rbox(0.33, 0.05, 0.23, 0.02), C.dark, B.root, [0.02, 0.1, z]);
    add(rbox(0.3, 0.15, 0.21, 0.065, 2), C.suit, B.root, [0.02, 0.175, z]);
    add(rbox(0.08, 0.095, 0.195, 0.04), C.accent, B.root, [0.15, 0.16, z]);
  }

  // Legs: one tapered limb per side from inside the boot up into the pelvis. Skin
  // weights hand it from shin to thigh across the knee and from thigh to pelvis at
  // the hip, so the IK bend reads as a soft knee instead of two capsules meeting.
  const KNEE = ANKLE_Y + SHIN;
  for (const [z, shin, thigh] of [[-STANCE, B.shinL, B.thighL], [STANCE, B.shinR, B.thighR]]) {
    const legW = (x, y) =>
      y < KNEE + 0.1 ? [shin, thigh, smoothstep(KNEE - 0.05, KNEE + 0.05, y)] : [thigh, B.pelvis, smoothstep(HIP_REST - 0.04, HIP_REST + 0.06, y)];
    const leg = limb([[0.15, 0.085], [0.3, 0.096], [0.4, 0.1], [KNEE, 0.097], [0.58, 0.11], [0.7, 0.12], [0.8, 0.12]]);
    add(leg, C.suit, legW, [0, 0, z]);
    add(ring(0.1, 0.03), C.accent, shin, [0, ANKLE_Y + 0.05, z], [Math.PI / 2, 0, 0]);
    add(sphere(0.078, 12, 8), C.accent, legW, [0.07, KNEE, z], [0, 0, 0], [0.55, 1, 1.05]);
  }

  // Pelvis and belt.
  add(capsule(0.14, 0.2, 5, 16).rotateX(Math.PI / 2), C.suit, B.pelvis, [0, HIP_REST - 0.02, 0]);
  add(ring(0.218, 0.035), C.accent, (x, y) => [B.pelvis, B.spine, smoothstep(0.74, 0.86, y)], [0.01, 0.79, 0], [Math.PI / 2, 0, 0], [0.95, 1.08, 1]);

  // Torso: one puffy lathe, elliptical in plan, blended from pelvis to spine through the
  // waist so the forward bend stays smooth. Orange chest unit, dark readout, collar.
  const torso = limb([[0.6, 0.16], [0.7, 0.2], [0.8, 0.212], [0.95, 0.238], [1.08, 0.235], [1.18, 0.205], [1.3, 0.14]], 18, 16, 5);
  add(torso, C.suit, (x, y) => [B.pelvis, B.spine, smoothstep(0.74, 0.86, y)], [0.01, 0, 0], [0, 0, 0], [0.95, 1, 1.08]);
  add(rbox(0.07, 0.17, 0.21, 0.03), C.accent, B.spine, [0.215, 0.99, 0]);
  add(box(0.02, 0.06, 0.12), C.dark, B.spine, [0.252, 1.01, 0]);
  add(ring(0.145, 0.04, 6, 24), C.accent, B.spine, [NECK.x, NECK.y + 0.01, 0], [Math.PI / 2, 0, 0]);

  // Life-support pack: white shell, orange lid, two dark thruster vents.
  add(rbox(0.18, 0.38, 0.34, 0.065, 2), C.suit, B.spine, [PACK.x, 0.98, 0]);
  add(rbox(0.2, 0.06, 0.36, 0.03), C.accent, B.spine, [PACK.x, 1.18, 0]);
  add(box(0.012, 0.22, 0.04), C.shade, B.spine, [PACK.x - 0.093, 0.97, -0.08]);
  add(box(0.012, 0.22, 0.04), C.shade, B.spine, [PACK.x - 0.093, 0.97, 0.08]);
  for (const z of [-0.09, 0.09]) add(cyl(0.045, 0.05), C.dark, B.spine, [PACK.x, 0.775, z]);

  // Hoses on their own bone so they can sway a little: pack -> collar, pack -> chest unit.
  add(tube([[-0.27, 1.19, -0.15], [-0.25, 1.31, -0.21], [-0.09, 1.31, -0.23], [0.0, 1.24, -0.16]], 0.028), C.dark, B.hose);
  add(tube([[-0.26, 0.88, 0.17], [-0.15, 0.79, 0.3], [0.08, 0.79, 0.3], [0.21, 0.9, 0.13]], 0.028), C.dark, B.hose);
  add(cyl(0.04, 0.04), C.accent, B.hose, [-0.27, 1.19, -0.15], [0, 0, 0]);
  add(cyl(0.04, 0.05).rotateZ(Math.PI / 2), C.accent, B.hose, [-0.26, 0.88, 0.17], [0, 0, 0]);

  // Helmet: big white dome, orange crest stripe over the top, side lamps, visor trim.
  const hc = [NECK.x + 0.01, NECK.y + 0.2, 0]; // helmet centre
  add(sphere(0.23, 24, 16), C.suit, B.head, hc);
  add(ring(0.232, 0.026, 5, 18, 2.55).rotateZ(1.0), C.accent, B.head, hc);
  for (const z of [-0.225, 0.225]) add(cyl(0.06, 0.05, 18).rotateX(Math.PI / 2), C.accent, B.head, [hc[0] - 0.02, hc[1] - 0.01, z]);
  // Visor is a spherical cap around an axis pointing forward and a little down; the
  // trim ring sits on its rim.
  const VR = 0.24;
  const VCAP = 0.95;
  const vTilt = -0.12;
  const axis = new THREE.Vector3(Math.cos(vTilt), Math.sin(vTilt), 0);
  const rimC = axis.clone().multiplyScalar(VR * Math.cos(VCAP));
  add(ring(VR * Math.sin(VCAP), 0.022, 5, 26).rotateY(Math.PI / 2).rotateZ(vTilt), C.accent, B.head, [hc[0] + rimC.x, hc[1] + rimC.y, 0]);

  // Arms: one tapered limb from a ball at the shoulder to the wrist. The top of the
  // ball stays weighted to the spine, so raising the arm stretches a soft deltoid out of
  // the torso; the elbow is a blend from upper arm to forearm. Orange shoulder pad,
  // orange cuff, chunky glove with a thumb. Built hanging straight down; bones pose it.
  const sy = SHOULDER.y;
  const ELBOW = sy - UPPER_ARM;
  for (const [s, arm, fore] of [[-1, B.armL, B.foreL], [1, B.armR, B.foreR]]) {
    const z = SHOULDER.z * s;
    const armW = (x, y) =>
      y > ELBOW + 0.12 ? [arm, B.spine, smoothstep(sy + 0.02, sy + 0.09, y) * 0.6] : [fore, arm, smoothstep(ELBOW - 0.05, ELBOW + 0.05, y)];
    add(limb([[0.635, 0.066], [0.72, 0.07], [ELBOW, 0.074], [0.98, 0.083], [1.1, 0.09], [1.21, 0.09]]), C.suit, armW, [0, 0, z]);
    add(sphere(0.108, 14, 9), C.accent, arm, [0, sy + 0.015, z], [0, 0, 0], [1, 0.8, 1]);
    add(ring(0.074, 0.03), C.accent, fore, [0, ELBOW - 0.2, z], [Math.PI / 2, 0, 0]);
    add(rbox(0.125, 0.13, 0.11, 0.05, 2), C.suit, fore, [0.005, ELBOW - 0.285, z]);
    add(capsule(0.03, 0.05, 3, 10), C.suit, fore, [0.07, ELBOW - 0.255, z - 0.02 * s], [0, 0, 0.5]);
  }

  const visor = [
    piece(new THREE.SphereGeometry(VR, 22, 8, 0, Math.PI * 2, 0, VCAP).rotateZ(-Math.PI / 2 + vTilt), PALETTE.visor, B.head, hc),
  ];
  const base = [piece(board.clone(), PALETTE.boardBase, B.root, [0, 0.035, 0], [0, 0, 0], [1.03, 0.06, 1.02])];
  board.dispose();

  const parts = [matte, visor, base].map((list) => {
    const flat = mergeGeometries(list, false);
    for (const p of list) p.dispose();
    // Re-index: welds the duplicated corners from flattening, so each shared vertex is
    // skinned once (about a third of the vertex-shader work of the flat version).
    const g = mergeVertices(flat);
    flat.dispose();
    return g;
  });
  const geo = mergeGeometries(parts, true); // groups 0..2 -> one material each
  for (const p of parts) p.dispose();
  return geo;
}

// ---------- rig ----------
function buildBones() {
  const world = [];
  const bones = [];
  const make = (idx, parentIdx, x, y, z) => {
    const b = new THREE.Bone();
    world[idx] = new THREE.Vector3(x, y, z);
    if (parentIdx >= 0) {
      b.position.copy(world[idx]).sub(world[parentIdx]);
      bones[parentIdx].add(b);
    }
    bones[idx] = b;
  };
  make(B.root, -1, 0, 0, 0);
  make(B.shinL, B.root, 0, ANKLE_Y, -STANCE);
  make(B.thighL, B.shinL, 0, ANKLE_Y + SHIN, -STANCE);
  make(B.shinR, B.root, 0, ANKLE_Y, STANCE);
  make(B.thighR, B.shinR, 0, ANKLE_Y + SHIN, STANCE);
  make(B.pelvis, B.root, 0, HIP_REST, 0);
  make(B.spine, B.pelvis, 0, HIP_REST, 0);
  make(B.head, B.spine, NECK.x, NECK.y, 0);
  make(B.armL, B.spine, 0, SHOULDER.y, -SHOULDER.z);
  make(B.foreL, B.armL, 0, SHOULDER.y - UPPER_ARM, -SHOULDER.z);
  make(B.armR, B.spine, 0, SHOULDER.y, SHOULDER.z);
  make(B.foreR, B.armR, 0, SHOULDER.y - UPPER_ARM, SHOULDER.z);
  make(B.hose, B.spine, PACK.x, PACK.y, 0);
  return bones;
}

export class Rider {
  constructor(scene, mats) {
    this.root = new THREE.Group();
    this.geo = buildGeometry();
    this.bones = buildBones();
    const mesh = (this.mesh = new THREE.SkinnedMesh(this.geo, [mats.rider, mats.visor, mats.boardBase]));
    mesh.add(this.bones[B.root]);
    mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(this.bones));
    mesh.castShadow = true;
    mesh.frustumCulled = false; // always on screen; skinned bounds would go stale anyway
    this.root.add(mesh);
    scene.add(this.root);

    this.up = new THREE.Vector3(0, 1, 0);
    this._qA = new THREE.Quaternion();
    this._qY = new THREE.Quaternion();
    this._qR = new THREE.Quaternion();
    this.reset();
  }

  reset() {
    this.up.set(0, 1, 0);
    this.lean = 0;
    this.crouch = 0;
    this.air = 0;
    this.twist = 0;
    this.hoseLag = 0;
    this.t = 0;
  }

  update(dt, ps) {
    this.t += dt;
    this.root.position.copy(ps.position);

    const grounded = ps.state === 'ride';
    this.up.lerp(grounded ? ps.normal : Y, 1 - Math.exp(-14 * dt)).normalize();

    const carve = grounded ? -ps.steer * clamp(ps.speedFrac * 1.6, 0, 1) * 0.5 : 0;
    const prevLean = this.lean;
    this.lean = damp(this.lean, carve, 10, dt);
    this.air = damp(this.air, grounded ? 0 : 1, 6, dt);
    this.twist = damp(this.twist, ps.steer * 0.18, 6, dt);

    // Crouch: deeper with speed and carving; tucked in the air; compression on landing
    // scaled by how hard the landing was.
    let c = 0.12 + 0.1 * ps.speedFrac + 0.12 * Math.abs(ps.steer);
    if (ps.state === 'air') c = 0.34;
    if (ps.events.landed) this.crouch = clamp(0.3 + ps.events.landImpact * 0.04, 0.3, 0.7);
    this.crouch = damp(this.crouch, c, 7, dt);
    const k = this.crouch;

    const b = this.bones;
    // Hips drop and sit back a touch; knees solve to keep the boots on the board.
    const hipX = -0.05 * k;
    const hipY = HIP_REST - 0.02 - k * 0.42;
    b[B.pelvis].position.set(hipX, hipY, 0);
    this.solveLeg(b[B.shinL], b[B.thighL], hipX, hipY);
    this.solveLeg(b[B.shinR], b[B.thighR], hipX, hipY);

    // Upper body bends forward with the crouch and twists a little into the turn.
    b[B.spine].rotation.set(0, TWIST + this.twist, -0.08 - k * 0.5);
    // The head counters the bend and looks down the fall line.
    b[B.head].rotation.set(0, 0.3 - this.twist * 0.5, 0.06 + k * 0.4 - this.lean * 0.3);

    // Arms balance: they swing against the lean, spread wide in the air, and the
    // leading (nose-side) arm rides higher than the trailing one.
    const swing = 0.25 + this.lean * 1.3;
    const spread = 0.45 + 0.55 * this.air + 0.2 * Math.abs(this.lean);
    b[B.armL].rotation.set(spread + 0.25, 0, swing);
    b[B.armR].rotation.set(-spread + 0.1, 0, swing - 0.15);
    const elbow = 0.55 + 0.4 * k;
    b[B.foreL].rotation.z = elbow;
    b[B.foreR].rotation.z = elbow + 0.15;

    // Hoses: a slow idle sway plus a lag behind lean changes.
    const leanRate = dt > 0 ? (this.lean - prevLean) / dt : 0;
    this.hoseLag = damp(this.hoseLag, clamp(-leanRate * 0.05, -0.08, 0.08), 5, dt);
    b[B.hose].rotation.set(Math.sin(this.t * 2.3) * 0.025 + this.hoseLag, 0, this.air * 0.05);

    this._qA.setFromUnitVectors(Y, this.up);
    this._qY.setFromAxisAngle(Y, -ps.heading);
    this._qR.setFromAxisAngle(Z, this.lean);
    this.root.quaternion.copy(this._qA).multiply(this._qY).multiply(this._qR);
  }

  /** 2-bone IK in the rider's x-y plane: ankle fixed, hip at (hx, hy), knee forward (+x). */
  solveLeg(shin, thigh, hx, hy) {
    const dx = hx;
    const dy = hy - ANKLE_Y;
    const d = clamp(Math.hypot(dx, dy), 0.05, SHIN + THIGH - 1e-4);
    const phi = Math.atan2(dx, dy); // ankle->hip angle from vertical, + toward +x
    const alpha = Math.acos(clamp((SHIN * SHIN + d * d - THIGH * THIGH) / (2 * SHIN * d), -1, 1));
    const shinA = phi + alpha; // knee pushed forward
    const kx = SHIN * Math.sin(shinA);
    const ky = SHIN * Math.cos(shinA);
    const thighA = Math.atan2(dx - kx, dy - ky);
    // Rotating +y by θ about z gives (-sin θ, cos θ), so a forward angle a is θ = -a.
    shin.rotation.z = -shinA;
    thigh.rotation.z = -(thighA - shinA);
  }

  dispose() {
    this.root.removeFromParent();
    this.mesh.skeleton.dispose();
    this.geo.dispose();
  }
}
