// Small interactive demos for the post about the home page robot. Each one reuses the real
// math from robot-arm.ts, so what you play with here is exactly what runs in the hero.
//
// A post marks where a demo goes with an element whose classes name the demo. Markdown is
// sanitized (no data- attributes), so the class name is the switch:
//   <div class="robot-demo demo-ik"><p>Fallback text without JavaScript.</p></div>

import {
  add,
  clamp,
  cross,
  D6,
  dot,
  forward,
  inverse,
  L0,
  L1,
  L2,
  len,
  mul,
  norm,
  readPalette,
  REACH_MAX,
  REACH_MIN,
  sub,
  TOOL,
  UP,
  wrapAngle,
  type Joints,
  type Palette,
  type Pose,
  type Vec3
} from "./robot-arm";

const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const deg = (rad: number) => `${rad >= 0 ? "+" : "−"}${Math.abs((rad * 180) / Math.PI).toFixed(0)}°`;
const num = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`;
const toRad = (d: number) => (d * Math.PI) / 180;

// ---- Camera -----------------------------------------------------------------------------

interface Camera {
  azimuth: number;
  pitch: number;
  dist: number;
  look: Vec3;
  focal: number;
  width: number;
  height: number;
  pos: Vec3;
  f: Vec3;
  r: Vec3;
  u: Vec3;
}

function createCamera(azimuth: number, pitch: number, dist: number, look: Vec3): Camera {
  const cam: Camera = { azimuth, pitch, dist, look, focal: 1, width: 0, height: 0, pos: [0, 0, 0], f: [0, 0, 1], r: [1, 0, 0], u: UP };
  aimCamera(cam);
  return cam;
}

/** Orbit camera: forward vector from yaw and pitch, then right and up from cross products. */
function aimCamera(cam: Camera) {
  const { azimuth: az, pitch: p } = cam;
  cam.f = norm([Math.cos(p) * Math.cos(az), -Math.sin(p), Math.cos(p) * Math.sin(az)]);
  cam.r = norm(cross(cam.f, UP));
  cam.u = cross(cam.r, cam.f);
  cam.pos = sub(cam.look, mul(cam.f, cam.dist));
}

/** Same framing as the hero: look a bit to the camera's right, where the arm works. */
const HERO_AZIMUTH = 2.2;
const sideOf = (az: number): Vec3 => [-Math.sin(az), 0, Math.cos(az)];
const heroLook = (az: number, height: number): Vec3 => add(mul(sideOf(az), 0.55), [0, height, 0]);
/** Joint q1 that points the arm to the right of the screen. */
const SIDE_Q1 = Math.atan2(sideOf(HERO_AZIMUTH)[2], sideOf(HERO_AZIMUTH)[0]);

/** World point to screen pixels: the whole perspective trick is the division by depth. */
function project(cam: Camera, p: Vec3): [number, number, number] {
  const d = sub(p, cam.pos);
  const z = Math.max(0.1, dot(d, cam.f));
  return [cam.width / 2 + (dot(d, cam.r) * cam.focal) / z, cam.height / 2 - (dot(d, cam.u) * cam.focal) / z, z];
}

/** Screen pixel to a world-space ray direction (the inverse of project, minus the depth). */
function rayFrom(cam: Camera, sx: number, sy: number): Vec3 {
  return norm(add(cam.f, add(mul(cam.r, (sx - cam.width / 2) / cam.focal), mul(cam.u, (cam.height / 2 - sy) / cam.focal))));
}

// ---- Drawing helpers --------------------------------------------------------------------

class Painter {
  palette: Palette;
  constructor(public ctx: CanvasRenderingContext2D, public cam: Camera, root: HTMLElement) {
    this.palette = readPalette(root);
  }

  line(a: Vec3, b: Vec3, color: string, width: number, alpha = 1) {
    const [ax, ay] = project(this.cam, a);
    const [bx, by] = project(this.cam, b);
    const { ctx } = this;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  ring(center: Vec3, axis: Vec3, radius: number, color: string, alpha: number, width = 1.5, dashed = false) {
    const ax = norm(axis);
    const helper: Vec3 = Math.abs(ax[1]) < 0.9 ? UP : [1, 0, 0];
    const u = norm(cross(ax, helper));
    const v = cross(ax, u);
    const { ctx } = this;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dashed ? [4, 5] : []);
    ctx.beginPath();
    for (let i = 0; i <= 48; i++) {
      const t = (i / 48) * Math.PI * 2;
      const [x, y] = project(this.cam, add(center, add(mul(u, Math.cos(t) * radius), mul(v, Math.sin(t) * radius))));
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  dot(p: Vec3, radius: number, stroke: string, fill = this.palette.bg) {
    const [x, y] = project(this.cam, p);
    const { ctx } = this;
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  label(p: Vec3, text: string, color: string, dx = 8, dy = -8) {
    const [x, y] = project(this.cam, p);
    const { ctx } = this;
    ctx.fillStyle = color;
    ctx.font = "11px 'JetBrains Mono', ui-monospace, monospace";
    ctx.fillText(text, x + dx, y + dy);
  }

  grid(radius: number, step = 0.25) {
    for (let c = -radius; c <= radius + 1e-6; c += step * 2) {
      for (let k = -radius; k < radius; k += step) {
        for (const [a, b] of [
          [[c, 0, k], [c, 0, k + step]],
          [[k, 0, c], [k + step, 0, c]]
        ] as [Vec3, Vec3][]) {
          const mid = Math.hypot((a[0] + b[0]) / 2, (a[2] + b[2]) / 2) / radius;
          if (mid < 1) this.line(a, b, this.palette.line, 1, 0.6 * (1 - mid * mid));
        }
      }
    }
  }

  /** Same look as the hero: links as thick strokes, one accent ring per joint axis. */
  arm(pose: Pose, grip = 0.15, highlight = -1) {
    const p = this.palette;
    const shadow = [pose.base, pose.shoulder, pose.elbow, pose.wrist, pose.tip].map(([x, , z]) => [x, 0.001, z] as Vec3);
    for (let i = 1; i < shadow.length; i++) this.line(shadow[i - 1], shadow[i], p.muted, 6, 0.14);
    this.ring([0, 0.001, 0], UP, 0.26, p.muted, 0.8);
    this.line(pose.base, pose.shoulder, p.muted, 15);
    this.line(pose.shoulder, pose.elbow, p.ink, 11);
    this.line(pose.elbow, pose.wrist, p.ink, 8.5);
    this.line(pose.wrist, pose.flange, p.ink, 6);
    const r = 0.085;
    const rings: Array<[Vec3, Vec3, number]> = [
      [[0, L0 * 0.55, 0], UP, 0.16],
      [pose.shoulder, pose.n, r * 1.1],
      [pose.elbow, pose.n, r],
      [pose.roll, pose.a, r * 0.75],
      [pose.wrist, pose.zp, r * 0.7],
      [pose.flange, pose.t, r * 0.7]
    ];
    rings.forEach(([c, axis, radius], i) => {
      const on = i === highlight;
      this.ring(c, axis, on ? radius * 1.5 : radius, on ? p.warm : p.accent, on ? 1 : 0.8, on ? 3 : 2);
    });
    this.dot(pose.shoulder, 4, p.ink);
    this.dot(pose.elbow, 3.5, p.ink);
    this.dot(pose.wrist, 3, p.accent);
    const offset = mul(pose.g, grip);
    const palmA = sub(pose.flange, offset);
    const palmB = add(pose.flange, offset);
    this.line(palmA, palmB, p.accent, 3.5);
    this.line(palmA, add(palmA, mul(pose.t, D6)), p.accent, 3);
    this.line(palmB, add(palmB, mul(pose.t, D6)), p.accent, 3);
  }
}

// ---- Demo scaffolding -------------------------------------------------------------------

interface Slider {
  input: HTMLInputElement;
  set(value: number): void;
}

interface Shell {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  controls: HTMLElement;
  readout: HTMLElement;
  slider(opts: { label: string; min: number; max: number; step: number; value: number; format: (v: number) => string; onInput: (v: number) => void }): Slider;
  button(label: string, onClick: () => void): HTMLButtonElement;
}

function createShell(root: HTMLElement, label: string, hint: string): Shell | null {
  root.replaceChildren();
  const stage = document.createElement("div");
  stage.className = "demo-stage";
  const canvas = document.createElement("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", label);
  const readout = document.createElement("pre");
  readout.className = "demo-readout";
  const hintEl = document.createElement("p");
  hintEl.className = "demo-hint";
  hintEl.textContent = hint;
  stage.append(canvas, readout, hintEl);
  const controls = document.createElement("div");
  controls.className = "demo-controls";
  root.append(stage, controls);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  return {
    root,
    canvas,
    ctx,
    controls,
    readout,
    slider({ label: name, min, max, step, value, format, onInput }) {
      const wrap = document.createElement("label");
      wrap.className = "demo-slider";
      const title = document.createElement("span");
      title.textContent = name;
      const input = document.createElement("input");
      input.type = "range";
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(value);
      const out = document.createElement("output");
      out.textContent = format(value);
      wrap.append(title, input, out);
      controls.append(wrap);
      input.addEventListener("input", () => {
        const v = Number(input.value);
        out.textContent = format(v);
        onInput(v);
      });
      return {
        input,
        set(v: number) {
          input.value = String(v);
          out.textContent = format(Number(input.value));
        }
      };
    },
    button(text, onClick) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "demo-button";
      btn.textContent = text;
      btn.addEventListener("click", onClick);
      controls.append(btn);
      return btn;
    }
  };
}

/**
 * Runs `step` + `draw` every frame while the demo is on screen. With reduced motion it only
 * redraws on demand, after letting `step` settle.
 */
function runLoop(shell: Shell, onResize: (w: number, h: number) => void, step: (dt: number) => void, draw: () => void) {
  let frame = 0;
  let running = false;
  let visible = false;
  let last = performance.now();
  const still = reduceMotion();

  const tick = (time: number) => {
    const dt = Math.min(0.04, (time - last) / 1000);
    last = time;
    step(dt);
    draw();
    frame = running ? requestAnimationFrame(tick) : 0;
  };
  const start = () => {
    if (running || still || !visible || document.hidden) return;
    running = true;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };
  const stop = () => {
    running = false;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };
  const invalidate = () => {
    if (running) return;
    for (let i = 0; i < 240; i++) step(1 / 60);
    draw();
  };

  const resize = () => {
    const rect = shell.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    shell.canvas.width = Math.round(rect.width * dpr);
    shell.canvas.height = Math.round(rect.height * dpr);
    shell.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    onResize(rect.width, rect.height);
    if (!running) draw();
  };

  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) start();
    else stop();
  });
  const ro = new ResizeObserver(resize);
  const onVisibility = () => (document.hidden ? stop() : start());
  io.observe(shell.canvas);
  ro.observe(shell.canvas);
  document.addEventListener("visibilitychange", onVisibility);
  shell.root.addEventListener("input", invalidate);

  return {
    invalidate,
    destroy() {
      stop();
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    }
  };
}

const localPoint = (canvas: HTMLCanvasElement, event: PointerEvent) => {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
};

// ---- 1. Projection ------------------------------------------------------------------------

function projectionDemo(root: HTMLElement) {
  const shell = createShell(root, "A wireframe cube on a floor grid, seen through an orbiting perspective camera", "drag to orbit");
  if (!shell) return () => {};
  const START_DIST = 4.2;
  const cam = createCamera(0.9, 0.42, START_DIST, [0, 0.35, 0]);
  const painter = new Painter(shell.ctx, cam, root);
  let lens = 1;

  const corners: Vec3[] = [];
  for (const x of [-0.35, 0.35]) for (const y of [0, 0.7]) for (const z of [-0.35, 0.35]) corners.push([x, y, z]);
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const probe = 7;

  const fit = () => {
    // Sized for the starting distance only: moving the camera away must make things smaller.
    cam.focal = lens * START_DIST * Math.min(cam.width / 2.6, cam.height / 2.2);
  };

  const azimuth = shell.slider({ label: "orbit", min: -180, max: 180, step: 1, value: 52, format: (v) => `${v}°`, onInput: (v) => { cam.azimuth = toRad(v); aimCamera(cam); } });
  shell.slider({ label: "pitch", min: 5, max: 80, step: 1, value: 24, format: (v) => `${v}°`, onInput: (v) => { cam.pitch = toRad(v); aimCamera(cam); } });
  shell.slider({ label: "distance", min: 2.8, max: 9, step: 0.1, value: 4.2, format: (v) => `${v.toFixed(1)} m`, onInput: (v) => { cam.dist = v; aimCamera(cam); } });
  shell.slider({ label: "zoom", min: 0.5, max: 1.8, step: 0.05, value: 1, format: (v) => `${v.toFixed(2)}×`, onInput: (v) => { lens = v; fit(); } });

  let drag: { x: number; az: number } | null = null;
  shell.canvas.addEventListener("pointerdown", (e) => {
    drag = { x: localPoint(shell.canvas, e).x, az: cam.azimuth };
    shell.canvas.setPointerCapture(e.pointerId);
  });
  shell.canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    cam.azimuth = drag.az + (localPoint(shell.canvas, e).x - drag.x) * 0.01;
    aimCamera(cam);
    const d = Math.round(((((cam.azimuth * 180) / Math.PI + 180) % 360) + 360) % 360 - 180);
    azimuth.set(d);
    loop.invalidate();
  });
  shell.canvas.addEventListener("pointerup", () => (drag = null));

  const draw = () => {
    const { ctx } = shell;
    ctx.clearRect(0, 0, cam.width, cam.height);
    painter.palette = readPalette(root);
    const p = painter.palette;
    painter.grid(1.6);
    // World axes
    painter.line([0, 0, 0], [0.9, 0, 0], p.warm, 2, 0.9);
    painter.line([0, 0, 0], [0, 0.9, 0], p.accent, 2, 0.9);
    painter.line([0, 0, 0], [0, 0, 0.9], p.muted, 2, 0.9);
    painter.label([0.9, 0, 0], "x", p.warm);
    painter.label([0, 0.9, 0], "y", p.accent);
    painter.label([0, 0, 0.9], "z", p.muted);
    for (const [a, b] of edges) painter.line(corners[a], corners[b], p.ink, 2);
    // Depth-shaded corners: nearer corners draw bigger, because size also divides by z.
    for (const c of corners) {
      const [, , z] = project(cam, c);
      painter.dot(c, clamp(14 / z, 2, 7), p.accent);
    }
    const [sx, sy, z] = project(cam, corners[probe]);
    painter.dot(corners[probe], 5, p.warm, p.warm);
    const c = corners[probe];
    shell.readout.textContent =
      `world  (${num(c[0])}, ${num(c[1])}, ${num(c[2])})\n` +
      `depth  z = ${z.toFixed(2)} m\n` +
      `screen (${sx.toFixed(0)}, ${sy.toFixed(0)}) px`;
  };

  const loop = runLoop(
    shell,
    (w, h) => {
      cam.width = w;
      cam.height = h;
      fit();
    },
    () => {},
    draw
  );
  return loop.destroy;
}

// ---- 2. Forward kinematics ----------------------------------------------------------------

function forwardDemo(root: HTMLElement) {
  const shell = createShell(root, "The six-axis robot arm posed by six joint-angle sliders", "drag to orbit");
  if (!shell) return () => {};
  const cam = createCamera(HERO_AZIMUTH, 0.38, 5.4, heroLook(HERO_AZIMUTH, 0.8));
  const painter = new Painter(shell.ctx, cam, root);
  const q: Joints = [SIDE_Q1 + toRad(15), toRad(35), toRad(-80), 0, toRad(-40), 0];
  let active = -1;

  const names = ["q1 base", "q2 shoulder", "q3 elbow", "q4 forearm roll", "q5 wrist pitch", "q6 tool roll"];
  const ranges: Array<[number, number]> = [[-180, 180], [-30, 120], [-160, 0], [-180, 180], [-120, 120], [-180, 180]];
  names.forEach((label, i) => {
    shell.slider({
      label,
      min: ranges[i][0],
      max: ranges[i][1],
      step: 1,
      value: Math.round((q[i] * 180) / Math.PI),
      format: (v) => `${v}°`,
      onInput: (v) => {
        q[i] = toRad(v);
        active = i;
      }
    });
  });

  let drag: { x: number; az: number } | null = null;
  shell.canvas.addEventListener("pointerdown", (e) => {
    drag = { x: localPoint(shell.canvas, e).x, az: cam.azimuth };
    shell.canvas.setPointerCapture(e.pointerId);
  });
  shell.canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    cam.azimuth = drag.az + (localPoint(shell.canvas, e).x - drag.x) * 0.01;
    aimCamera(cam);
    loop.invalidate();
  });
  shell.canvas.addEventListener("pointerup", () => (drag = null));

  const draw = () => {
    shell.ctx.clearRect(0, 0, cam.width, cam.height);
    painter.palette = readPalette(root);
    painter.grid(1.9);
    const pose = forward(q);
    painter.arm(pose, 0.15, active);
    painter.dot(pose.tip, 4, painter.palette.warm, painter.palette.warm);
    painter.label(pose.tip, "tcp", painter.palette.warm);
    shell.readout.textContent =
      `q  ${q.map((v) => deg(v).padStart(5)).join(" ")}\n` +
      `tcp (${num(pose.tip[0])}, ${num(pose.tip[1])}, ${num(pose.tip[2])}) m`;
  };

  const loop = runLoop(
    shell,
    (w, h) => {
      cam.width = w;
      cam.height = h;
      cam.focal = cam.dist * Math.min((0.94 * w) / 3.4, (0.9 * h) / 2.6);
    },
    () => {},
    draw
  );
  return loop.destroy;
}

// ---- 3. Inverse kinematics ----------------------------------------------------------------

function inverseDemo(root: HTMLElement) {
  const shell = createShell(root, "The robot arm reaching for a target point that follows the pointer on the floor", "move or drag on the floor");
  if (!shell) return () => {};
  const cam = createCamera(HERO_AZIMUTH, 0.42, 5.4, heroLook(HERO_AZIMUTH, 0.7));
  const painter = new Painter(shell.ctx, cam, root);
  const a0 = SIDE_Q1 + toRad(25);
  let target: Vec3 = [Math.cos(a0) * 1.15, 0.3, Math.sin(a0) * 1.15];
  let psi = 0.4;
  let joints = inverse(target, psi);
  let smooth = true;

  const polar = () => ({ angle: Math.atan2(target[2], target[0]), r: Math.hypot(target[0], target[2]) });
  const setPolar = (angle: number, r: number) => {
    target = [Math.cos(angle) * r, target[1], Math.sin(angle) * r];
  };
  const angleSlider = shell.slider({ label: "direction", min: -180, max: 180, step: 1, value: Math.round((polar().angle * 180) / Math.PI), format: (v) => `${v}°`, onInput: (v) => setPolar(toRad(v), polar().r) });
  const reachSlider = shell.slider({ label: "distance", min: 0.1, max: 2.1, step: 0.01, value: Number(polar().r.toFixed(2)), format: (v) => `${v.toFixed(2)} m`, onInput: (v) => setPolar(polar().angle, v) });
  shell.slider({ label: "height", min: 0, max: 1.4, step: 0.01, value: target[1], format: (v) => `${v.toFixed(2)} m`, onInput: (v) => (target = [target[0], v, target[2]]) });
  shell.slider({ label: "tool roll ψ", min: -90, max: 90, step: 1, value: 23, format: (v) => `${v}°`, onInput: (v) => (psi = toRad(v)) });
  const smoothBtn = shell.button("Servo smoothing: on", () => {
    smooth = !smooth;
    smoothBtn.textContent = `Servo smoothing: ${smooth ? "on" : "off"}`;
    smoothBtn.setAttribute("aria-pressed", String(smooth));
  });
  smoothBtn.setAttribute("aria-pressed", "true");

  const syncSliders = () => {
    const { angle, r } = polar();
    angleSlider.set(Math.round((angle * 180) / Math.PI));
    reachSlider.set(Number(r.toFixed(2)));
  };

  // The floor under the pointer: intersect the camera ray with the plane y = 0.
  const floorAt = (e: PointerEvent): Vec3 | null => {
    const { x, y } = localPoint(shell.canvas, e);
    const dir = rayFrom(cam, x, y);
    if (dir[1] > -1e-4) return null;
    const t = -cam.pos[1] / dir[1];
    const p = add(cam.pos, mul(dir, t));
    const r = Math.hypot(p[0], p[2]);
    const k = r > 2.1 ? 2.1 / r : 1;
    return [p[0] * k, target[1], p[2] * k];
  };
  let dragging = false;
  const follow = (e: PointerEvent) => {
    if (e.pointerType === "touch" && !dragging) return;
    const p = floorAt(e);
    if (!p) return;
    target = p;
    syncSliders();
    loop.invalidate();
  };
  shell.canvas.addEventListener("pointerdown", (e) => {
    dragging = true;
    shell.canvas.setPointerCapture(e.pointerId);
    follow(e);
  });
  shell.canvas.addEventListener("pointermove", follow);
  shell.canvas.addEventListener("pointerup", () => (dragging = false));

  const reachable = () => {
    const r = Math.hypot(target[0], target[2]);
    return r >= REACH_MIN && r <= REACH_MAX;
  };

  const step = (dt: number) => {
    const goal = inverse(target, psi);
    const k = smooth ? 1 - Math.exp(-dt * 6) : 1;
    joints = joints.map((q, i) => q + Math.atan2(Math.sin(goal[i] - q), Math.cos(goal[i] - q)) * k) as Joints;
  };

  const draw = () => {
    shell.ctx.clearRect(0, 0, cam.width, cam.height);
    painter.palette = readPalette(root);
    const p = painter.palette;
    painter.grid(2.1);
    painter.ring([0, 0.002, 0], UP, REACH_MIN, p.warm, 0.5, 1, true);
    painter.ring([0, 0.002, 0], UP, REACH_MAX, p.accent, 0.5, 1, true);
    const ok = reachable();
    const color = ok ? p.accent : p.warm;
    painter.line([target[0], 0, target[2]], target, color, 1, 0.5);
    painter.ring([target[0], 0.003, target[2]], UP, 0.08, color, 0.9, 1.5);
    const pose = forward(joints);
    painter.arm(pose);
    painter.dot(target, 5, color, color);
    painter.label(target, ok ? "target" : "out of reach", color);
    const err = len(sub(pose.tip, target));
    shell.readout.textContent =
      `target (${num(target[0])}, ${num(target[1])}, ${num(target[2])})\n` +
      `q1 ${deg(joints[0])}  q2 ${deg(joints[1])}  q3 ${deg(joints[2])}\n` +
      `q4 ${deg(joints[3])}  q5 ${deg(joints[4])}  q6 ${deg(joints[5])}\n` +
      `tip error ${(err * 100).toFixed(1)} cm`;
  };

  const loop = runLoop(
    shell,
    (w, h) => {
      cam.width = w;
      cam.height = h;
      cam.focal = cam.dist * Math.min((0.94 * w) / 3.6, (0.9 * h) / 2.7);
    },
    step,
    draw
  );
  return loop.destroy;
}

// ---- 4. Servo smoothing -------------------------------------------------------------------

function smoothingDemo(root: HTMLElement) {
  const shell = createShell(root, "A target value that jumps, and two followers: one snapping at constant speed, one easing in exponentially", "click to move the target");
  if (!shell) return () => {};
  let width = 0;
  let height = 0;
  let target = 0.75;
  let linear = 0.25;
  let expo = 0.25;
  let speed = 0.8;
  let rate = 6;
  let clock = 0;
  let lastJump = 0;
  // [time, target, rate-limited, exponential]
  const history: Array<[number, number, number, number]> = [];
  const span = 4; // seconds shown
  const palette = () => readPalette(root);

  shell.slider({ label: "exponential k", min: 1, max: 20, step: 0.5, value: rate, format: (v) => `${v.toFixed(1)} /s`, onInput: (v) => (rate = v) });
  shell.slider({ label: "max speed", min: 0.2, max: 3, step: 0.1, value: speed, format: (v) => `${v.toFixed(1)} /s`, onInput: (v) => (speed = v) });
  shell.button("Jump target", () => jump());

  const jump = (to?: number) => {
    target = to ?? (target > 0.5 ? 0.15 + Math.random() * 0.25 : 0.6 + Math.random() * 0.3);
    lastJump = clock;
  };
  shell.canvas.addEventListener("pointerdown", (e) => {
    const { y } = localPoint(shell.canvas, e);
    jump(clamp(1 - (y - 16) / (height - 32), 0.02, 0.98));
    loop.invalidate();
  });

  const step = (dt: number) => {
    clock += dt;
    if (clock - lastJump > 2.2) jump();
    // Rate-limited: move at most `speed * dt` per frame, like the planner's straight-line moves.
    const d = target - linear;
    linear += Math.sign(d) * Math.min(Math.abs(d), speed * dt);
    // Exponential: cover a fixed fraction of the gap per frame, frame-rate independent.
    expo += (target - expo) * (1 - Math.exp(-dt * rate));
    history.push([clock, target, linear, expo]);
    while (history.length && clock - history[0][0] > span) history.shift();
  };

  const draw = () => {
    const { ctx } = shell;
    const p = palette();
    ctx.clearRect(0, 0, width, height);
    const x = (t: number) => width - 70 - ((clock - t) / span) * (width - 90);
    const y = (v: number) => 16 + (1 - v) * (height - 32);
    ctx.strokeStyle = p.line;
    ctx.lineWidth = 1;
    for (const v of [0, 0.25, 0.5, 0.75, 1]) {
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(20, y(v));
      ctx.lineTo(width - 20, y(v));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const series: Array<[number, string, number, number[]]> = [
      [1, p.muted, 1.5, [5, 5]],
      [2, p.warm, 2.5, []],
      [3, p.accent, 2.5, []]
    ];
    for (const [idx, color, w, dash] of series) {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.setLineDash(dash);
      ctx.beginPath();
      history.forEach((h, i) => {
        const px = x(h[0]);
        const py = y(h[idx]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const heads: Array<[number, string, string]> = [
      [target, p.muted, "target"],
      [linear, p.warm, "max speed"],
      [expo, p.accent, "exponential"]
    ];
    for (const [v, color] of heads) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x(clock), y(v), 4, 0, Math.PI * 2);
      ctx.fill();
    }
    shell.readout.textContent = heads.map(([v, , name]) => `${name.padEnd(12)}${v.toFixed(2)}`).join("\n");
  };

  const loop = runLoop(
    shell,
    (w, h) => {
      width = w;
      height = h;
    },
    step,
    draw
  );
  return loop.destroy;
}

// ---- 5. Stacking physics ------------------------------------------------------------------

function physicsDemo(root: HTMLElement) {
  const shell = createShell(root, "Side view of boxes falling under gravity, stacking, and sliding off when dropped off-centre", "click to drop a box");
  if (!shell) return () => {};
  const S = 0.2;
  const HALF = S / 2;
  const FLOOR = 1.0; // half-width of the floor in metres
  let width = 0;
  let height = 0;
  let scale = 1;
  type Box2 = { x: number; y: number; vx: number; vy: number };
  const start = (): Box2[] => [0, 1, 2].map((i) => ({ x: 0, y: HALF + i * S, vx: 0, vy: 0 }));
  let boxes = start();
  let showSupport = true;

  shell.button("Reset", () => {
    boxes = start();
    loop.invalidate();
  });
  const supportBtn = shell.button("Support zones: on", () => {
    showSupport = !showSupport;
    supportBtn.textContent = `Support zones: ${showSupport ? "on" : "off"}`;
    supportBtn.setAttribute("aria-pressed", String(showSupport));
    loop.invalidate();
  });
  supportBtn.setAttribute("aria-pressed", "true");

  const toWorldX = (px: number) => (px - width / 2) / scale;
  const toPx = (x: number, y: number): [number, number] => [width / 2 + x * scale, height - 34 - y * scale];

  shell.canvas.addEventListener("pointerdown", (e) => {
    if (boxes.length >= 12) boxes.shift();
    const { x } = localPoint(shell.canvas, e);
    boxes.push({ x: clamp(toWorldX(x), -FLOOR + HALF, FLOOR - HALF), y: 1.15, vx: 0, vy: 0 });
    loop.invalidate();
  });

  // Same rules as the hero, in one dimension fewer.
  const step = (dt: number) => {
    const sorted = [...boxes].sort((a, b) => a.y - b.y);
    for (const b of sorted) {
      let support = 0;
      for (const o of sorted) {
        if (o !== b && Math.abs(o.x - b.x) < S * 0.55 && o.y < b.y - S * 0.5) support = Math.max(support, o.y + HALF);
      }
      if (b.y - HALF > support + 1e-4 || b.vy > 0) {
        b.vy -= 9.8 * dt;
        b.y += b.vy * dt;
        if (b.y - HALF <= support) {
          b.y = support + HALF;
          b.vy = b.vy < -1.2 ? -b.vy * 0.18 : 0;
        }
      }
      const resting = b.y - HALF <= support + 1e-3;
      b.x += b.vx * dt;
      b.vx *= Math.exp(-dt * (resting ? 7 : 0.4));
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (Math.abs(a.y - b.y) > S * 0.95) continue;
        const d = Math.abs(b.x - a.x);
        if (d >= S * 0.98) continue;
        const dir = b.x >= a.x ? 1 : -1;
        const push = S * 0.98 - d;
        a.x -= (dir * push) / 2;
        b.x += (dir * push) / 2;
        a.vx -= dir * push * 2;
        b.vx += dir * push * 2;
      }
    }
    for (const b of boxes) b.x = clamp(b.x, -FLOOR + HALF, FLOOR - HALF);
  };

  const draw = () => {
    const { ctx } = shell;
    const p = readPalette(root);
    ctx.clearRect(0, 0, width, height);
    const [fx0, fy] = toPx(-FLOOR, 0);
    const [fx1] = toPx(FLOOR, 0);
    ctx.strokeStyle = p.muted;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(fx0, fy);
    ctx.lineTo(fx1, fy);
    ctx.stroke();
    for (const b of boxes) {
      const [x, y] = toPx(b.x - HALF, b.y + HALF);
      ctx.fillStyle = p.surface;
      ctx.fillRect(x, y, S * scale, S * scale);
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = p.warm;
      ctx.fillRect(x, y, S * scale, S * scale);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = p.warm;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.75, y + 0.75, S * scale - 1.5, S * scale - 1.5);
      if (showSupport) {
        // A box on top stays only if its centre lands inside this band.
        const [sx] = toPx(b.x - S * 0.55, 0);
        ctx.fillStyle = p.accent;
        ctx.globalAlpha = 0.5;
        ctx.fillRect(sx, y - 3, S * 1.1 * scale, 2);
        ctx.globalAlpha = 1;
        const [cx, cy] = toPx(b.x, b.y);
        ctx.fillStyle = p.accent;
        ctx.beginPath();
        ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const tallest = Math.round(Math.max(0, ...boxes.map((b) => b.y + HALF)) / S);
    shell.readout.textContent = `boxes ${boxes.length}  tallest stack ${tallest}`;
  };

  const loop = runLoop(
    shell,
    (w, h) => {
      width = w;
      height = h;
      scale = Math.min((w - 32) / (FLOOR * 2), (h - 50) / 1.25);
    },
    step,
    draw
  );
  return loop.destroy;
}

// ---- 6. Motion: workspace, manipulability, trajectories ---------------------------------

const hexRgb = (color: string): [number, number, number] | null => {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** Heat colour for a 0..1 score: red (near a singularity) → warm → accent (well conditioned). */
function heat(t: number, p: Palette) {
  const red: [number, number, number] = [255, 107, 107];
  const warm = hexRgb(p.warm) ?? [242, 196, 109];
  const good = hexRgb(p.accent) ?? [94, 230, 160];
  const mix = (a: number[], b: number[], k: number) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
  const c = t < 0.5 ? mix(red, warm, t / 0.5) : mix(warm, good, (t - 0.5) / 0.5);
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

type Jac = [Vec3, Vec3, Vec3];

/**
 * Positional Jacobian of the wrist centre with respect to q1..q3, by central differences.
 * Column i is how the wrist moves (m/rad) when joint i turns.
 */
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

/** Yoshikawa manipulability for a square Jacobian: |det J|, the volume of the velocity ellipsoid. */
const manipulability = (J: Jac) => Math.abs(dot(J[0], cross(J[1], J[2])));
/** Reference value that maps manipulability to a 0..1 colour: a comfortable mid-reach pose. */
const W_REF = L1 * L2 * 1.1;

type PathName = "circle" | "figure 8" | "reach out" | "over the base" | "spiral";

function motionDemo(root: HTMLElement) {
  const shell = createShell(
    root,
    "The robot arm following a chosen trajectory inside its dome-shaped workspace, with its manipulability ellipsoid at the tool and a trail coloured by manipulability",
    "drag to orbit"
  );
  if (!shell) return () => {};
  const cam = createCamera(HERO_AZIMUTH + 0.25, 0.36, 6.6, [0, 0.72, 0]);
  const painter = new Painter(shell.ctx, cam, root);
  const side = sideOf(HERO_AZIMUTH);
  const ahead: Vec3 = [Math.cos(HERO_AZIMUTH), 0, Math.sin(HERO_AZIMUTH)];
  const at = (r: number, f: number, y: number): Vec3 => add(add(mul(side, r), mul(ahead, f)), [0, y, 0]);
  const TAU = Math.PI * 2;
  const tri = (s: number) => 1 - Math.abs(1 - 2 * s); // 0 → 1 → 0, for there-and-back paths
  const ease = (k: number) => 0.5 - 0.5 * Math.cos(Math.PI * k);

  const paths: Record<PathName, (s: number) => Vec3> = {
    circle: (s) => at(1.05 + 0.42 * Math.cos(TAU * s), 0.42 * Math.sin(TAU * s), 0.45),
    "figure 8": (s) => at(1.0 + 0.5 * Math.sin(TAU * s), 0.12 * Math.sin(TAU * s), 0.75 + 0.32 * Math.sin(2 * TAU * s)),
    "reach out": (s) => {
      // Out to within ~1 mm of full stretch (wrist 1.849 m from the shoulder, limit 1.85 m).
      const k = ease(tri(s));
      return at(0.55 + 1.298 * k, 0, 0.62 - 0.3 * k);
    },
    "over the base": (s) => at(-0.95 + 1.9 * ease(tri(s)), 0.04, 1.0),
    spiral: (s) => at(1.0 + 0.36 * Math.cos(3 * TAU * s), 0.36 * Math.sin(3 * TAU * s), 0.18 + 0.85 * tri(s))
  };

  const PSI = SIDE_Q1 + Math.PI / 2;
  const SAMPLES = 360;
  interface Track {
    points: Vec3[];
    score: number[];
    dist: number[];
    total: number;
  }
  const build = (name: PathName): Track => {
    const points: Vec3[] = [];
    const score: number[] = [];
    const dist: number[] = [];
    let total = 0;
    for (let i = 0; i <= SAMPLES; i++) {
      const pt = paths[name](i / SAMPLES);
      if (i > 0) total += len(sub(pt, points[i - 1]));
      points.push(pt);
      dist.push(total);
      score.push(clamp(manipulability(jacobian(inverse(pt, PSI))) / W_REF, 0, 1));
    }
    return { points, score, dist, total };
  };

  let pathName: PathName = "circle";
  let track = build(pathName);
  let travelled = 0;
  let speed = 0.45;
  let playing = true;
  let showDome = true;
  let showEllipsoid = true;
  let tip = track.points[0];
  let joints = inverse(tip, PSI);
  let jointSpeed = [0, 0, 0, 0, 0, 0];

  /** Point on the track at arc length d, so the tool moves at constant speed on any path. */
  const sampleAt = (d: number) => {
    const x = ((d % track.total) + track.total) % track.total;
    let lo = 0;
    let hi = SAMPLES;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (track.dist[mid] <= x) lo = mid;
      else hi = mid;
    }
    const k = (x - track.dist[lo]) / (track.dist[hi] - track.dist[lo] || 1);
    return add(track.points[lo], mul(sub(track.points[hi], track.points[lo]), k));
  };

  // Path picker: one pressed button at a time.
  const picker = document.createElement("div");
  picker.className = "demo-segment";
  picker.setAttribute("role", "group");
  picker.setAttribute("aria-label", "Trajectory");
  const pathButtons = (Object.keys(paths) as PathName[]).map((name) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = name;
    btn.setAttribute("aria-pressed", String(name === pathName));
    btn.addEventListener("click", () => {
      pathName = name;
      track = build(name);
      travelled = 0;
      pathButtons.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      loop.invalidate();
    });
    picker.append(btn);
    return btn;
  });
  shell.controls.append(picker);
  shell.slider({ label: "tool speed", min: 0.1, max: 1.2, step: 0.05, value: speed, format: (v) => `${v.toFixed(2)} m/s`, onInput: (v) => (speed = v) });
  const toggles = document.createElement("div");
  toggles.className = "demo-toggles";
  shell.controls.append(toggles);
  const toggle = (label: string, onChange: (on: boolean) => void) => {
    const btn = shell.button(label, () => {
      const on = btn.getAttribute("aria-pressed") !== "true";
      btn.setAttribute("aria-pressed", String(on));
      onChange(on);
      loop.invalidate();
    });
    btn.setAttribute("aria-pressed", "true");
    toggles.append(btn);
    return btn;
  };
  toggle("Play", (on) => (playing = on));
  toggle("Workspace", (on) => (showDome = on));
  toggle("Ellipsoid", (on) => (showEllipsoid = on));

  let drag: { x: number; az: number } | null = null;
  shell.canvas.addEventListener("pointerdown", (e) => {
    drag = { x: localPoint(shell.canvas, e).x, az: cam.azimuth };
    shell.canvas.setPointerCapture(e.pointerId);
  });
  shell.canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    cam.azimuth = drag.az + (localPoint(shell.canvas, e).x - drag.x) * 0.01;
    aimCamera(cam);
    loop.invalidate();
  });
  shell.canvas.addEventListener("pointerup", () => (drag = null));

  const step = (dt: number) => {
    if (playing && dt > 0) travelled += speed * dt;
    tip = sampleAt(travelled);
    const next = inverse(tip, PSI);
    jointSpeed = next.map((q, i) => (dt > 0 ? Math.abs(wrapAngle(q - joints[i])) / dt : 0));
    joints = next;
  };

  /** Workspace of the tool tip (tool pointing down): a sphere around the shoulder, cut by the floor. */
  const DOME_C: Vec3 = [0, L0 - TOOL, 0];
  const DOME_R = L1 + L2;
  const drawDome = (front: boolean) => {
    const p = painter.palette;
    const { ctx } = shell;
    const toCam = sub(cam.pos, DOME_C);
    const stroke = (pts: Vec3[], alpha: number) => {
      ctx.strokeStyle = p.accent;
      ctx.lineWidth = 1;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        if (a[1] < 0 || b[1] < 0) continue;
        if (dot(sub(a, DOME_C), toCam) > 0 !== front) continue;
        const [ax, ay] = project(cam, a);
        const [bx, by] = project(cam, b);
        ctx.globalAlpha = alpha * (front ? 1 : 0.5);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    };
    // Parallels
    for (let lat = -0.15; lat < 1.5; lat += 0.22) {
      const y = DOME_C[1] + Math.sin(lat) * DOME_R;
      const r = Math.cos(lat) * DOME_R;
      const pts: Vec3[] = [];
      for (let i = 0; i <= 72; i++) pts.push([Math.cos((i / 72) * TAU) * r, y, Math.sin((i / 72) * TAU) * r]);
      stroke(pts, 0.22);
    }
    // Meridians
    for (let m = 0; m < 12; m++) {
      const a = (m / 12) * TAU;
      const pts: Vec3[] = [];
      for (let i = 0; i <= 48; i++) {
        const lat = -0.3 + (i / 48) * (Math.PI / 2 + 0.3);
        pts.push([Math.cos(a) * Math.cos(lat) * DOME_R, DOME_C[1] + Math.sin(lat) * DOME_R, Math.sin(a) * Math.cos(lat) * DOME_R]);
      }
      stroke(pts, 0.18);
    }
    if (!front) {
      // Where the dome meets the floor: the largest circle the tool can trace on the ground.
      const rFloor = Math.sqrt(Math.max(0, DOME_R * DOME_R - DOME_C[1] * DOME_C[1]));
      painter.ring([0, 0.002, 0], UP, rFloor, p.accent, 0.45, 1.2, true);
    }
  };

  /** Image of the unit joint-speed sphere through J: how fast the tool can move in each direction. */
  const drawEllipsoid = (J: Jac, color: string) => {
    const { ctx } = shell;
    const scale = 0.16;
    for (const [i, j] of [[0, 1], [1, 2], [0, 2]]) {
      ctx.beginPath();
      for (let k = 0; k <= 48; k++) {
        const t = (k / 48) * TAU;
        const v = add(mul(J[i], Math.cos(t) * scale), mul(J[j], Math.sin(t) * scale));
        const [x, y] = project(cam, add(tip, v));
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.globalAlpha = 0.08;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };

  const drawTrail = () => {
    const { ctx } = shell;
    const p = painter.palette;
    // The path's shadow on the floor makes its height readable.
    ctx.setLineDash([3, 5]);
    for (let i = 6; i <= SAMPLES; i += 6) {
      const a = track.points[i - 6];
      const b = track.points[i];
      painter.line([a[0], 0.002, a[2]], [b[0], 0.002, b[2]], p.muted, 1, 0.35);
    }
    ctx.setLineDash([]);
    for (let i = 1; i <= SAMPLES; i++) painter.line(track.points[i - 1], track.points[i], heat(track.score[i], p), 3, 0.85);
  };

  const drawGauges = (w: number) => {
    const { ctx } = shell;
    const p = painter.palette;
    const x0 = 14;
    const y0 = cam.height - 18;
    const barW = 9;
    const maxH = Math.min(54, cam.height * 0.16);
    ctx.font = "10px 'JetBrains Mono', ui-monospace, monospace";
    jointSpeed.forEach((v, i) => {
      const h = clamp(v / 4, 0, 1) * maxH;
      const x = x0 + i * (barW + 6);
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = p.muted;
      ctx.fillRect(x, y0 - maxH, barW, maxH);
      ctx.globalAlpha = 1;
      ctx.fillStyle = v > 3 ? heat(0, p) : p.accent;
      ctx.fillRect(x, y0 - h, barW, h);
      ctx.fillStyle = p.muted;
      ctx.fillText(String(i + 1), x + 1, y0 + 12);
    });
    ctx.fillStyle = p.muted;
    ctx.fillText("joint speed", x0, y0 - maxH - 6);
    const gx = x0 + 6 * (barW + 6) + 16;
    const gw = Math.min(130, cam.width * 0.25);
    const t = clamp(w / W_REF, 0, 1);
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = p.muted;
    ctx.fillRect(gx, y0 - 8, gw, 8);
    ctx.globalAlpha = 1;
    ctx.fillStyle = heat(t, p);
    ctx.fillRect(gx, y0 - 8, gw * t, 8);
    ctx.fillStyle = p.muted;
    ctx.fillText("manipulability", gx, y0 - 14);
  };

  const draw = () => {
    shell.ctx.clearRect(0, 0, cam.width, cam.height);
    painter.palette = readPalette(root);
    const p = painter.palette;
    painter.grid(2.1);
    if (showDome) drawDome(false);
    drawTrail();
    const J = jacobian(joints);
    const w = manipulability(J);
    const color = heat(clamp(w / W_REF, 0, 1), p);
    painter.arm(forward(joints), 0.12);
    if (showEllipsoid) drawEllipsoid(J, color);
    painter.dot(tip, 5, color, color);
    if (showDome) drawDome(true);
    drawGauges(w);
    const share = w / W_REF;
    shell.readout.textContent =
      `path ${pathName}\n` +
      `tcp  (${num(tip[0])}, ${num(tip[1])}, ${num(tip[2])})\n` +
      `w    ${w.toFixed(3)}  ${share < 0.2 ? "near singularity" : share < 0.5 ? "getting stiff" : "comfortable"}`;
  };

  const loop = runLoop(
    shell,
    (w, h) => {
      cam.width = w;
      cam.height = h;
      cam.focal = cam.dist * Math.min((0.96 * w) / 4.4, (0.9 * h) / 3.3);
    },
    step,
    draw
  );
  return loop.destroy;
}

// ---- Mount --------------------------------------------------------------------------------

const demos: Record<string, (root: HTMLElement) => () => void> = {
  "demo-projection": projectionDemo,
  "demo-fk": forwardDemo,
  "demo-ik": inverseDemo,
  "demo-smoothing": smoothingDemo,
  "demo-physics": physicsDemo,
  "demo-motion": motionDemo
};

export function mountRobotDemos(): () => void {
  const cleanups: Array<() => void> = [];
  for (const root of document.querySelectorAll<HTMLElement>(".robot-demo")) {
    if (root.dataset.mounted) continue;
    const name = Object.keys(demos).find((key) => root.classList.contains(key));
    if (!name) continue;
    root.dataset.mounted = "true";
    cleanups.push(demos[name](root));
  }
  return () => cleanups.forEach((fn) => fn());
}
