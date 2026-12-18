---
title: "A Real UR5e on My Home Page: URDF Meshes, Closed-Form IK and a Four-Bar Gripper in three.js"
excerpt: "The robot on my home page used to be lines on a 2D canvas. Now it is a Universal Robots UR5e with a Robotiq 2F-85 gripper, built from the open ROS-Industrial descriptions. This post walks through the whole pipeline with live 3D figures: model conversion, forward and inverse kinematics, the gripper's linkage, collision capsules, shipping it, and testing it without a browser."
date: 2026-12-18
tags: ["robotics", "kinematics", "three.js", "urdf", "typescript"]
image: "/images/covers/a-real-ur5e-on-my-home-page.webp"
imageAlt: "A Universal Robots UR5e arm with a Robotiq gripper rendered in the browser, stacking orange boxes on a grid floor"
imageFit: "cover"
draft: false
---

A few weeks ago I wrote about [the robot on my home page](/journal/how-the-home-page-robot-works/):
a six-axis arm drawn with lines and circles on a 2D canvas, with no 3D library. It was fun, but it
was a sketch of a robot. So I replaced it with a real one.

The [home page](/) now runs a **Universal Robots UR5e** with a **Robotiq 2F-85** gripper. The
meshes, joint frames and collision geometry come from the same open descriptions people use in ROS,
the arm is solved with the UR's closed-form inverse kinematics, the gripper moves through its real
four-bar linkage, and its collision capsules shove boxes around. Point at the floor, click a box,
stack it, or press **collision** in the corner to see what the physics actually sees.

This post takes that pipeline apart. Every figure below is live: it loads the same model and runs the
same TypeScript as the home page.

<aside class="callout callout-note">
  <p class="callout-title">The whole thing in one sentence</p>
  <p>A build script turns the robot's open description into one small GLB, a 300-line kinematics
  module poses it, a tiny work-cell simulation decides what to do, and three.js draws whatever the
  simulation says. Each part is tested on its own, without a browser.</p>
</aside>

## Step 1: where a robot model comes from

Robots in ROS are described in **URDF**: an XML file listing the links (rigid bodies) and the joints
between them. Each link usually carries two sets of geometry:

- **visual** meshes, detailed CAD exports, for drawing;
- **collision** geometry, much coarser, for physics and motion planning.

The split exists because the two jobs have opposite needs. A renderer wants every fillet and logo; a
collision checker runs thousands of times per plan and wants a handful of convex shapes.

For the UR5e and the 2F-85 I used [MuJoCo Menagerie](https://github.com/google-deepmind/mujoco_menagerie),
which ships both robots converted from the ROS-Industrial URDFs to MuJoCo's MJCF format, with clean
OBJ/STL meshes and hand-made collision capsules. Both are permissively licensed (BSD-3-Clause for the
arm, BSD-2-Clause for the gripper), and the licence texts ship next to the model on this site.

The raw meshes are far too heavy for a home page: **185,489 triangles in 34 MB** of text OBJ and
binary STL. A build script,
[`scripts/robot-model.mjs`](https://github.com/gsisinna/gsisinna.github.io/blob/main/scripts/robot-model.mjs),
turns them into a single GLB:

1. Download both models from a pinned Menagerie commit (cached).
2. Parse the MJCF with a 20-line XML reader and resolve its `<default>` classes.
3. Weld vertices, then **simplify** each visual mesh with
   [meshoptimizer](https://github.com/zeux/meshoptimizer) to about a fifth of its triangles, never
   moving the surface by more than 0.4 % of the mesh size.
4. Recompute **creased normals**: smooth across curved surfaces, sharp on CAD edges sharper than 35°.
5. Write one glTF node per body, in the body's own frame. Joints become `extras` on their node;
   collision capsules become plain numbers.
6. Quantize and compress with `EXT_meshopt_compression`.

The result is **36,071 triangles in 360 KiB**, an 80 % cut in triangles and 99 % in bytes, and it
still reads as a UR5e from any angle. (The figure counts a few thousand more, because the two
fingers draw the same meshes twice.) Switch the figure to *wireframe* to see what the simplifier kept, or to *collision* to see
what the physics sees.

<figure>
<div class="robot-demo robot-demo3d demo3d-model"><p>Interactive figure: the UR5e and 2F-85 model as visual meshes, triangle wireframe, or collision geometry. It needs JavaScript and WebGL.</p></div>
<figcaption>The model as it ships. <em>visual</em> is what the home page draws, <em>wireframe</em> shows the simplified triangles, <em>collision</em> shows the capsules and boxes used for contact. Hover a part to see its body and joint; turn on the joint frames to see each link's axes (X red, Y green, Z blue). Drag to orbit.</figcaption>
</figure>

Each body ends up as a node that carries its own joint, so the browser can pose the robot without
knowing anything about MJCF:

```json title="ur5e-2f85.glb (node excerpt)"
{
  "name": "forearm_link",
  "translation": [0, -0.131, 0.425],
  "extras": {
    "joint": { "name": "elbow_joint", "axis": [0, 1, 0], "range": [-3.1415, 3.1415] },
    "collision": [
      { "type": "capsule", "radius": 0.055, "from": [0, 0.14, 0], "to": [0, 0.02, 0] },
      { "type": "capsule", "radius": 0.038, "from": [0, 0, 0.01], "to": [0, 0, 0.39] }
    ]
  }
}
```

<aside class="callout callout-warn">
  <p class="callout-title">A bug only the gripper noticed</p>
  <p>My first GLB put each mesh directly on its body node. The arm looked perfect, but the gripper
  fingers flew off their pivots as they closed. Mesh quantization stores positions as small
  integers and compensates by rewriting the transform of the node that holds the mesh, and that
  node was also the joint frame. The fix: meshes always live in a child node, so the body
  node's transform stays exactly the MJCF frame. A test now checks every body frame in the GLB
  against the kinematics constants.</p>
</aside>

## Step 2: forward kinematics on a real arm

The old hero used an idealised arm: every axis met where a textbook says it should. A real UR5e
does not. Its shoulder, elbow and wrist joints are offset sideways from each other (13.8 cm, then
−13.1 cm, then 12.7 cm), and its wrist is not spherical: the last three axes do not meet at one
point.

That sounds like it should make the maths harder. For forward kinematics, it does not: the model
file already lists every frame, so FK is just "walk down the chain, multiplying transforms":

```ts title="ur5e.ts"
export function forward(q: Joints, tcpOffset: number): Pose {
  let frame: Frame = { p: [0, 0, 0], R: quatToMat(BASE_QUAT) };
  const links = [frame];
  LINKS.forEach((link, i) => {
    // fixed offset from the model, then the joint's rotation about its axis
    frame = compose(frame, link.pos, matMul(quatToMat(link.quat), axisAngle(link.axis, q[i])));
    links.push(frame);
  });
  const flange = compose(frame, FLANGE.pos, quatToMat(FLANGE.quat));
  const tool = apply(flange.R, [0, 0, 1]);
  return { links, flange, tcp: add(flange.p, scale(tool, tcpOffset)), tool, fingers: apply(flange.R, [1, 0, 0]) };
}
```

The browser poses the meshes the same way: each joint node gets its rest rotation from the GLB times
a rotation about its axis. Two independent implementations of the same chain is a useful cross-check.
In the figure, the RGB axes at the fingertips are computed by `forward()`, while the meshes are posed
by three.js. If they ever disagreed, the axes would float away from the gripper.

<figure>
<div class="robot-demo robot-demo3d demo3d-fk"><p>Interactive figure: six sliders setting the UR5e's joint angles, with the tool frame from forward kinematics. It needs JavaScript and WebGL.</p></div>
<figcaption>Forward kinematics on the real geometry. Move a slider and an arrow shows the axis that joint turns about. <em>MuJoCo home</em> is the model's reference pose: upper arm up, forearm level, tool down. Notice how q2, q3 and q4 all share one direction: they are the "lamp" joints that keep the arm in a plane.</figcaption>
</figure>

## Step 3: closed-form inverse kinematics for a tool that points down

Inverse kinematics goes the other way: given where the gripper should be, find the six angles. For
a general six-axis arm you would reach for a numerical solver: guess, measure the error, adjust,
repeat. It works, but it can wander into odd postures or flip the wrist between frames.

The hero only ever needs one kind of pose, though: **the tool pointing straight down**, fingers
turned to some angle ψ. That one constraint makes the UR5e's awkward offsets cooperate, and the
problem falls apart into pieces you can solve with a triangle:

1. **Wrist centre.** The tool is vertical, so wrist 3 sits straight above the target, at a fixed
   height.
2. **Base angle q1.** Every joint between the base and wrist 3 adds a sideways offset; in total the
   wrist is always 13.4 cm off the arm's plane. Seen from above, that is a right triangle, and
   `asin(offset / distance)` gives q1.
3. **Shoulder and elbow, q2 and q3.** With the tool vertical, wrist 2 is horizontal, so wrist 1 sits
   exactly 10 cm closer to the base than wrist 3. What remains is a two-link arm in a vertical plane,
   solved with the law of cosines. I always take the elbow-up branch, as a real cell would.
4. **Wrist, q4 to q6.** q4 cancels q2 and q3 so the wrist stays level, q5 is −90° so the tool hangs
   down, and q6 turns the fingers to ψ.

```ts title="ur5e.ts (simplified)"
const phi = Math.atan2(-plane.wrist3[1], -plane.wrist3[0]); // the base is turned 180°
const r = clamp(plane.r, REACH.min, REACH.max);
const q1 = phi - Math.asin(LATERAL / r);

// planar two-link arm, from the shoulder-lift axis to wrist 1
const x = Math.sqrt(r * r - LATERAL * LATERAL) - WRIST_2;
const z = plane.z;
const q3 = Math.acos((x * x + z * z - UPPER_ARM ** 2 - FOREARM ** 2) / (2 * UPPER_ARM * FOREARM));
const q2 = -(Math.atan2(z, x) - Math.atan2(FOREARM * Math.sin(-q3), UPPER_ARM + FOREARM * Math.cos(q3)));
const q4 = -Math.PI / 2 - q2 - q3; // keep wrist 2 horizontal
const q5 = -Math.PI / 2;           // tool straight down
```

The figure draws exactly those pieces over the arm: the green triangle is the planar two-link
problem, the dashed line is its reach, the orange segments are the two wrist offsets, and the orange
dot is the wrist centre.

<figure>
<div class="robot-demo robot-demo3d demo3d-ik"><p>Interactive figure: the UR5e reaching a target that follows the pointer, with the geometry of the closed-form solution. It needs JavaScript and WebGL.</p></div>
<figcaption>Closed-form IK. Move over the floor (or drag on a touch screen) and the arm solves instantly; the readout shows how long one solve takes in your browser. Raise the target or go far from the base and the ring turns orange: the target is out of reach and the solution is clamped to the nearest pose the arm can hold.</figcaption>
</figure>

A closed form has two big advantages over iterating. It is fast (a few microseconds per solve, even in a
browser), and
it is **deterministic**: the same target always gives the same posture, so the arm never flips its
elbow halfway through a move. Out-of-reach targets are clamped rather than rejected, and the planner
uses a separate `canReach()` check to decide whether a click is allowed at all.

## Step 4: the gripper is a four-bar linkage

The Robotiq 2F-85 looks like two fingers on a hinge, but each finger is a small **four-bar linkage**:
two cranks attached to the gripper body (the *driver* and the *spring link*), joined at the top by
the finger itself (the *follower*) and a *coupler*. Only the driver has a motor. In free air a
spring keeps the fingertips parallel, so the pads close like a vice instead of like tweezers.

MuJoCo simulates that with equality constraints and a physics solver. The page only needs the
geometry, so for each driver angle the code finds the spring-link angle that keeps the coupler at its
fixed length, by bisection:

```ts title="ur5e.ts"
export function gripperLinkage(driver: number): GripperLinkage {
  const c = couplerOrigin(driver);
  // the spring-link angle that puts the follower one coupler length from the coupler joint
  const residual = (s: number) => Math.hypot(...sub2(followerOrigin(s), c)) - COUPLER_LENGTH;
  let lo = -0.4;
  let hi = 1.2;
  const sign = Math.sign(residual(lo));
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (Math.sign(residual(mid)) === sign) lo = mid;
    else hi = mid;
  }
  // ...then the coupler angle, follower = -spring (pads parallel), and the pad gap
}
```

From that comes the number the planner cares about: the **gap between the pads**, 85 mm fully open
and zero when closed. Inverting it gives the driver angle that just touches a 55 mm box, and the
tool centre point is defined as the middle of the pads at that angle.

<figure>
<div class="robot-demo robot-demo3d demo3d-gripper"><p>Interactive figure: a close-up of the Robotiq 2F-85 with its four-bar linkage drawn over the meshes. It needs JavaScript and WebGL.</p></div>
<figcaption>The 2F-85 seen along its pivot axes. Each green loop is one finger's four-bar linkage; the dashed orange line is the gap between the pads. Drag the driver angle and watch the fingertips stay parallel, then let it grip a box: the pads stop on contact. Drag to orbit.</figcaption>
</figure>

## Step 5: collision geometry, not collision meshes

The gripper's job is to pick boxes, but the arm itself should also bump into things. Testing the arm's
36,000 visual triangles against every box each frame would be wasteful and fragile. Instead the
physics uses the model's **collision capsules**: one or two per link, each just a segment and a radius.

A capsule against a box (treated as its bounding cylinder) reduces to "closest point on a segment",
and the response is a sideways shove:

```ts title="cell.ts (simplified)"
export function pushOut(box: Box, capsule: Capsule): boolean {
  let touched = false;
  for (const dz of [-H, 0, H]) {                       // bottom, middle and top of the box
    const centre: Vec3 = [box.p[0], box.p[1], box.p[2] + dz];
    const q = closestOnSegment(centre, capsule.a, capsule.b);
    const [dx, dy] = [centre[0] - q[0], centre[1] - q[1]];
    if (Math.abs(centre[2] - q[2]) > capsule.radius + 1e-3) continue; // above or below it
    const horizontal = Math.hypot(dx, dy);
    const reach = capsule.radius + H;
    if (horizontal >= reach || horizontal < 1e-6) continue;
    const push = reach - horizontal;                    // move the box out, give it some speed
    box.p[0] += (dx / horizontal) * push;
    box.p[1] += (dy / horizontal) * push;
    box.v[0] += (dx / horizontal) * push * 6;
    box.v[1] += (dy / horizontal) * push * 6;
    touched = true;
  }
  return touched;
}
```

That is all the "collision detection" the scene has, and it is enough: towers topple, because a box
whose support is shoved away falls under gravity and lands on whatever is below it.

<figure>
<div class="robot-demo robot-demo3d demo3d-collision"><p>Interactive figure: the UR5e sweeping its outstretched arm through towers of boxes. It needs JavaScript and WebGL.</p></div>
<figcaption>Collision capsules at work. The arm is stretched out level with the boxes; drag q1 or press <em>sweep</em> and the capsules shove the towers over. Switch to <em>visual</em> to see how closely the capsules wrap the real arm. The physics runs in four sub-steps per frame, so a fast sweep cannot pass through a box between two frames.</figcaption>
</figure>

## Step 6: shipping 3D on a home page without making it slow

A 3D scene is a heavy thing to put on the first page people see, so the hero is built to be
**progressive**:

- **The 2D canvas still paints first.** It is a few kilobytes and has no dependencies. Once the
  browser is idle, the page loads three.js (about 175 kB gzipped) and the model (360 KiB). The 3D
  scene fades in over the 2D one after its first frame, never before.
- **No WebGL, data saver on, or a lost GPU context** all leave you with the 2D arm, which is also
  what every figure in [the previous post](/journal/how-the-home-page-robot-works/) still runs.
- **It sleeps when you are not looking**: rendering stops when the hero scrolls out of view or the
  tab is hidden. The figures in this post render only when something changes.
- **Reduced motion is respected**: no idle animation; clicks jump straight to the result.

Two details only showed up in a real browser. The site's Content Security Policy blocked the mesh
decoder, which is WebAssembly; the fix is `'wasm-unsafe-eval'`, which allows compiling WebAssembly
but still forbids `eval()`. And Astro's scoped CSS did not apply to the WebGL canvas, because a
canvas created from script does not carry the scoping attribute, so it rendered at the browser
default of 300 × 150 pixels.

## Step 7: testing a robot without a browser

Rendering is the least interesting part to test, so the code is split to keep it out of the way:

- `ur5e.ts` is pure kinematics: no DOM, no three.js;
- `cell.ts` is the work cell (boxes, physics, the pick-and-place planner, the servo loop), also with
  no rendering;
- `scene3d.ts` only draws the cell and forwards pointer events to it.

That makes the interesting parts testable with `node:test`. The kinematics tests check that the
constants match the GLB, that `forward(inverse(target))` lands on 2,000 random targets to within a
nanometre with the tool pointing down, and that the gripper opens to 85 mm. The cell tests run the
real simulation headless at 60 steps per second and check its invariants on every frame:

```ts title="tests/cell.test.ts"
test("idle demo moves the whole tower to the other spot, and back", () => {
  const cell = new Cell();
  const atB = until(SPOTS[1], 0);        // runs frames until the tower stands complete on spot B
  assert.ok(atB < 30_000, `tower moved to B in ${atB / 1000}s`);
  const atA = until(SPOTS[0], atB);
  assert.ok(atA - atB < 30_000, `and back to A in ${(atA - atB) / 1000}s`);
});
// ...and on every frame: finite joints, tool pointing down,
// every box above the floor, no two free boxes overlapping.
```

My favourite test came from a bug I saw while hovering next to a tower: the gripper dipped into the
boxes, because the hover height only looked at the floor under the cursor, not under the whole
gripper. The test reproduces it in six lines, and I checked that it fails with the old code before
trusting the fix. In total, 18 tests run in about a second and a half, with no browser involved.

## What I would take from this

Going from a sketch to a real robot changed fewer things than I expected. The structure from the 2D
version survived intact: a model, kinematics split into position and orientation, a planner that
emits waypoints, joints that track setpoints, and a world that pushes back. What changed is that
every number now comes from the robot's own description instead of being picked by eye.

It is also the same workflow as on a real robot project, just smaller. Start from the vendor's
description, convert it once with a script you can rerun, keep a cheap collision model next to the
pretty one, solve the kinematics you actually need, and test the behaviour without the hardware
(or, here, without the browser).

The source is on GitHub: the
[build script](https://github.com/gsisinna/gsisinna.github.io/blob/main/scripts/robot-model.mjs),
the [kinematics, work cell and scenes](https://github.com/gsisinna/gsisinna.github.io/tree/main/src/scripts/robot),
and the [tests](https://github.com/gsisinna/gsisinna.github.io/tree/main/tests).
