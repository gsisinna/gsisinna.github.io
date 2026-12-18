// Headless runs of the hero's work cell: the same code the page runs, without rendering.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Cell, H, S, SPOTS, TCP_OFFSET, pushOut, type Box } from "../src/scripts/robot/cell.ts";
import { canReach, forward, type Vec3 } from "../src/scripts/robot/ur5e.ts";

const FPS = 60;
const hdist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Run the cell for `seconds`, checking invariants on every frame. */
function run(cell: Cell, seconds: number, start = 0, onFrame?: (time: number) => void) {
  let time = start;
  for (let i = 0; i < seconds * FPS; i++) {
    time += 1000 / FPS;
    cell.update(time, 1 / FPS);
    assertSane(cell, time);
    onFrame?.(time);
  }
  return time;
}

function assertSane(cell: Cell, time: number) {
  assert.ok(cell.joints.every(Number.isFinite), `finite joints at ${time}`);
  const pose = forward(cell.joints, TCP_OFFSET);
  assert.ok(pose.tool[2] < -0.999, `tool points down at ${time}: ${pose.tool}`);
  for (const b of cell.boxes) {
    assert.ok(b.p.every(Number.isFinite), `finite box at ${time}`);
    assert.ok(b.p[2] >= H - 1e-6, `box above the floor at ${time}: ${b.p}`);
  }
  // Free boxes never interpenetrate (small tolerance for the soft side contacts).
  const free = cell.freeBoxes();
  for (let i = 0; i < free.length; i++) {
    for (let j = i + 1; j < free.length; j++) {
      const [a, b] = [free[i], free[j]];
      const overlapping = hdist(a.p, b.p) < S * 0.8 && Math.abs(a.p[2] - b.p[2]) < S * 0.8;
      assert.ok(!overlapping, `boxes overlap at ${time}: ${a.p} / ${b.p}`);
    }
  }
}

const stackAt = (cell: Cell, spot: Vec3) => cell.freeBoxes().filter((b) => hdist(b.p, spot) < S * 0.3);

test("the default spots are reachable with a full tower on them", () => {
  for (const spot of SPOTS) assert.ok(canReach([spot[0], spot[1], 7 * S + 0.1], TCP_OFFSET), `${spot}`);
});

test("idle demo moves the whole tower to the other spot, and back", () => {
  const cell = new Cell();
  assert.equal(stackAt(cell, SPOTS[0]).length, 3);
  /** Run until the tower stands complete and level-aligned on `spot`; returns the time. */
  const until = (spot: Vec3, start: number) => {
    let time = start;
    for (let i = 0; i < 40 * FPS; i++) {
      time = run(cell, 1 / FPS, time);
      const stack = stackAt(cell, spot);
      if (stack.length === 3 && !cell.held && stack.every((b) => Math.abs(b.v[2]) < 1e-6)) {
        const levels = stack.map((b) => Math.round((b.p[2] - H) / S)).sort();
        assert.deepEqual(levels, [0, 1, 2], "one box per level");
        return time;
      }
    }
    assert.fail(`tower never completed on ${spot}`);
  };
  const atB = until(SPOTS[1], 0);
  assert.ok(atB < 30_000, `tower moved to B in ${atB / 1000}s`);
  const atA = until(SPOTS[0], atB);
  assert.ok(atA - atB < 30_000, `and back to A in ${(atA - atB) / 1000}s`);
});

test("click a box to pick it, click the floor to place it", () => {
  const cell = new Cell(SPOTS, false);
  const top = cell.boxes.reduce((a, b) => (b.p[2] > a.p[2] ? b : a));
  cell.click({ point: [top.p[0], top.p[1], top.p[2] + H], box: top }, 0, false);
  let time = run(cell, 8);
  assert.equal(cell.held, top, "holding the top box");
  assert.ok(Math.abs(top.p[2] - cell.tcp[2]) < 1e-9, "box follows the TCP");

  const drop: Vec3 = [0.3, 0.3, 0];
  cell.click({ point: drop }, time, false);
  time = run(cell, 8, time);
  assert.equal(cell.held, null, "released");
  assert.ok(hdist(top.p, drop) < 0.01, `placed at the click: ${top.p}`);
  assert.ok(Math.abs(top.p[2] - H) < 1e-6, "resting on the floor");
});

test("placing on a stack lands on top of it", () => {
  const cell = new Cell(SPOTS, false);
  cell.boxes.push({ p: [0.3, 0.3, H], yaw: 0, v: [0, 0, 0], held: false });
  const top = cell.boxes.reduce((a, b) => (b.p[2] > a.p[2] ? b : a));
  cell.click({ point: [top.p[0], top.p[1], top.p[2] + H], box: top }, 0, false);
  let time = run(cell, 8);
  cell.click({ point: [0.3, 0.3, S] }, time, false);
  time = run(cell, 8, time);
  assert.ok(hdist(top.p, [0.3, 0.3, 0]) < 0.01);
  assert.ok(Math.abs(top.p[2] - (S + H)) < 1e-3, `on the second level: ${top.p[2]}`);
});

test("clicking the floor adds a box that falls and settles", () => {
  const cell = new Cell(SPOTS, false);
  cell.click({ point: [0.2, 0.45, 0] }, 0, false);
  assert.equal(cell.boxes.length, 4);
  run(cell, 2);
  const added = cell.boxes[3];
  assert.ok(Math.abs(added.p[2] - H) < 1e-6 && Math.abs(added.v[2]) < 1e-6, `settled: ${added.p}`);
});

test("unreachable clicks are ignored for a mouse", () => {
  const cell = new Cell(SPOTS, false);
  cell.click({ point: [0.05, 0.02, 0] }, 0, false);
  cell.click({ point: [0.9, 0, 0] }, 0, false);
  assert.equal(cell.boxes.length, 3);
  assert.equal(cell.busy, false);
});

test("an arm capsule shoves a box out of the way", () => {
  const box: Box = { p: [0.4, 0, H], yaw: 0, v: [0, 0, 0], held: false };
  assert.equal(pushOut(box, { a: [0.39, -0.2, 0.03], b: [0.39, 0.2, 0.03], radius: 0.04 }), true);
  assert.ok(box.p[0] > 0.39 + 0.04 + H - 1e-9, `pushed clear: ${box.p}`);
  assert.ok(box.v[0] > 0);
  // A capsule well above the box leaves it alone.
  const before = [...box.p];
  assert.equal(pushOut(box, { a: [box.p[0], -0.2, 0.3], b: [box.p[0], 0.2, 0.3], radius: 0.04 }), false);
  assert.deepEqual(box.p, before);
});

test("hovering next to a tower keeps the gripper above it", () => {
  const cell = new Cell(SPOTS, false);
  const [spot] = SPOTS;
  const beside: Vec3 = [spot[0] + 0.06, spot[1], 0];
  cell.pointAt({ point: beside }, 0);
  run(cell, 4);
  const towerTop = 3 * S;
  const fingertips = cell.tcp[2] - 0.03;
  assert.ok(fingertips > towerTop, `fingertips at ${fingertips.toFixed(3)} above the tower top ${towerTop.toFixed(3)}`);
});
