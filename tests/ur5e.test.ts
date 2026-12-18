// npm test  (node --test --experimental-strip-types tests/)

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  BASE_QUAT,
  FLANGE,
  HOME,
  LINKS,
  REACH,
  canReach,
  maxTcpHeight,
  driverForGap,
  forward,
  gripperLinkage,
  gripperPoints,
  inverse,
  type Joints,
  type Vec3
} from "../src/scripts/robot/ur5e.ts";

const TCP = 0.15;
const close = (actual: number, expected: number, tol: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${what}: ${actual} vs ${expected} (tol ${tol})`);
const closeVec = (a: Vec3, b: Vec3, tol: number, what: string) => a.forEach((v, i) => close(v, b[i], tol, `${what}[${i}]`));

/** Deterministic pseudo-random numbers, so failures reproduce. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

// ---- The constants match the generated model ------------------------------------------------

interface GltfNode {
  name?: string;
  translation?: number[];
  rotation?: number[];
  extras?: { joint?: { name: string; axis: number[]; pos?: number[] } };
}

function readGlbNodes(): GltfNode[] {
  const glb = readFileSync(new URL("../public/models/ur5e-2f85.glb", import.meta.url));
  assert.equal(glb.toString("ascii", 0, 4), "glTF");
  const jsonLength = glb.readUInt32LE(12);
  const json = JSON.parse(glb.toString("utf8", 20, 20 + jsonLength));
  return json.nodes;
}

/** Same rotation (q and -q are equal); MJCF is w x y z, glTF is x y z w. */
function assertSameQuat(gltf: number[] | undefined, [w, x, y, z]: number[], what: string) {
  const n = Math.hypot(w, x, y, z);
  const expected = [x / n, y / n, z / n, w / n];
  const actual = gltf ?? [0, 0, 0, 1];
  const d = Math.abs(expected.reduce((s, v, i) => s + v * actual[i], 0));
  close(d, 1, 1e-6, `${what} rotation`);
}

test("arm and gripper constants agree with the GLB body tree", () => {
  const nodes = readGlbNodes();
  const byName = (name: string) => {
    const node = nodes.find((n) => n.name === name);
    assert.ok(node, `node ${name}`);
    return node;
  };
  assertSameQuat(byName("base").rotation, BASE_QUAT, "base");
  for (const link of LINKS) {
    const node = byName(link.name);
    closeVec(node.translation as Vec3, link.pos, 1e-6, `${link.name} position`);
    assertSameQuat(node.rotation, link.quat, link.name);
    assert.deepEqual(node.extras?.joint?.axis, link.axis, `${link.name} axis`);
  }
  closeVec(byName("attachment_site").translation as Vec3, FLANGE.pos, 1e-6, "flange position");
  assertSameQuat(byName("attachment_site").rotation, FLANGE.quat, "flange");
  // Gripper: the linkage model assumes these pivots and that all joints turn about X.
  closeVec(byName("right_driver").translation as Vec3, [0, 0.0306011, 0.054904], 1e-6, "driver");
  closeVec(byName("right_coupler").translation as Vec3, [0, 0.0315, -0.0041], 1e-6, "coupler");
  closeVec(byName("right_spring_link").translation as Vec3, [0, 0.0132, 0.0609], 1e-6, "spring link");
  closeVec(byName("right_follower").translation as Vec3, [0, 0.055, 0.0375], 1e-6, "follower");
  assert.deepEqual(byName("right_follower").extras?.joint?.pos, [0, -0.018, 0.0065]);
  for (const name of ["right_driver", "right_coupler", "right_spring_link", "right_follower"]) {
    assert.deepEqual(byName(name).extras?.joint?.axis, [1, 0, 0], `${name} axis`);
  }
});

// ---- Arm kinematics -----------------------------------------------------------------------

test("home pose: upper arm up, forearm level, tool pointing down", () => {
  const pose = forward(HOME, TCP);
  closeVec(pose.tool, [0, 0, -1], 1e-9, "tool axis");
  const [, , upperArm, forearm, wrist1] = pose.links.map((l) => l.p);
  close(forearm[2] - upperArm[2], 0.425, 1e-9, "upper arm vertical");
  close(wrist1[2], forearm[2], 1e-9, "forearm level");
  close(Math.hypot(wrist1[0] - forearm[0], wrist1[1] - forearm[1]), 0.392, 1e-9, "forearm length");
});

test("inverse() reproduces home from its own TCP", () => {
  const pose = forward(HOME, TCP);
  const psi = Math.atan2(pose.fingers[1], pose.fingers[0]);
  const q = inverse(pose.tcp, psi, TCP);
  q.forEach((v, i) => close(Math.atan2(Math.sin(v - HOME[i]), Math.cos(v - HOME[i])), 0, 1e-9, `q${i + 1}`));
});

test("forward(inverse(target)) hits position, keeps the tool down and turns the fingers", () => {
  const random = rng(42);
  let checked = 0;
  for (let i = 0; i < 2000; i++) {
    const angle = random() * Math.PI * 2;
    const radius = 0.3 + random() * 0.45;
    const target: Vec3 = [radius * Math.cos(angle), radius * Math.sin(angle), random() * 0.45];
    if (!canReach(target, TCP)) continue;
    const psi = (random() - 0.5) * 2 * Math.PI;
    const q = inverse(target, psi, TCP);
    const pose = forward(q, TCP);
    closeVec(pose.tcp, target, 1e-9, `tcp #${i}`);
    closeVec(pose.tool, [0, 0, -1], 1e-9, `tool #${i}`);
    closeVec(pose.fingers, [Math.cos(psi), Math.sin(psi), 0], 1e-9, `fingers #${i}`);
    // Elbow up: the elbow is above the line from shoulder to wrist 1.
    assert.ok(q[2] > 0, `elbow up #${i}`);
    checked++;
  }
  assert.ok(checked > 1500, `only ${checked} reachable samples`);
});

test("targets out of reach are flagged and clamped, never NaN", () => {
  for (const target of [[0, 0, 0], [2, 0, 0.1], [0, 0, 2], [0.01, -0.01, -0.5], [1, 0, 0]] as Vec3[]) {
    assert.equal(canReach(target, TCP), false, `unreachable ${target}`);
    const q = inverse(target, 0, TCP);
    assert.ok(q.every(Number.isFinite), `finite joints for ${target}`);
    const pose = forward(q as Joints, TCP);
    closeVec(pose.tool, [0, 0, -1], 1e-9, "tool");
  }
  assert.ok(REACH.min > 0 && REACH.max > 0.8 && REACH.max < 1);
});

// ---- Gripper -----------------------------------------------------------------------------

test("2F-85 opens to 85 mm and closes fully", () => {
  close(gripperLinkage(0).gap, 0.085, 0.002, "open gap");
  assert.ok(gripperLinkage(0.8).gap < 0.002, `closed gap ${gripperLinkage(0.8).gap}`);
  let previous = Infinity;
  for (let d = 0; d <= 0.8; d += 0.02) {
    const { gap, spring, coupler } = gripperLinkage(d);
    assert.ok(gap < previous, "gap shrinks as the driver turns");
    assert.ok(Number.isFinite(spring) && Number.isFinite(coupler));
    previous = gap;
  }
});

test("at rest the linkage is in the model's zero pose", () => {
  const rest = gripperLinkage(0);
  close(rest.spring, 0, 1e-6, "spring");
  close(rest.coupler, 0, 1e-6, "coupler");
  // Pinch site of the model (0.1558 above the flange) sits within the pad height.
  assert.ok(Math.abs(rest.padCentreZ - 0.1558) < 0.03, `pad centre ${rest.padCentreZ}`);
});

test("driverForGap() inverts the gap", () => {
  for (const gap of [0.08, 0.06, 0.05, 0.03, 0.01]) close(gripperLinkage(driverForGap(gap)).gap, gap, 1e-6, `gap ${gap}`);
  assert.equal(driverForGap(1), 0);
  assert.equal(driverForGap(-1), 0.8);
});

test("maxTcpHeight() is the reach boundary", () => {
  for (const radius of [0.2, 0.4, 0.6, 0.75]) {
    const top = maxTcpHeight(radius, TCP);
    assert.ok(canReach([radius, 0, top - 0.001], TCP), `below the limit at r=${radius}`);
    assert.ok(!canReach([radius, 0, top + 0.001], TCP), `above the limit at r=${radius}`);
  }
});

test("gripperPoints() closes the four-bar at every driver angle", () => {
  const rest = gripperPoints(0);
  const couplerLength = Math.hypot(rest.anchor[1] - rest.couplerJoint[1], rest.anchor[2] - rest.couplerJoint[2]);
  for (let d = 0; d <= 0.8; d += 0.05) {
    const p = gripperPoints(d);
    const l = Math.hypot(p.anchor[1] - p.couplerJoint[1], p.anchor[2] - p.couplerJoint[2]);
    close(l, couplerLength, 1e-9, `coupler length at ${d.toFixed(2)}`);
    // The pad face is where gripperLinkage() says the gap is.
    close(p.padFace[1] * 2, gripperLinkage(d).gap, 1e-12, `gap at ${d.toFixed(2)}`);
  }
});
