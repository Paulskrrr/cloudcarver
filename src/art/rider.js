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
import { TAU, clamp, damp, lerp, smoothstep } from '../core/math.js';
import { PHYS, TRICK } from '../config.js';
import { PALETTE } from './palette.js';

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
// Wingsuit flight pose: lie prone, head along the travel direction (-z), belly down.
// Maps the rider's +y (head) to -z and +x (chest) to -y; the board ends up across the
// flight path behind the feet, like a tail fin.
const Q_FLY = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0)),
);
const Q_ID = new THREE.Quaternion();
// Board dive pose: the body lies prone like the wingsuit (Q_FLY) and the board turns
// under the chest: nose toward the head (+y), deck facing the body (-x), base out (+x).
const Q_PRONE_BOARD = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, -1, 0)),
);
// Board centre (bind: 0.065 / 0.205 below and behind the pivot, see BOARD_PIVOT) lands at
// x 0.2 (deck pressed into the chest), y 0.95 (nose by the helmet, tail at the boots).
const PRONE_BOARD = new THREE.Vector3(0.2 - 0.205, 0.95, 0.065);
// Separation on airs: the board drops away under the boots and comes back for the landing.
const SEP_MAX = 0.34; // m
const SQUAT = 0.92; // crouch of the deep squat after a board dive
const TIP = new THREE.Vector3(0.01, -0.33, 0); // glove tip, in the forearm bone's frame

// Tricks (see TRICK in config): the board spins about its own centre, in the board bone's
// frame (bind: 0.065 / 0.205 below and behind the pivot); body flips and spins turn the
// whole rider about the hips.
const BOARD_C = new THREE.Vector3(-0.065, -0.205, 0);
const BODY_C = new THREE.Vector3(0.03, 0.58, 0);
const TRICK_DEFS = Object.fromEntries(TRICK.list.map((t) => [t.name, t]));

/**
 * The pose of trick `name` at progress u (0..1), written into `o`: the rotation finishes
 * at ~85% and the rest settles, so the landing pose is always clean. env is the
 * tuck-and-release envelope shared by every trick.
 */
function trickPose(name, u, o) {
  const env = smoothstep(0, 0.16, u) * (1 - smoothstep(0.72, 1, u));
  const turn = smoothstep(0.06, 0.86, u);
  o.env = env;
  o.board = 0; // board rotation: 0 none, else set boardAxisA (and boardAxisB for two axes)
  o.body = 0; // whole-rider rotation angle about bodyAxis
  o.tuck = 0;
  o.lift = 0; // body up (m)
  o.drop = 0; // board down under the boots (m)
  o.arms = 0; // arms out wide
  o.reach = 0; // arms forward (grabbing the knees)
  switch (name) {
    case 'ollie':
      // Nose pops up, the back foot levels it out: the board pitches and settles.
      o.board = 1;
      o.boardAxisA = X;
      o.boardAngleA = 0.42 * Math.sin(Math.PI * smoothstep(0, 0.8, u)) * (1 - 0.4 * smoothstep(0.3, 0.7, u));
      o.boardAngleB = 0;
      o.tuck = 0.55;
      o.lift = 0.1;
      o.drop = 0.03;
      o.arms = 0.25;
      break;
    case 'kickflip':
    case 'heelflip':
      o.board = 1;
      o.boardAxisA = Z; // the board's long axis
      o.boardAngleA = (name === 'kickflip' ? 1 : -1) * TAU * turn;
      o.boardAngleB = 0;
      o.tuck = 0.6;
      o.lift = 0.13;
      o.drop = 0.22;
      o.arms = 0.45;
      break;
    case 'shoveit':
      o.board = 1;
      o.boardAxisA = Y;
      o.boardAngleA = TAU * turn;
      o.boardAngleB = 0;
      o.tuck = 0.5;
      o.lift = 0.1;
      o.drop = 0.1;
      o.arms = 0.35;
      break;
    case 'treflip':
      // 360 shove-it and kickflip at once.
      o.board = 2;
      o.boardAxisA = Y;
      o.boardAngleA = TAU * turn;
      o.boardAxisB = Z;
      o.boardAngleB = TAU * turn;
      o.tuck = 0.65;
      o.lift = 0.14;
      o.drop = 0.24;
      o.arms = 0.5;
      break;
    case 'spin360':
      o.bodyAxis = Y;
      o.body = -TAU * turn;
      o.tuck = 0.45;
      o.arms = 0.7;
      break;
    case 'frontflip':
      o.bodyAxis = Z;
      o.body = -TAU * turn;
      o.tuck = 0.8;
      o.reach = 0.9;
      break;
    case 'backspin':
      o.bodyAxis = Y;
      o.body = TAU * turn;
      o.tuck = 0.45;
      o.arms = 0.7;
      break;
    case 'spin720':
      o.bodyAxis = Y;
      o.body = -2 * TAU * turn;
      o.tuck = 0.55;
      o.arms = 0.8;
      break;
    case 'indy':
      // Knees up, hands down to the board, held through the middle of the air.
      o.board = 1;
      o.boardAxisA = Z;
      o.boardAngleA = 0.3 * Math.sin(Math.PI * smoothstep(0, 1, u));
      o.boardAngleB = 0;
      o.tuck = 0.95;
      o.lift = 0.12;
      o.drop = 0.04;
      o.reach = 0.9;
      break;
    case 'superman':
      // Board kicked out behind the rider, arms thrown wide.
      o.board = 1;
      o.boardAxisA = X;
      o.boardAngleA = 1.0 * Math.sin(Math.PI * smoothstep(0.04, 0.9, u));
      o.boardAngleB = 0;
      o.tuck = 0.15;
      o.lift = 0.2;
      o.drop = 0.3;
      o.arms = 1.0;
      break;
    case 'backflip':
      // About the board's long axis: rider facing +x, so +z turns the head backward.
      o.bodyAxis = Z;
      o.body = TAU * turn;
      o.tuck = 0.8;
      o.reach = 0.9;
      break;
  }
  return o;
}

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
// Pack thruster nozzles (bind pose, rider space): the mouths of the two vents under the
// pack, firing down the back (-y). NitroJets emits from here.
const JET_Y = 0.745;
const JET_Z = 0.09;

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
const B = { root: 0, shinL: 1, thighL: 2, shinR: 3, thighR: 4, pelvis: 5, spine: 6, head: 7, armL: 8, foreL: 9, armR: 10, foreR: 11, hose: 12, board: 13, highback: 14 };
// The board (deck, base, stripe, highbacks) hangs on its own bone so the wingsuit pose can
// swing it flat under the legs, deck up. Pivot chosen so a +90 deg turn about z puts the
// board just past the boot toes (rotated centre ~ (0.27, 0.2)). The boots stay on root.
const BOARD_PIVOT = [0.065, 0.265, 0];
const BOARD_PIVOT_V = new THREE.Vector3(...BOARD_PIVOT);

function buildGeometry() {
  const matte = [];
  const add = (...a) => matte.push(piece(...a));

  // Board: orange twin tip (same capsule as before so contact and length are unchanged),
  // a white centre stripe and dark highbacks.
  const board = capsule(0.17, 1.2, 6, 10).rotateX(Math.PI / 2);
  add(board.clone(), C.board, B.board, [0, 0.06, 0], [0, 0, 0], [1, 0.16, 1]);
  add(capsule(0.035, 0.95, 3, 8).rotateX(Math.PI / 2), C.suit, B.board, [0, 0.083, 0], [0, 0, 0], [1, 0.25, 1]);
  for (const z of [-STANCE, STANCE]) {
    add(box(0.04, 0.17, 0.19), C.dark, B.highback, [-0.165, 0.19, z], [0, 0, 0.18]);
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
  for (const z of [-JET_Z, JET_Z]) add(cyl(0.045, 0.05), C.dark, B.spine, [PACK.x, JET_Y + 0.03, z]);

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
  const base = [piece(board.clone(), PALETTE.boardBase, B.board, [0, 0.035, 0], [0, 0, 0], [1.03, 0.06, 1.02])];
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

// ---------- wingsuit membrane ----------
/**
 * Sample an edge of keyframes [[t, [x, y, z], bone], ...] at t: the bind-pose position
 * and up to two bone weights. Consecutive keys on different bones blend linearly.
 */
function edgeAt(keys, t) {
  let i = 1;
  while (i < keys.length - 1 && t > keys[i][0]) i++;
  const [t0, p0, b0] = keys[i - 1];
  const [t1, p1, b1] = keys[i];
  const u = clamp((t - t0) / (t1 - t0), 0, 1);
  return { p: p0.map((v, k) => v + (p1[k] - v) * u), w: [[b0, 1 - u], [b1, u]] };
}

/**
 * A membrane stretched between two skinned edges (a nu x nv grid). Each vertex blends
 * the weights of the two edge samples, so the sheet follows the limbs it hangs from:
 * spread the arms and the wing opens. Vertex colour darkens toward edge B's far end
 * (the trailing edge in flight). Bind pose is flat in the rider's y-z plane.
 */
function membrane(edgeA, edgeB, nu, nv, trail) {
  const pos = [];
  const col = [];
  const si = [];
  const sw = [];
  const idx = [];
  const cA = new THREE.Color(PALETTE.wing);
  const cB = new THREE.Color(PALETTE.wingEdge);
  for (let i = 0; i <= nu; i++) {
    const a = edgeAt(edgeA, i / nu);
    const b = edgeAt(edgeB, i / nu);
    for (let j = 0; j <= nv; j++) {
      const v = j / nv;
      for (let k = 0; k < 3; k++) pos.push(a.p[k] + (b.p[k] - a.p[k]) * v);
      _c.copy(cA).lerp(cB, smoothstep(0.55, 1, trail(i / nu, v)));
      col.push(_c.r, _c.g, _c.b);
      // Merge the four (bone, weight) pairs; duplicate bones simply add up.
      const ws = new Map();
      for (const [bn, w] of a.w) ws.set(bn, (ws.get(bn) || 0) + w * (1 - v));
      for (const [bn, w] of b.w) ws.set(bn, (ws.get(bn) || 0) + w * v);
      const list = [...ws].filter(([, w]) => w > 1e-4).slice(0, 4);
      for (let k = 0; k < 4; k++) {
        si.push(list[k] ? list[k][0] : 0);
        sw.push(list[k] ? list[k][1] : 0);
      }
    }
  }
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const q = i * (nv + 1) + j;
      idx.push(q, q + nv + 1, q + 1, q + 1, q + nv + 1, q + nv + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Arm wings (wrist to knee, under each arm) and the tail wing between the legs. */
function buildWingGeometry() {
  const sy = SHOULDER.y;
  const wrist = sy - UPPER_ARM - 0.24;
  const KNEE = ANKLE_Y + SHIN;
  const X = -0.03; // a touch behind the body centreline (the back of the suit)
  const parts = [];
  for (const [s, arm, fore, thigh] of [[-1, B.armL, B.foreL, B.thighL], [1, B.armR, B.foreR, B.thighR]]) {
    const z = SHOULDER.z * s;
    // Leading edge along the arm, trailing edge down the flank to the knee.
    const armEdge = [[0, [X, sy - 0.02, z], arm], [0.5, [X, sy - UPPER_ARM, z], fore], [1, [X, wrist, z], fore]];
    const bodyEdge = [[0, [X, sy - 0.1, 0.17 * s], B.spine], [0.45, [X, HIP_REST, 0.2 * s], B.pelvis], [1, [X, KNEE + 0.02, STANCE * s], thigh]];
    parts.push(membrane(armEdge, bodyEdge, 6, 4, (u, v) => Math.max(u, v * 0.9)));
  }
  // Tail wing: between the legs from the crotch down to just above the ankles.
  const leg = (s, thigh, shin) => [[0, [X, HIP_REST - 0.06, 0.04 * s], B.pelvis], [0.55, [X, KNEE, STANCE * s], thigh], [1, [X, ANKLE_Y + 0.08, STANCE * s], shin]];
  parts.push(membrane(leg(-1, B.thighL, B.shinL), leg(1, B.thighR, B.shinR), 5, 4, (u) => u));
  const geo = mergeGeometries(parts, false);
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
  make(B.board, B.root, ...BOARD_PIVOT);
  make(B.highback, B.board, -0.165, 0.11, 0); // folds flat for the board dive (they'd poke through the body)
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

    // Wingsuit membrane: its own SkinnedMesh on the same skeleton (1 extra draw call +
    // shadow, and only while the wings are out). A child of the body mesh at identity,
    // so both share one world matrix and one bind matrix.
    this.wingGeo = buildWingGeometry();
    const wings = (this.wings = new THREE.SkinnedMesh(this.wingGeo, mats.wing));
    mesh.add(wings);
    wings.bind(mesh.skeleton, mesh.bindMatrix);
    wings.castShadow = true;
    wings.frustumCulled = false;
    wings.visible = false;
    scene.add(this.root);

    this.up = new THREE.Vector3(0, 1, 0);
    this._qA = new THREE.Quaternion();
    this._qY = new THREE.Quaternion();
    this._qR = new THREE.Quaternion();
    this._qB = new THREE.Quaternion();
    this._qP = new THREE.Quaternion();
    this._qF = new THREE.Quaternion();
    this._qW = new THREE.Quaternion();
    this._qS = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._qT = new THREE.Quaternion();
    this._qT2 = new THREE.Quaternion();
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._pose = {};
    // World positions of the wing tips (the gloves), refreshed while the wings are out
    // or the rider lies on the board.
    // WingTrails reads these.
    this.tipL = new THREE.Vector3();
    this.tipR = new THREE.Vector3();
    // Jet nozzles in the spine bone's frame (from its inverse bind matrix), and their
    // world positions / firing direction, refreshed while the nitro burns. NitroJets reads these.
    const inv = mesh.skeleton.boneInverses[B.spine];
    this.jetLocalL = new THREE.Vector3(PACK.x, JET_Y, -JET_Z).applyMatrix4(inv);
    this.jetLocalR = new THREE.Vector3(PACK.x, JET_Y, JET_Z).applyMatrix4(inv);
    this.jetL = new THREE.Vector3();
    this.jetR = new THREE.Vector3();
    this.jetDir = new THREE.Vector3(0, -1, 0);
    this.reset();
  }

  reset() {
    this.up.set(0, 1, 0);
    this.lean = 0;
    this.crouch = 0;
    this.air = 0;
    this.twist = 0;
    this.hoseLag = 0;
    this.wing = 0;
    this.bank = 0;
    this.pitch = 0;
    this.prone = 0;
    this.squat = 0;
    this.squatT = -1; // s since landing out of a board dive (-1: not squatting)
    this.sep = 0;
    this.sepAmp = 0;
    this.sepTilt = 0;
    this.sepRoll = 0;
    this.wasGrounded = true;
    this.trick = null; // { def, t } while a trick plays
    this.t = 0;
  }

  update(dt, ps) {
    this.t += dt;
    // Wings: open quickly as the suit fills, fold quicker still when they close (a
    // landing should look planted in a few frames).
    const wTarget = ps.wing;
    this.wing = damp(this.wing, wTarget, wTarget > this.wing ? 7 : 12, dt);
    if (this.wing < 0.003) this.wing = 0;
    const w = smoothstep(0, 1, this.wing);
    this.wings.visible = w > 0.02;
    // Board dive: lie down quickly, get up a bit quicker still.
    this.prone = damp(this.prone, ps.prone ? 1 : 0, ps.prone ? 6 : 9, dt);
    if (this.prone < 0.003) this.prone = 0;
    const pr = smoothstep(0, 1, this.prone);
    const f = Math.max(w, pr); // lying flat (wingsuit or board dive)
    const grounded = ps.state === 'ride';
    const speedK = smoothstep(28, 46, ps.speed); // wind on the suit

    // Out of the dive the rider gets up into a deep squat, lands in it and only then
    // stands back up (see PHYS.proneRise).
    if (ps.events.proneRise) this.squatT = 0;
    if (this.squatT >= 0) {
      if (grounded) this.squatT += dt;
      this.squat = 1 - smoothstep(0.35, 1.3, this.squatT);
      if (this.squatT > 1.3 || w > 0 || ps.prone) {
        this.squatT = -1;
        this.squat = 0;
      }
    }

    // Separation: on some airs the board drops away under the boots (more likely after
    // an ollie, bigger the higher the air) and is back underfoot before the landing.
    if (this.wasGrounded && !grounded && ps.state === 'air') {
      const chance = ps.events.ollie ? 0.7 : 0.4;
      this.sepAmp = Math.random() < chance ? SEP_MAX * (0.35 + 0.65 * Math.random()) : 0;
      this.sepTilt = Math.random() * 2 - 1;
      this.sepRoll = Math.random() * 2 - 1;
    }
    this.wasGrounded = grounded;

    // Tricks: started by the player (events.trick), timed here. Down early (or into the
    // wings), it wraps up fast rather than snapping.
    if (ps.events.trick && TRICK_DEFS[ps.events.trick]) {
      this.trick = { def: TRICK_DEFS[ps.events.trick], t: 0 };
      this.sepAmp = 0; // the board stays with the trick, not dropping away
    }
    let tk = null;
    if (this.trick) {
      this.trick.t += dt * (grounded || ps.wing > 0 || ps.prone ? 4 : 1);
      const u = this.trick.t / this.trick.def.dur;
      if (u >= 1) this.trick = null;
      else tk = trickPose(this.trick.def.name, u, this._pose);
    }
    let sepT = 0;
    if (ps.state === 'air' && f < 0.01 && this.squatT < 0) {
      sepT = this.sepAmp * clamp(ps.above / 1.8, 0.2, 1) * smoothstep(0.05, 0.3, ps.tImpact) * smoothstep(0, 0.15, ps.airTime);
    }
    this.sep = damp(this.sep, sepT, sepT > this.sep ? 7 : 16, dt);
    if (this.sep < 1e-4) this.sep = 0;

    // In flight the body pivots about the hips, which ride HIP_REST above the physics point.
    this.root.position.copy(ps.position);
    this.root.position.y += HIP_REST * f;
    this.mesh.position.set(0, -HIP_REST * f + 0.5 * this.sep + (tk ? tk.lift * tk.env : 0), 0);
    this.up.lerp(grounded ? ps.normal : Y, 1 - Math.exp(-14 * dt)).normalize();

    const carve = grounded ? -ps.steer * clamp(ps.speedFrac * 1.6, 0, 1) * 0.6 : 0;
    const prevLean = this.lean;
    this.lean = damp(this.lean, carve, 13, dt);
    this.air = damp(this.air, grounded ? 0 : 1, 6, dt);
    this.twist = damp(this.twist, ps.steer * 0.18, 6, dt);

    // Crouch: deeper with speed and carving; tucked in the air; compression on landing
    // scaled by how hard the landing was.
    let c = 0.12 + 0.1 * ps.speedFrac + 0.12 * Math.abs(ps.steer);
    // W tucks low, S stands up a little against the brake.
    if (grounded) c += 0.24 * Math.max(0, ps.fwd) - 0.08 * Math.max(0, -ps.fwd);
    if (ps.state === 'air') c = 0.34;
    c = Math.max(c, SQUAT * this.squat);
    c *= 1 - f; // flying: legs straight
    if (ps.events.landed) this.crouch = Math.max(this.crouch, clamp(0.3 + ps.events.landImpact * 0.04, 0.3, 0.7));
    this.crouch = damp(this.crouch, c, 7, dt);
    const k = tk ? Math.max(this.crouch, tk.tuck * tk.env) : this.crouch; // tricks tuck fast, undamped

    const b = this.bones;
    // Hips drop and sit back a touch; knees solve to keep the boots on the board.
    const hipX = -0.05 * k;
    const hipY = HIP_REST - 0.02 - k * 0.42;
    b[B.pelvis].position.set(hipX, hipY, 0);
    this.solveLeg(b[B.shinL], b[B.thighL], hipX, hipY);
    this.solveLeg(b[B.shinR], b[B.thighR], hipX, hipY);

    // Upper body bends forward with the crouch and twists a little into the turn.
    // Flying, the shoulders square up so the arms spread across the flight path.
    b[B.spine].rotation.set(0, (TWIST + this.twist) * (1 - f), (-0.08 - k * 0.5) * (1 - f));
    // The head counters the bend and looks down the fall line; prone, it tips back to
    // look ahead.
    b[B.head].rotation.set(0, (0.3 - this.twist * 0.5) * (1 - f), lerp(0.06 + k * 0.4 - this.lean * 0.3, 0.85, f));

    // Arms balance: they swing against the lean, spread wide in the air, and the
    // leading (nose-side) arm rides higher than the trailing one.
    const swing = 0.25 + this.lean * 1.3;
    // A tuck pulls the arms in.
    let spread = 0.45 + 0.55 * this.air + 0.2 * Math.abs(this.lean) - 0.3 * Math.max(0, grounded ? ps.fwd : 0);
    const reach = tk ? tk.reach * tk.env : 0; // backflip: hands to the knees
    if (tk) spread += (tk.arms - 0.9 * tk.reach) * tk.env;
    // Flying, both arms go straight out to the sides (a slight sweep back toward the
    // feet) and stretch the membrane taut; a little flutter keeps it alive.
    // Faster, it flutters harder.
    const flap = Math.sin(this.t * (9 + 9 * speedK)) * (0.02 + 0.035 * speedK) * w;
    const out = 1.42;
    // Board dive: elbows out to the sides, hands gripping the rails by the chest, with
    // a little buffeting at speed.
    const buffet = Math.sin(this.t * 23) * 0.03 * speedK * pr;
    b[B.armL].rotation.set(lerp(lerp(spread + 0.25, out + flap, w), 1.45 + buffet, pr), 0, lerp(lerp(swing + reach, -0.12, w), 0.75, pr));
    b[B.armR].rotation.set(lerp(lerp(-spread + 0.1, -out - flap, w), -1.45 - buffet, pr), 0, lerp(lerp(swing - 0.15 + reach, -0.12, w), 0.75, pr));
    const elbow = (0.55 + 0.4 * k) * (1 - w) + 0.06 * w;
    b[B.foreL].rotation.z = lerp(elbow, 1.6, pr);
    b[B.foreR].rotation.z = lerp(elbow + 0.15 * (1 - w), 1.6, pr);

    // Hoses: a slow idle sway plus a lag behind lean changes.
    const leanRate = dt > 0 ? (this.lean - prevLean) / dt : 0;
    this.hoseLag = damp(this.hoseLag, clamp(-leanRate * 0.05, -0.08, 0.08), 5, dt);
    // Board: swung flat under the legs for the wingsuit, under the chest for the dive,
    // dropped (and a little tilted) while separated.
    const bq = b[B.board].quaternion;
    this._qW.setFromAxisAngle(Z, (Math.PI / 2) * w);
    bq.slerpQuaternions(this._qW, Q_PRONE_BOARD, pr);
    if (this.sep > 0) bq.multiply(this._qS.setFromEuler(this._e.set(this.sepTilt * this.sep * 1.6, 0, this.sepRoll * this.sep * 0.9)));
    b[B.board].position.lerpVectors(BOARD_PIVOT_V, PRONE_BOARD, pr);
    b[B.board].position.y -= this.sep;
    if (tk && tk.board) {
      // Spin the board about its own centre: rotate, then shift the bone so the centre stays put.
      const qt = this._qT.setFromAxisAngle(tk.boardAxisA, tk.boardAngleA);
      if (tk.board === 2) qt.multiply(this._qT2.setFromAxisAngle(tk.boardAxisB, tk.boardAngleB));
      const off = this._v.copy(BOARD_C).applyQuaternion(qt).sub(BOARD_C).negate().applyQuaternion(bq);
      bq.multiply(qt);
      b[B.board].position.add(off);
      b[B.board].position.y -= tk.drop * tk.env;
    }
    b[B.highback].scale.set(1, Math.max(1e-3, 1 - pr), 1);
    b[B.hose].rotation.set(Math.sin(this.t * 2.3) * 0.025 + this.hoseLag + Math.sin(this.t * 17) * 0.05 * speedK, 0, this.air * 0.05);

    this._qA.setFromUnitVectors(Y, this.up);
    this._qY.setFromAxisAngle(Y, -ps.heading);
    this._qR.setFromAxisAngle(Z, this.lean);
    this.root.quaternion.copy(this._qA).multiply(this._qY);
    if (f > 0) {
      // Bank into the turn (roll about the flight path, -z) and pitch with the glide path
      // (at 70%: a slow, mushing descent is flown flatter than its path) plus W / S, up to
      // a near-vertical dive or a steep pull-up.
      const v = ps.velocity;
      const hs = Math.hypot(v.x, v.z);
      const gamma = Math.atan2(v.y, Math.max(hs, 1)); // climb angle
      this.bank = damp(this.bank, -ps.steer * PHYS.wingBank * (w > pr ? 1 : 0.6), 5, dt);
      const pitchIn = ps.fwd > 0 ? -ps.fwd * PHYS.wingPitch : -ps.fwd * 0.5; // dive nose-down, flare nose-up
      // The dive follows its (steeper) path more closely: it is a streamlined body.
      const follow = lerp(0.7, 0.85, pr);
      this.pitch = damp(this.pitch, clamp(clamp(gamma * follow, -1.3, 0.9) + 0.06 + pitchIn, -1.55, 1.3), 6, dt);
      this._qB.setFromAxisAngle(Z, this.bank * f);
      this._qP.setFromAxisAngle(X, this.pitch * f);
      this._qF.slerpQuaternions(Q_ID, Q_FLY, f);
      this.root.quaternion.multiply(this._qB).multiply(this._qP).multiply(this._qF);
    }
    this.root.quaternion.multiply(this._qR);
    if (tk && tk.body) {
      // Flip / spin the whole rider about the hips (BODY_C, lifted with the body).
      const qt = this._qT.setFromAxisAngle(tk.bodyAxis, tk.body);
      const c = this._v.copy(BODY_C);
      c.y += this.mesh.position.y;
      const off = this._v2.copy(c).applyQuaternion(qt);
      off.subVectors(c, off).applyQuaternion(this.root.quaternion);
      this.root.position.add(off);
      this.root.quaternion.multiply(qt);
    }

    const jets = ps.nitroBurn > 0;
    if (w > 0 || pr > 0 || jets) this.root.updateMatrixWorld(true);
    if (w > 0 || pr > 0) {
      b[B.foreL].localToWorld(this.tipL.copy(TIP));
      b[B.foreR].localToWorld(this.tipR.copy(TIP));
    }
    if (jets) {
      const sp = b[B.spine];
      sp.localToWorld(this.jetL.copy(this.jetLocalL));
      sp.localToWorld(this.jetR.copy(this.jetLocalR));
      this.jetDir.set(0, -1, 0).transformDirection(sp.matrixWorld);
    }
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
    this.wingGeo.dispose();
  }
}
