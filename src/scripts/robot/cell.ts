// The hero's work cell, independent of rendering: boxes with simple physics, a pick-and-place
// planner and a servo loop driving the UR5e kinematics. scene3d.ts draws it and feeds it
// pointer input; tests/cell.test.ts runs it headless.
//
// Same behaviour as the 2D hero (robot-arm.ts), at real scale: Z up, metres, seconds.

import {
  add,
  canReach,
  clamp,
  driverForGap,
  forward,
  gripperLinkage,
  inverse,
  length,
  maxTcpHeight,
  scale,
  sub,
  wrapAngle,
  type Joints,
  type Vec3
} from "./ur5e";

/** Box edge (the 2F-85 opens to 85 mm). */
export const S = 0.055;
export const H = S / 2;
export const MAX_BOXES = 7;
export const FLOOR_RADIUS = 0.95;
/** Horizontal TCP distances the planner works within. */
export const MIN_RADIUS = 0.25;
export const MAX_RADIUS = 0.78;

/** Driver angles: open with some clearance around a box, and closed on one. */
export const DRIVER_OPEN = driverForGap(S + 0.024);
export const DRIVER_CLOSED = driverForGap(S - 0.0005);
/** TCP: the pad centres when closed on a box, measured from the flange. */
export const TCP_OFFSET = gripperLinkage(DRIVER_CLOSED).padCentreZ;

/** The two spots the idle demo moves the tower between. */
export const SPOTS: [Vec3, Vec3] = [
  [0.5, 0.12, 0],
  [0.34, -0.4, 0]
];

const GRAVITY = 9.81;
const TRAVEL_SPEED = 0.55;
const APPROACH_SPEED = 0.25;
const FOLLOW_SPEED = 0.9;
const CLEARANCE = 0.09;
/** Horizontal radius around the TCP that the open fingers and the carried box sweep. */
const GRIPPER_FOOTPRINT = 0.09;

export interface Box {
  p: Vec3; // centre
  yaw: number;
  v: Vec3;
  held: boolean;
}

/** Collision capsule in world coordinates (from the model's collision geoms). */
export interface Capsule {
  a: Vec3;
  b: Vec3;
  radius: number;
}

type Step =
  | { kind: "move"; to: Vec3; psi?: number; speed?: number }
  | { kind: "grip"; close: boolean; box?: Box }
  | { kind: "wait"; time: number };

export interface Hover {
  point: Vec3; // on the surface under the pointer (floor or box top)
  reachable: boolean;
}

/** What the pointer ray hit, as found by the renderer. */
export interface Hit {
  point: Vec3;
  box?: Box;
}

const hdist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const smoothing = (dt: number, rate: number) => (dt === 0 ? 1 : 1 - Math.exp(-dt * rate));

export class Cell {
  readonly boxes: Box[];
  readonly spots: [Vec3, Vec3];
  joints: Joints;
  driver = DRIVER_OPEN;
  held: Box | null = null;
  mode: "auto" | "manual" = "auto";
  hover: Hover | null = null;
  /** Arm collision capsules for this frame; they shove boxes they touch. */
  obstacles: Capsule[] = [];

  private goal: Vec3;
  private psi = 0.4; // finger direction (radians from +X), smoothed through q6
  private target: Vec3;
  private holdOffset = 0;
  private queue: Step[] = [];
  private stepTime = 0;
  private lastInteraction = -Infinity;
  private gripGoal = DRIVER_OPEN;

  constructor(spots: [Vec3, Vec3] = SPOTS, readonly autoplay = true) {
    this.spots = spots;
    this.goal = spots[1];
    const [a] = spots;
    this.boxes = [0, 1, 2].map((i) => ({ p: [a[0], a[1], H + i * S] as Vec3, yaw: 0.4 + (i - 1) * 0.05, v: [0, 0, 0] as Vec3, held: false }));
    this.target = [a[0], a[1], 0.35];
    this.joints = inverse(this.target, this.psi, TCP_OFFSET);
  }

  get busy() {
    return this.queue.length > 0;
  }

  get tcp(): Vec3 {
    return forward(this.joints, TCP_OFFSET).tcp;
  }

  freeBoxes() {
    return this.boxes.filter((b) => !b.held);
  }

  /** Highest surface (floor or box top) within `radius` of (x, y). */
  surfaceAt(p: Vec3, radius: number, exclude?: Box) {
    return this.freeBoxes().reduce((top, b) => (b !== exclude && hdist(b.p, p) < radius ? Math.max(top, b.p[2] + H) : top), 0);
  }

  isTop(b: Box) {
    return !this.freeBoxes().some((o) => o !== b && hdist(o.p, b.p) < S * 0.6 && o.p[2] > b.p[2] + S * 0.25);
  }

  topBoxNear(p: Vec3, radius: number) {
    return this.freeBoxes()
      .filter((b) => hdist(b.p, p) < radius && this.isTop(b))
      .sort((a, b) => b.p[2] - a.p[2])[0];
  }

  tallestStack() {
    return Math.round(Math.max(0, ...this.freeBoxes().map((b) => b.p[2] + H)) / S);
  }

  /** Clamp a floor point into the planner's ring and say whether the arm reaches above it. */
  clampReach(p: Vec3): Hover {
    const r = Math.hypot(p[0], p[1]);
    const clamped = clamp(r, MIN_RADIUS, MAX_RADIUS);
    const k = r > 1e-6 ? clamped / r : 0;
    const point: Vec3 = [p[0] * k, p[1] * k, p[2]];
    const reachable = Math.abs(clamped - r) < 1e-6 && canReach([point[0], point[1], point[2] + S + 0.02], TCP_OFFSET);
    return { point, reachable };
  }

  // ---- Planning -----------------------------------------------------------------------------

  /** Travel height: clear of every stack, but never above what the arm reaches at either end. */
  private safeHeight(from: Vec3, to: Vec3) {
    const tallest = Math.max(0, ...this.freeBoxes().map((b) => b.p[2] + H));
    const wanted = tallest + S + CLEARANCE;
    const limit = Math.min(maxTcpHeight(Math.hypot(from[0], from[1]), TCP_OFFSET), maxTcpHeight(Math.hypot(to[0], to[1]), TCP_OFFSET));
    return Math.min(wanted, limit - 0.01);
  }

  /** Rise to a safe height, travel above the goal, then descend. */
  private moveVia(to: Vec3, psiGoal?: number, from: Vec3 = this.tcp): Step[] {
    const safe = this.safeHeight(from, to);
    const steps: Step[] = [];
    if (from[2] < safe - 0.02) steps.push({ kind: "move", to: [from[0], from[1], safe] });
    steps.push({ kind: "move", to: [to[0], to[1], safe], psi: psiGoal });
    steps.push({ kind: "move", to, psi: psiGoal, speed: APPROACH_SPEED });
    return steps;
  }

  /** Boxes look the same every 90 degrees: turn the fingers the least. */
  private alignPsi(yaw: number) {
    let best = yaw;
    for (let k = -4; k <= 4; k++) {
      const candidate = yaw + (k * Math.PI) / 2;
      if (Math.abs(wrapAngle(candidate - this.psi)) < Math.abs(wrapAngle(best - this.psi))) best = candidate;
    }
    return this.psi + wrapAngle(best - this.psi);
  }

  planPick(b: Box): Step[] {
    const psiGoal = this.alignPsi(b.yaw);
    const lift: Vec3 = [b.p[0], b.p[1], b.p[2] + S + CLEARANCE];
    return [...this.moveVia([b.p[0], b.p[1], b.p[2]], psiGoal), { kind: "grip", close: true, box: b }, { kind: "move", to: lift, speed: APPROACH_SPEED }];
  }

  planPlace(at: Vec3, boxYaw?: number, from?: Vec3): Step[] {
    const surface = this.surfaceAt(at, S * 0.95, this.held ?? undefined);
    const psiGoal = boxYaw === undefined ? undefined : this.alignPsi(boxYaw - this.holdOffset);
    const drop: Vec3 = [at[0], at[1], surface + H + 0.002];
    return [
      ...this.moveVia(drop, psiGoal, from),
      { kind: "grip", close: false },
      { kind: "move", to: [at[0], at[1], drop[2] + CLEARANCE], speed: APPROACH_SPEED }
    ];
  }

  /** Idle demo: move every box onto the goal tower, then switch towers. */
  planDemo(): Step[] {
    const goalTop = this.topBoxNear(this.goal, S * 0.5);
    const goalYaw = goalTop ? goalTop.yaw : 0.4;
    if (this.held) return this.planPlace(this.goal, goalYaw);
    const candidates = this.freeBoxes()
      .filter((b) => this.isTop(b) && hdist(b.p, this.goal) > S * 0.4 && Math.abs(b.v[2]) < 0.01)
      .filter((b) => {
        const r = Math.hypot(b.p[0], b.p[1]);
        return r > MIN_RADIUS && r < MAX_RADIUS && canReach([b.p[0], b.p[1], b.p[2] + CLEARANCE], TCP_OFFSET);
      })
      .sort((a, b) => b.p[2] - a.p[2]);
    if (candidates.length === 0) {
      this.goal = this.goal === this.spots[0] ? this.spots[1] : this.spots[0];
      return [{ kind: "wait", time: 0.8 }];
    }
    const pick = this.planPick(candidates[0]);
    const lift = pick[pick.length - 1];
    return [...pick, ...this.planPlace(this.goal, goalYaw, lift.kind === "move" ? lift.to : undefined)];
  }

  // ---- Input --------------------------------------------------------------------------------

  /** Pointer moved over the scene (or left it, with null). */
  pointAt(hit: Hit | null, now: number) {
    if (!hit) {
      this.hover = null;
      this.lastInteraction = now;
      return;
    }
    this.takeControl(now);
    const clamped = this.clampReach(hit.point);
    const radius = this.held ? S * 0.95 : S * 0.6;
    const surface = this.surfaceAt(clamped.point, radius, this.held ?? undefined);
    this.hover = { point: [clamped.point[0], clamped.point[1], surface], reachable: clamped.reachable };
  }

  /** Click or tap: pick the box under the pointer, place the carried one, or add a box. */
  click(hit: Hit, now: number, touch: boolean) {
    this.takeControl(now);
    if (this.busy) return;
    const { point, reachable } = this.clampReach(hit.point);
    if (!reachable && !touch) return;
    if (this.held) {
      this.queue = this.planPlace(point);
    } else {
      const box = (hit.box && this.isTop(hit.box) ? hit.box : undefined) ?? this.topBoxNear(point, S * 0.6);
      if (box) this.queue = this.planPick(box);
      else if (this.boxes.length < MAX_BOXES) {
        this.boxes.push({ p: [point[0], point[1], 0.45], yaw: Math.random() * Math.PI, v: [0, 0, 0], held: false });
      }
    }
    this.stepTime = 0;
    if (touch) this.hover = null;
  }

  private takeControl(now: number) {
    this.lastInteraction = now;
    if (this.mode === "auto") {
      // Drop the demo plan half-way, but keep any box in the gripper.
      this.queue = [];
      this.mode = "manual";
    }
  }

  // ---- Simulation ---------------------------------------------------------------------------

  /** Advance by `dt` seconds (0 = jump straight to the end of the current step). */
  update(now: number, dt: number) {
    if (this.queue.length > 0) {
      this.runStep(dt);
    } else if (this.hover && this.mode === "manual") {
      // Hover above anything under the gripper's footprint, not just under the marker.
      const below = Math.max(this.hover.point[2], this.surfaceAt(this.hover.point, GRIPPER_FOOTPRINT, this.held ?? undefined));
      const aim: Vec3 = [this.hover.point[0], this.hover.point[1], below + (this.held ? H + 0.07 : 0.08)];
      const box = this.held ? undefined : this.topBoxNear(this.hover.point, S * 0.6);
      if (box) this.psi += (this.alignPsi(box.yaw) - this.psi) * smoothing(dt, 5);
      this.track(aim, FOLLOW_SPEED, dt);
    } else if (this.autoplay && now - this.lastInteraction > 2500) {
      this.mode = "auto";
      this.queue = this.planDemo();
      this.stepTime = 0;
    }

    // Servo-like joint tracking toward the IK solution.
    const goal = inverse(this.target, this.psi, TCP_OFFSET);
    const k = smoothing(dt, 10);
    this.joints = this.joints.map((q, i) => q + wrapAngle(goal[i] - q) * k) as Joints;
    this.driver += (this.gripGoal - this.driver) * smoothing(dt, 12);

    if (this.held) {
      this.held.p = this.tcp;
      this.held.yaw = this.psi + this.holdOffset;
    }
    this.stepPhysics(dt);
  }

  /** Move the IK target toward `to` at `speed` m/s. */
  private track(to: Vec3, speed: number, dt: number) {
    const delta = sub(to, this.target);
    const distance = length(delta);
    const maxStep = speed * dt;
    this.target = dt === 0 || distance <= maxStep ? to : add(this.target, scale(delta, maxStep / distance));
  }

  private runStep(dt: number) {
    const step = this.queue[0];
    this.stepTime += dt;
    let done = false;
    if (step.kind === "move") {
      if (step.psi !== undefined) this.psi += (step.psi - this.psi) * smoothing(dt, 6);
      this.track(step.to, step.speed ?? TRAVEL_SPEED, dt);
      const psiDone = step.psi === undefined || Math.abs(step.psi - this.psi) < 0.03;
      done = (length(sub(this.tcp, step.to)) < 0.006 && psiDone) || this.stepTime > 4 || dt === 0;
    } else if (step.kind === "grip") {
      this.gripGoal = step.close ? DRIVER_CLOSED : DRIVER_OPEN;
      if (!step.close && this.held) {
        this.held.held = false;
        this.held.v = [0, 0, 0];
        this.held = null;
      }
      const settled = Math.abs(this.driver - this.gripGoal) < 0.01;
      done = settled || this.stepTime > 0.8 || dt === 0;
      if (done && dt === 0) this.driver = this.gripGoal;
      // The box is held once the pads touch it.
      if (done && step.close && step.box && !this.held) {
        this.held = step.box;
        this.held.held = true;
        this.held.v = [0, 0, 0];
        this.holdOffset = this.held.yaw - this.psi;
      }
    } else {
      done = this.stepTime > step.time || dt === 0;
    }
    if (done) {
      this.queue.shift();
      this.stepTime = 0;
    }
  }

  stepPhysics(dt: number) {
    const free = this.freeBoxes().sort((a, b) => a.p[2] - b.p[2]);
    for (const b of free) {
      // Supported only when the centre is over the top face of a box below (or the floor).
      let support = 0;
      for (const o of free) {
        if (o !== b && hdist(o.p, b.p) < S * 0.55 && o.p[2] < b.p[2] - S * 0.5) support = Math.max(support, o.p[2] + H);
      }
      if (b.p[2] - H > support + 1e-5 || b.v[2] > 0) {
        b.v[2] -= GRAVITY * dt;
        b.p[2] += b.v[2] * dt;
        if (b.p[2] - H <= support) {
          b.p[2] = support + H;
          b.v[2] = b.v[2] < -0.6 ? -b.v[2] * 0.15 : 0;
        }
      }
      const resting = b.p[2] - H <= support + 1e-4;
      b.p[0] += b.v[0] * dt;
      b.p[1] += b.v[1] * dt;
      const friction = Math.exp(-dt * (resting ? 8 : 0.4));
      b.v[0] *= friction;
      b.v[1] *= friction;
    }

    // Side contacts: push overlapping boxes apart (a carried box shoves free ones).
    for (let i = 0; i < this.boxes.length; i++) {
      for (let j = i + 1; j < this.boxes.length; j++) {
        const a = this.boxes[i];
        const b = this.boxes[j];
        if (Math.abs(a.p[2] - b.p[2]) > S * 0.95) continue;
        const d = hdist(a.p, b.p);
        const minDist = S * 0.98;
        if (d >= minDist) continue;
        const dir: Vec3 = d > 1e-6 ? [(b.p[0] - a.p[0]) / d, (b.p[1] - a.p[1]) / d, 0] : [1, 0, 0];
        const push = minDist - d;
        if (a.held && !b.held) b.p = add(b.p, scale(dir, push));
        else if (b.held && !a.held) a.p = add(a.p, scale(dir, -push));
        else if (!a.held && !b.held) {
          a.p = add(a.p, scale(dir, -push / 2));
          b.p = add(b.p, scale(dir, push / 2));
          a.v = add(a.v, scale(dir, -push * 4));
          b.v = add(b.v, scale(dir, push * 4));
        }
      }
    }

    // The arm's collision capsules shove free boxes sideways.
    for (const b of this.freeBoxes()) {
      for (const c of this.obstacles) pushOut(b, c);
    }

    // Keep everything on the floor disc.
    for (const b of this.boxes) {
      const r = Math.hypot(b.p[0], b.p[1]);
      if (r > FLOOR_RADIUS - H) {
        b.p[0] *= (FLOOR_RADIUS - H) / r;
        b.p[1] *= (FLOOR_RADIUS - H) / r;
      }
    }
  }

  /** Reduced motion: run queued work instantly and let the boxes settle. */
  settle(now: number) {
    for (let guard = 0; this.queue.length > 0 && guard < 50; guard++) this.update(now, 0);
    this.update(now, 0);
    for (let i = 0; i < 240; i++) this.stepPhysics(1 / 60);
  }
}

/** Closest point to `p` on segment a-b. */
export function closestOnSegment(p: Vec3, a: Vec3, b: Vec3): Vec3 {
  const ab = sub(b, a);
  const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  const t = l2 > 0 ? clamp(((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l2, 0, 1) : 0;
  return add(a, scale(ab, t));
}

/**
 * Push a box horizontally out of a capsule. The box is treated as its bounding cylinder
 * (radius H, height S), which is plenty for shoves. Returns true when they touched.
 */
export function pushOut(box: Box, capsule: Capsule): boolean {
  let touched = false;
  // Sample the box's vertical axis: bottom, middle and top.
  for (const dz of [-H, 0, H]) {
    const centre: Vec3 = [box.p[0], box.p[1], box.p[2] + dz];
    const q = closestOnSegment(centre, capsule.a, capsule.b);
    const dx = centre[0] - q[0];
    const dy = centre[1] - q[1];
    const dzq = centre[2] - q[2];
    const reach = capsule.radius + H;
    if (Math.abs(dzq) > capsule.radius + 1e-3) continue; // above or below the capsule
    const horizontal = Math.hypot(dx, dy);
    if (horizontal >= reach || horizontal < 1e-6) continue;
    const push = reach - horizontal;
    box.p[0] += (dx / horizontal) * push;
    box.p[1] += (dy / horizontal) * push;
    box.v[0] += (dx / horizontal) * push * 6;
    box.v[1] += (dy / horizontal) * push * 6;
    touched = true;
  }
  return touched;
}
