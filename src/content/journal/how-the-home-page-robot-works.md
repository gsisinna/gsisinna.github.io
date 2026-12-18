---
title: "How the Robot on My Home Page Works: A 6-Axis Arm in 2D Canvas, No 3D Library"
excerpt: "The robot arm on my home page is about 800 lines of TypeScript and a 2D canvas. This post takes it apart piece by piece, with live demos: a perspective camera, forward and inverse kinematics, servo-like motion, box-stacking physics, and a look at its workspace and manipulability."
date: 2026-12-01
tags: ["robotics", "kinematics", "typescript", "canvas", "frontend"]
image: "/images/covers/how-the-home-page-robot-works.svg"
imageAlt: "Wireframe six-axis robot arm on a perspective floor grid, stacking boxes, next to a joint-angle readout"
imageFit: "art"
draft: false
---

If you have been on the [home page](/), you have met the robot: a small six-axis arm that keeps
moving a tower of boxes from one spot to another. Point at the floor and it follows you. Click a box
and it picks it up. Click the floor and a new box drops from the sky.

There is no game engine and no 3D library behind it. It is one TypeScript file,
[`robot-arm.ts`](https://github.com/gsisinna/gsisinna.github.io/blob/main/src/scripts/robot-arm.ts),
about 800 lines, drawing lines and circles on a plain 2D `<canvas>`. Every trick in it is something
we use on real robots, just simplified.

<aside class="callout callout-tip">
  <p class="callout-title">Update: the hero is now a real UR5e</p>
  <p>The home page now loads a three.js scene with a Universal Robots UR5e and a Robotiq 2F-85
  gripper, built from the open ROS-Industrial descriptions (via MuJoCo Menagerie), with the UR's
  closed-form IK, the gripper's four-bar linkage and the model's collision capsules shoving boxes
  around. The 2D arm below still paints first and takes over when WebGL is not available, and
  every demo in this post still runs it.</p>
</aside>

This post takes it apart in the order it was built. Each section has a **live demo** that runs the
same functions as the hero, so you can poke at the idea before reading the code.

<aside class="callout callout-note">
  <p class="callout-title">The whole thing in one sentence</p>
  <p>A camera turns 3D points into pixels, kinematics turns joint angles into an arm (and back),
  a smoothing filter makes it move like a motor, and a handful of rules make boxes fall and
  stack. Everything else is drawing.</p>
</aside>

## Why not Three.js?

Because the scene is tiny. An arm is five line segments, six rings and a gripper. The boxes are cubes.
A 3D library would bring a renderer, a scene graph, materials and shaders to draw what is, in the
end, a technical drawing. Writing it by hand meant:

- **A small bundle.** The whole robot is about 12 KB of minified JavaScript (under 6 KB gzipped),
  loaded only on the pages that show it.
- **The site's look for free.** Lines and colors come from the same CSS variables as the rest of
  the page, so the robot switches theme with everything else.
- **Nothing hidden.** Every number on screen is something I computed and can explain, which is the
  point of a robotics blog.

The trade-off is that I had to write a camera. It turns out a camera is about ten lines.

## Step 1: a camera is one division

To draw a 3D point on a flat screen you need two things: where the camera is, and which way it
looks. From the viewing direction `f` you get a "right" vector `r` and an "up" vector `u` with two
cross products. Those three vectors are the camera's own axes.

To project a point, express it in those axes and **divide by its depth**. That division is the whole
of perspective: things further away get smaller and drift toward the centre of the screen.

```ts title="robot-arm.ts" showLineNumbers
const project = (p: Vec3): [number, number, number] => {
  const d = sub(p, cam.pos);                  // camera → point
  const z = Math.max(0.1, dot(d, cam.f));     // depth along the view direction
  return [
    width / 2 + (dot(d, cam.r) * focal) / z,  // right is +x on screen
    height * 0.52 - (dot(d, cam.u) * focal) / z, // up is −y on screen
    z
  ];
};
```

Drag the scene or move the sliders. The orange corner shows its world coordinates, its depth, and
where it lands on screen. Notice how the corner dots shrink as they move away: their size is divided
by `z` too.

<figure>
<div class="robot-demo demo-projection"><p>Interactive demo: a cube seen through an orbiting perspective camera. It needs JavaScript.</p></div>
<figcaption>The camera orbits around a fixed point. "distance" moves the camera: the cube shrinks, and up close the perspective gets stronger. "zoom" changes the focal length: the cube grows, but its shape stays the same. Try a short distance with low zoom, then a long distance with high zoom.</figcaption>
</figure>

The `focal` value is set on resize so the useful part of the scene always fits the canvas, whatever
its size. The hero also slowly sways the camera's azimuth with a sine wave. It is a tiny motion, but
it is what makes a flat drawing read as a 3D object.

The reverse direction matters just as much. To know what the mouse is pointing at, `rayFrom` turns a
pixel back into a ray, and the scene intersects that ray with the floor (or with a box). That is how
"point at the floor and the robot follows" works.

## Step 2: forward kinematics, from angles to an arm

A robot arm is a chain: base, shoulder, upper arm, elbow, forearm, wrist, tool. Each joint rotates
around one axis, and **forward kinematics** answers a simple question: given the six joint angles,
where is everything?

The arm here has the classic industrial layout:

- **q1** turns the whole arm around the vertical axis.
- **q2** and **q3** (shoulder and elbow) bend it in a vertical plane, like a desk lamp.
- **q4, q5, q6** form a *spherical wrist*: three axes that cross at a single point and only change
  the tool's orientation.

You can compute this with 4×4 matrices, which is what real robot software does. With only six joints
and a fixed layout, plain vectors are shorter and easier to read:

```ts title="robot-arm.ts"
const e: Vec3 = [Math.cos(q1), 0, Math.sin(q1)];   // direction of the arm's plane
const n = cross(e, UP);                            // shoulder and elbow axis
const shoulder: Vec3 = [0, L0, 0];
const elbow = add(shoulder, mul(add(mul(e, Math.cos(q2)), mul(UP, Math.sin(q2))), L1));
const a = add(mul(e, Math.cos(q2 + q3)), mul(UP, Math.sin(q2 + q3))); // forearm axis
const wrist = add(elbow, mul(a, L2));
```

Each green ring in the drawing is one joint axis, drawn as a circle perpendicular to the axis it turns
around. Move a slider and its ring lights up.

<figure>
<div class="robot-demo demo-fk"><p>Interactive demo: six sliders that set the arm's joint angles. It needs JavaScript.</p></div>
<figcaption>Forward kinematics: you choose the angles, the arm follows. Notice that q1–q3 move the wrist around, while q4–q6 only turn the gripper.</figcaption>
</figure>

Playing with this for a minute shows why forward kinematics alone is not enough: getting the gripper
to a specific spot by turning six knobs is surprisingly hard.

## Step 3: inverse kinematics, from a target to angles

**Inverse kinematics** (IK) is the useful direction: "put the tool *here*, pointing *down*, turned
*this* way", and get back the six angles.

For general robots IK is a numerical search. This arm is designed so it has a closed-form answer,
thanks to the spherical wrist. The trick, used on most industrial arms, is to **split the problem in
two**:

1. The tool must point straight down, so the wrist centre must sit exactly `TOOL` metres above the
   target. That point depends only on q1, q2 and q3.
2. Once the wrist is in place, q4, q5 and q6 rotate the tool to the right orientation.

The first half is high-school geometry. q1 is the direction of the target seen from above. Shoulder,
elbow and wrist then form a triangle with two known sides (`L1`, `L2`) and one known distance, so the
law of cosines gives the elbow angle:

```ts title="robot-arm.ts" {6,7}
const wristTarget: Vec3 = [tip[0], tip[1] + TOOL, tip[2]];
const q1 = Math.atan2(wristTarget[2], wristTarget[0]);
const r = Math.hypot(wristTarget[0], wristTarget[2]); // horizontal distance
const h = wristTarget[1] - L0;                        // height above the shoulder
const reach = clamp(Math.hypot(r, h), 0.25, L1 + L2 - 0.001);
const q3 = -Math.acos(clamp((reach * reach - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1));
const q2 = Math.atan2(h, r) - Math.atan2(L2 * Math.sin(q3), L1 + L2 * Math.cos(q3));
```

Two details save a lot of pain:

- **Clamp before `acos`.** A target slightly out of reach would give `NaN` and the arm would vanish.
  Clamping makes it stretch toward the target instead.
- **Pick one solution on purpose.** The negative `q3` is "elbow up". The wrist also has two
  solutions (flipped and not flipped). The code always prefers `|q4| ≤ 90°`, as a real controller
  would, so the wrist never spins around for no reason.

Move the pointer over the floor (or drag on touch screens). The dashed rings are the reach limits the
hero uses for clicks; outside them the target turns orange.

<figure>
<div class="robot-demo demo-ik"><p>Interactive demo: the arm reaching for a target on the floor. It needs JavaScript.</p></div>
<figcaption>Inverse kinematics with the same <code>inverse()</code> as the hero. Turn smoothing off to see the raw IK answer jump straight to each new target.</figcaption>
</figure>

## Step 4: moving like a motor, not like a cursor

With smoothing off, the IK demo feels wrong. Real joints have mass and motors with limits; they do
not teleport. The hero uses two different kinds of motion, and the difference is worth seeing.

**Tasks move at a constant speed.** When the robot goes to pick a box, the target point travels in a
straight line with a maximum speed. That gives the "machine" look: steady, then a clean stop.

**Joints follow like servos.** The joints never jump to the IK answer either. Each frame they cover a
fixed *fraction* of the remaining gap. That is an exponential filter, and it smooths out any sharp
corner the target makes:

```ts title="robot-arm.ts"
const goalJoints = inverse(target, psi);
const k = 1 - Math.exp(-dt * 10);  // fraction of the gap to close this frame
joints = joints.map((q, i) => q + wrapAngle(goalJoints[i] - q) * k) as Joints;
```

Why `1 - Math.exp(-dt * 10)` and not just `0.15`? Because a fixed fraction per frame runs twice as
fast on a 120 Hz screen as on a 60 Hz one. Using `exp(-dt * k)` makes the motion depend on **time,
not frames**. And `wrapAngle` makes sure a joint going from +179° to −179° turns 2°, not 358°.

<figure>
<div class="robot-demo demo-smoothing"><p>Interactive demo: a jumping target followed by a rate-limited and an exponential follower. It needs JavaScript.</p></div>
<figcaption>Orange moves at a fixed maximum speed (sharp start and stop). Green closes a fraction of the gap each instant (fast start, soft landing). Click anywhere to move the target.</figcaption>
</figure>

On top of this sits a tiny task planner: a queue of steps. A pick is always "rise to a safe height,
travel above the box, descend, close the gripper, lift":

```ts title="robot-arm.ts"
const moveVia = (to: Vec3, psiGoal?: number, from: Vec3 = forward(joints).tip): Step[] => {
  const safe = safeHeight(); // just above the tallest stack
  const steps: Step[] = [];
  if (from[1] < safe - 0.05) steps.push({ kind: "move", to: [from[0], safe, from[2]] });
  steps.push({ kind: "move", to: [to[0], safe, to[2]], psi: psiGoal });
  steps.push({ kind: "move", to, psi: psiGoal, speed: 0.9 }); // slower final approach
  return steps;
};
```

This is the same up-across-down pattern you see on real pick-and-place cells, for the same reason: it
never drags a box through a stack.

## Step 5: boxes that stack (and fall)

The physics is deliberately not a physics engine. It is four rules, applied every frame:

1. **Gravity.** A box that is not supported accelerates down at 9.8 m/s².
2. **Support.** A box rests on another only if **its centre** is within a little more than half a
   box of the one below. Off-centre, it keeps falling past the edge.
3. **Landing.** A hard landing bounces a little (18% of the speed), a soft one just stops.
4. **No overlaps.** Boxes that overlap side by side are pushed apart. A box in the gripper shoves
   free boxes out of the way, but nothing can push the gripper.

```ts title="robot-arm.ts"
let support = 0;
for (const o of free) {
  if (o !== b && hdist(o.p, b.p) < S * 0.55 && o.p[1] < b.p[1] - S * 0.5) {
    support = Math.max(support, o.p[1] + H); // top face of the box below
  }
}
```

Rules 2 and 4 together create a nice emergent behaviour: drop a box half off a stack and it falls,
gets pushed sideways by the stack, and slides off. Nobody coded "sliding". Try it below. The green
bands show where a box's centre must land to stay on top.

<figure>
<div class="robot-demo demo-physics"><p>Interactive demo: click to drop boxes that fall, stack and slide off. It needs JavaScript.</p></div>
<figcaption>The same four rules as the hero, in a side view. Drop boxes right at the edge of a stack to see them slide off.</figcaption>
</figure>

The grip is equally simple: closing the gripper just marks the box as `held`, and from then on its
position is copied from the tool tip every frame. Opening it hands the box back to gravity.

## Step 6: drawing in the right order

There is no depth buffer on a 2D canvas, so whatever is drawn last ends up on top. Two cheap tricks
handle it:

- **Painter's algorithm.** Boxes are sorted by distance from the camera. Those behind the wrist are
  drawn first, then the arm, then the boxes in front.
- **Back-face culling.** For each face of a box, if its outward normal points away from the camera,
  it is not drawn at all.

```ts title="robot-arm.ts"
const normal = norm(sub(centre, b.p));               // from box centre to face centre
if (dot(normal, sub(cam.pos, centre)) <= 0) continue; // facing away: skip it
```

That is not a correct renderer for every scene, but it is correct for this one, and that is the kind
of trade-off that keeps a hero animation small.

## Step 7: being a polite guest on the page

An animation on a home page has to behave well, or it is just a fan heater with a logo. The hero:

- **Pauses when you cannot see it**, with an `IntersectionObserver` and the `visibilitychange`
  event. Scroll down and it stops using the CPU.
- **Respects reduced motion.** With `prefers-reduced-motion`, it never animates on its own. It still
  reacts to clicks, but jumps straight to the end of each move.
- **Caps the pixel ratio at 2**, so a 3× phone screen does not render nine times the pixels.
- **Reads its colors from CSS variables** (`--accent`, `--ink-strong`, …) every half second, so the
  theme toggle recolors it without any extra wiring.
- **Clamps `dt` to 40 ms.** After a hiccup (a tab switch, a slow frame) the simulation takes one
  normal step instead of teleporting the boxes through the floor.

## Bonus: where the arm is strong, and where it struggles

Everything so far answers "how do I get there". A robot engineer asks one more question: **how well
can the arm move once it is there?** Not every reachable point is equally good. Three ideas answer it,
and the demo below shows all of them at once while the arm follows a trajectory.

**The workspace.** With the tool pointing down, the wrist centre must sit `TOOL` metres above the
tip, and the wrist can be at most `L1 + L2` from the shoulder. So every point the tool can reach lies
inside a sphere of radius 1.85 m around a point just below the shoulder, cut off by the floor: a
dome. The dashed circle on the floor is where that dome touches the ground.

**The Jacobian.** Near any pose, a small turn of each joint moves the wrist by a small vector. Put
those three vectors side by side and you have the Jacobian `J`: the table that turns joint speeds
into tool speed. The demo computes it the lazy way, by nudging each joint and measuring:

```ts title="robot-demos.ts"
type Jac = [Vec3, Vec3, Vec3]; // one column per joint: q1, q2, q3

function jacobian(q: Joints): Jac {
  const h = 1e-4;
  const col = (i: number): Vec3 => {
    const plus = [...q] as Joints;
    const minus = [...q] as Joints;
    plus[i] += h;
    minus[i] -= h;
    return mul(sub(forward(plus).wrist, forward(minus).wrist), 1 / (2 * h));
  };
  return [col(0), col(1), col(2)];
}

// Yoshikawa's manipulability: the volume of the velocity ellipsoid.
const manipulability = (J: Jac) => Math.abs(dot(J[0], cross(J[1], J[2])));
```

**Manipulability.** Spin every joint at the same unit speed in every possible combination, and the
tool tip sweeps out an **ellipsoid**: long axes are directions the tool moves easily, short axes are
directions it can barely move. Its volume, `|det J|`, is the manipulability `w`. For this arm it has
a tidy closed form:

<aside class="callout callout-tip">
  <p class="callout-title">w = L1 · L2 · |sin q3| · r</p>
  <p>where <code>r</code> is the horizontal distance of the wrist from the base axis. It drops to zero
  in exactly two places: when the arm is fully stretched (<code>q3 = 0</code>, the edge of the dome)
  and when the wrist is right above the base (<code>r = 0</code>). Those are the arm's
  <strong>singularities</strong>.</p>
</aside>

At a singularity the ellipsoid goes flat: there is a direction the tool simply cannot move in, and
asking for even a small speed that way needs *huge* joint speeds. Watch the joint speed bars (bottom
left) while you try the paths:

- **circle** and **figure 8** stay in the comfortable middle of the dome: green trail, round
  ellipsoid, calm joints.
- **reach out** stretches to within a millimetre of the edge. Most of the way is fine (a longer reach
  even helps), then in the last few centimetres the trail turns red, the ellipsoid flattens, and q2
  and q3 spike to keep the tool on time. Singularities are sharp like that.
- **over the base** passes just beside the vertical axis. The tool moves gently, but q1 has to whip
  around half a turn in a split second.

<figure>
<div class="robot-demo demo-motion"><p>Interactive demo: the arm following trajectories inside its workspace dome, with the manipulability ellipsoid at the tool. It needs JavaScript.</p></div>
<figcaption>The tool moves at constant speed along the chosen path. The trail is coloured by manipulability (green good, red near a singularity), the ellipsoid shows how easily the tool moves in each direction, and the bars show joint speeds. Drag to orbit; toggle the dome and the ellipsoid to declutter.</figcaption>
</figure>

The hero never shows any of this, but it quietly depends on it. Remember the two reach limits clicks
are clamped to, `REACH_MIN = 0.45` and `REACH_MAX = 1.7`? They keep the tool away from both
singularities: never too close to the base axis, never fully stretched. On a real robot that is the
same job a cell layout and a path planner do, with much bigger consequences than a jittery drawing.

## What I would take from this

None of these pieces is hard on its own: a projection, a triangle, a low-pass filter, a sorted list.
What makes it feel alive is that each one copies the *structure* of a real robot stack: a camera
model, kinematics split into position and orientation, a planner that emits waypoints, joints that
track setpoints, and a world that pushes back.

That is also how I like to approach robot software in general. Get the boundaries right (who decides
*where*, who decides *how*, who decides *how fast*) and each piece can stay small enough to read in
one sitting.

The full source is on
[GitHub](https://github.com/gsisinna/gsisinna.github.io/blob/main/src/scripts/robot-arm.ts), and the
demos in this post are in
[`robot-demos.ts`](https://github.com/gsisinna/gsisinna.github.io/blob/main/src/scripts/robot-demos.ts).
