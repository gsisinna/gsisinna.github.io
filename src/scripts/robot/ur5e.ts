// Kinematics of a UR5e with a Robotiq 2F-85 gripper, in the MuJoCo convention (Z up, metres,
// base at the origin). The frame constants mirror the body tree in public/models/ur5e-2f85.glb
// (generated from MuJoCo Menagerie by scripts/robot-model.mjs); tests/ur5e.test.ts checks that
// they agree.
//
// - forward(): link frames and tool centre point for six joint angles.
// - inverse(): closed-form IK for the case the hero needs, the tool pointing straight down
//   (elbow up, wrist 2 outboard, the branch of the UR "home" pose).
// - gripperLinkage(): the 2F-85 four-bar linkage for a driver angle, and the finger gap.
//
// No imports on purpose: this file runs as-is under `node --test --experimental-strip-types`.

export type Vec3 = [number, number, number];
/** Row-major 3x3 rotation. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];
export type Joints = [number, number, number, number, number, number];

export interface Frame {
  p: Vec3;
  R: Mat3;
}

// ---- Small linear algebra -------------------------------------------------------------------

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

const matMul = (a: Mat3, b: Mat3): Mat3 => {
  const out = new Array(9) as Mat3;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  }
  return out;
};

export const apply = (m: Mat3, v: Vec3): Vec3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2]
];

/** Rotation of `angle` about a unit axis (Rodrigues). */
export function axisAngle(axis: Vec3, angle: number): Mat3 {
  const [x, y, z] = axis;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c
  ];
}

/** MuJoCo quaternion (w x y z) to a rotation matrix. */
export function quatToMat([w, x, y, z]: [number, number, number, number]): Mat3 {
  const n = Math.hypot(w, x, y, z) || 1;
  [w, x, y, z] = [w / n, x / n, y / n, z / n];
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)
  ];
}

const compose = (parent: Frame, p: Vec3, R: Mat3): Frame => ({
  p: add(parent.p, apply(parent.R, p)),
  R: matMul(parent.R, R)
});

// ---- Arm geometry (MJCF ur5e.xml) -----------------------------------------------------------

export interface LinkSpec {
  name: string;
  pos: Vec3;
  quat: [number, number, number, number];
  axis: Vec3;
}

export const BASE_QUAT: [number, number, number, number] = [0, 0, 0, -1];

/** The six revolute links, in chain order; joint i drives link i. */
export const LINKS: LinkSpec[] = [
  { name: "shoulder_link", pos: [0, 0, 0.163], quat: [1, 0, 0, 0], axis: [0, 0, 1] },
  { name: "upper_arm_link", pos: [0, 0.138, 0], quat: [1, 0, 1, 0], axis: [0, 1, 0] },
  { name: "forearm_link", pos: [0, -0.131, 0.425], quat: [1, 0, 0, 0], axis: [0, 1, 0] },
  { name: "wrist_1_link", pos: [0, 0, 0.392], quat: [1, 0, 1, 0], axis: [0, 1, 0] },
  { name: "wrist_2_link", pos: [0, 0.127, 0], quat: [1, 0, 0, 0], axis: [0, 0, 1] },
  { name: "wrist_3_link", pos: [0, 0, 0.1], quat: [1, 0, 0, 0], axis: [0, 1, 0] }
];

/** Flange frame (`attachment_site`) in wrist_3_link: Z is the tool axis. */
export const FLANGE = { pos: [0, 0.1, 0] as Vec3, quat: [-1, 1, 0, 0] as [number, number, number, number] };

const SHOULDER_HEIGHT = LINKS[0].pos[2];
const UPPER_ARM = LINKS[2].pos[2];
const FOREARM = LINKS[3].pos[2];
/** Sideways offset of the wrist from the arm plane through the base axis. */
const LATERAL = LINKS[1].pos[1] + LINKS[2].pos[1] + LINKS[4].pos[1];
/** Wrist 2 to wrist 3, horizontal when the tool points down. */
const WRIST_2 = LINKS[5].pos[2];
/** Wrist 3 to flange, along the (vertical) tool axis. */
const WRIST_3 = FLANGE.pos[1];

/** Home pose of the MuJoCo model: arm up, tool down. */
export const HOME: Joints = [-Math.PI / 2, -Math.PI / 2, Math.PI / 2, -Math.PI / 2, -Math.PI / 2, 0];

export interface Pose {
  links: Frame[]; // base, then the six joint links
  flange: Frame;
  tcp: Vec3;
  /** Tool axis (flange Z) and finger opening direction (flange X), world frame. */
  tool: Vec3;
  fingers: Vec3;
}

/** Forward kinematics. `tcpOffset` is the TCP distance from the flange along the tool axis. */
export function forward(q: Joints, tcpOffset: number): Pose {
  let frame: Frame = { p: [0, 0, 0], R: quatToMat(BASE_QUAT) };
  const links = [frame];
  LINKS.forEach((link, i) => {
    frame = compose(frame, link.pos, matMul(quatToMat(link.quat), axisAngle(link.axis, q[i])));
    links.push(frame);
  });
  const flange = compose(frame, FLANGE.pos, quatToMat(FLANGE.quat));
  const tool = apply(flange.R, [0, 0, 1]);
  return {
    links,
    flange,
    tcp: add(flange.p, scale(tool, tcpOffset)),
    tool,
    fingers: apply(flange.R, [1, 0, 0])
  };
}

/** Horizontal reach limits of the wrist-3 centre for inverse() (metres from the base axis). */
export const REACH = { min: LATERAL + 0.02, max: Math.hypot(UPPER_ARM + FOREARM + WRIST_2 - 0.02, LATERAL) };

/** Planar wrist-1 target (from the shoulder-lift axis) for a downward tool at `tcp`. */
function wristPlane(tcp: Vec3, tcpOffset: number) {
  const wrist3: Vec3 = [tcp[0], tcp[1], tcp[2] + tcpOffset + WRIST_3];
  const r = Math.hypot(wrist3[0], wrist3[1]);
  const radial = Math.sqrt(Math.max(0, r * r - LATERAL * LATERAL));
  return { wrist3, r, x: radial - WRIST_2, z: wrist3[2] - SHOULDER_HEIGHT };
}

/** True when inverse() reaches `tcp` exactly (with a small margin from full stretch). */
export function canReach(tcp: Vec3, tcpOffset: number, margin = 0.01): boolean {
  const { r, x, z } = wristPlane(tcp, tcpOffset);
  return r >= REACH.min && r <= REACH.max && Math.hypot(x, z) <= UPPER_ARM + FOREARM - margin;
}

/** Highest TCP that inverse() reaches at horizontal distance `radius` from the base axis. */
export function maxTcpHeight(radius: number, tcpOffset: number, margin = 0.01): number {
  const r = clamp(radius, REACH.min, REACH.max);
  const x = Math.sqrt(r * r - LATERAL * LATERAL) - WRIST_2;
  const reach = UPPER_ARM + FOREARM - margin;
  if (Math.abs(x) >= reach) return -Infinity;
  return SHOULDER_HEIGHT + Math.sqrt(reach * reach - x * x) - WRIST_3 - tcpOffset;
}

/**
 * Inverse kinematics with the tool pointing straight down: TCP at `tcp`, fingers opening
 * along the horizontal direction at angle `psi` (radians from +X). Targets out of reach are
 * pulled back to the nearest reachable pose rather than failing.
 *
 * With the tool vertical, wrist 2 is horizontal and wrist 1 sits at the height of wrist 3, so
 * the problem splits: q1 from the sideways offset, q2/q3 from a planar two-link arm, q4 keeps
 * wrist 2 horizontal, q5 = -90 deg, q6 turns the fingers.
 */
export function inverse(tcp: Vec3, psi: number, tcpOffset: number): Joints {
  const plane = wristPlane(tcp, tcpOffset);
  // Base frame is turned 180 deg about Z.
  const phi = Math.atan2(-plane.wrist3[1], -plane.wrist3[0]);
  const r = clamp(plane.r, REACH.min, REACH.max);
  const q1 = phi - Math.asin(LATERAL / r);

  // Planar arm, measured from the shoulder-lift axis: wrist 1 is WRIST_2 closer to the base.
  const x = Math.sqrt(r * r - LATERAL * LATERAL) - WRIST_2;
  const z = plane.z;
  const maxReach = UPPER_ARM + FOREARM - 1e-6;
  const d = Math.hypot(x, z);
  const k = d > maxReach ? maxReach / d : 1;
  const cosElbow = clamp((x * x * k * k + z * z * k * k - UPPER_ARM ** 2 - FOREARM ** 2) / (2 * UPPER_ARM * FOREARM), -1, 1);
  const q3 = Math.acos(cosElbow); // elbow up
  const q2 = -(Math.atan2(z, x) - Math.atan2(FOREARM * Math.sin(-q3), UPPER_ARM + FOREARM * Math.cos(q3)));
  const q4 = -Math.PI / 2 - q2 - q3;
  const q5 = -Math.PI / 2;

  // Wrist 3 turns about the downward tool axis, so the finger angle decreases as q6 grows.
  const fingers0 = forward([q1, q2, q3, q4, q5, 0], tcpOffset).fingers;
  const q6 = wrapAngle(Math.atan2(fingers0[1], fingers0[0]) - psi);
  return [wrapAngle(q1), q2, q3, wrapAngle(q4), q5, q6];
}

// ---- Robotiq 2F-85 (MJCF 2f85.xml), in the gripper base's Y-Z plane, right finger -----------

type P2 = [number, number];
const rot2 = (a: number, [y, z]: P2): P2 => [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
const add2 = (a: P2, b: P2): P2 => [a[0] + b[0], a[1] + b[1]];
const sub2 = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];

const DRIVER_PIVOT: P2 = [0.0306011, 0.054904];
const DRIVER_TO_COUPLER: P2 = [0.0315, -0.0041];
const SPRING_PIVOT: P2 = [0.0132, 0.0609];
const SPRING_TO_FOLLOWER: P2 = [0.055, 0.0375];
/** Follower joint pivot, in the follower frame. */
const FOLLOWER_PIVOT_OFFSET: P2 = [-0.018, 0.0065];
const PAD_OFFSET: P2 = [-0.0189, 0.01352];
/** Inner face of the pad box and its height range, in the pad frame. */
const PAD_FACE_Y = -0.0026 - 0.004;
const PAD_HEIGHT = 0.0375;
/** Gripper base origin above the flange (base_mount 0.007 + base 0.0038). */
export const GRIPPER_BASE_Z = 0.007 + 0.0038;
export const DRIVER_RANGE: [number, number] = [0, 0.8];

const followerOrigin = (spring: number): P2 =>
  // The follower turns by -spring about its own joint, so the pad stays parallel: its origin
  // is the joint pivot plus the (unrotated) pivot-to-origin vector.
  add2(add2(SPRING_PIVOT, rot2(spring, add2(SPRING_TO_FOLLOWER, FOLLOWER_PIVOT_OFFSET))), [-FOLLOWER_PIVOT_OFFSET[0], -FOLLOWER_PIVOT_OFFSET[1]]);

const couplerOrigin = (driver: number): P2 => add2(DRIVER_PIVOT, rot2(driver, DRIVER_TO_COUPLER));
/** Where the follower origin sits in the coupler frame (true at rest, kept by the linkage). */
const COUPLER_ANCHOR: P2 = sub2(followerOrigin(0), couplerOrigin(0));
const COUPLER_LENGTH = Math.hypot(...COUPLER_ANCHOR);

export interface GripperLinkage {
  driver: number;
  coupler: number;
  spring: number;
  follower: number;
  /** Distance between the two pad faces. */
  gap: number;
  /** Height of the pad centres above the flange. */
  padCentreZ: number;
}

/**
 * Closed four-bar for a given driver angle. The real gripper is underactuated; in free motion
 * a spring keeps the fingertips parallel, which is what this models (follower = -spring).
 */
export function gripperLinkage(driver: number): GripperLinkage {
  driver = clamp(driver, DRIVER_RANGE[0], DRIVER_RANGE[1]);
  const c = couplerOrigin(driver);
  // Find the spring angle that puts the follower origin one coupler length from the coupler
  // joint, by bisection on the residual (monotonic over the driver range).
  const residual = (s: number) => Math.hypot(...sub2(followerOrigin(s), c)) - COUPLER_LENGTH;
  let lo = -0.4;
  let hi = 1.2;
  const sign = Math.sign(residual(lo));
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (Math.sign(residual(mid)) === sign) lo = mid;
    else hi = mid;
  }
  const spring = (lo + hi) / 2;
  const f = followerOrigin(spring);
  const toFollower = sub2(f, c);
  const coupler = Math.atan2(toFollower[1], toFollower[0]) - Math.atan2(COUPLER_ANCHOR[1], COUPLER_ANCHOR[0]) - driver;
  const pad = add2(f, PAD_OFFSET);
  return {
    driver,
    coupler: wrapAngle(coupler),
    spring,
    follower: -spring,
    gap: 2 * (pad[0] + PAD_FACE_Y),
    padCentreZ: GRIPPER_BASE_Z + pad[1] + PAD_HEIGHT / 2
  };
}

/** Driver angle that closes the pads to `gap` (clamped to the gripper's range). */
export function driverForGap(gap: number): number {
  let lo = DRIVER_RANGE[0];
  let hi = DRIVER_RANGE[1];
  if (gap >= gripperLinkage(lo).gap) return lo;
  if (gap <= gripperLinkage(hi).gap) return hi;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (gripperLinkage(mid).gap > gap) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * The right finger's linkage points in the gripper base frame (Y-Z plane, X = 0), for
 * drawing: the two ground pivots, the coupler joint and the follower anchor that closes the
 * loop, plus the centre of the pad face. The left finger mirrors Y.
 */
export function gripperPoints(driver: number) {
  const { spring } = gripperLinkage(driver);
  const anchor = followerOrigin(spring);
  const pad = add2(anchor, PAD_OFFSET);
  const toPoint = ([y, z]: P2): Vec3 => [0, y, z];
  return {
    driverPivot: toPoint(DRIVER_PIVOT),
    couplerJoint: toPoint(couplerOrigin(clamp(driver, DRIVER_RANGE[0], DRIVER_RANGE[1]))),
    anchor: toPoint(anchor),
    springPivot: toPoint(SPRING_PIVOT),
    padFace: toPoint([pad[0] + PAD_FACE_Y, pad[1] + PAD_HEIGHT / 2])
  };
}
