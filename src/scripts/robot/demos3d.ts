// Interactive 3D figures for the post about the UR5e hero. They use the same model, kinematics
// and work-cell code as the home page (viewer.ts, ur5e.ts, cell.ts).
//
// A post marks a figure with classes (Markdown is sanitized, so no data- attributes):
//   <div class="robot-demo robot-demo3d demo3d-ik"><p>Fallback text without JavaScript.</p></div>
//
// Each figure creates its WebGL context only when it comes near the viewport, shares one
// parsed copy of the GLB with the others, and redraws only when something changed (or while
// it animates and is on screen).

import {
  ArrowHelper,
  AxesHelper,
  BoxGeometry,
  BufferGeometry,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  LineDashedMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  Plane,
  Raycaster,
  RingGeometry,
  SphereGeometry,
  Vector2,
  Vector3
} from "three";
import { Cell, DRIVER_OPEN, S, TCP_OFFSET, type Box } from "./cell";
import {
  DRIVER_RANGE,
  GRIPPER_BASE_Z,
  HOME,
  canReach,
  driverForGap,
  forward,
  gripperLinkage,
  gripperPoints,
  inverse,
  wrapAngle,
  type Joints,
  type Vec3
} from "./ur5e";
import { ARM_LINKS, MODEL_URL, RobotModel, createStage, cssColor, disposeTree, loadRobot, type Stage, type View, type ViewMode } from "./viewer";

const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;
const deg = (r: number, digits = 0) => `${r >= 0 ? "+" : "−"}${Math.abs(toDeg(r)).toFixed(digits)}°`;
const num = (v: number, digits = 3) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(digits)}`;
const v3 = (p: Vec3) => new Vector3(...p);

// ---- Scaffolding ------------------------------------------------------------------------------

interface Slider {
  input: HTMLInputElement;
  set(value: number): void;
}

interface ShellOptions {
  label: string;
  hint: string;
  floorRadius: number;
  shadows?: boolean;
  shadowExtent?: number;
}

/** Canvas, readout and controls for one figure, plus an on-demand render loop. */
class Shell {
  readonly stage: Stage;
  readonly canvas = document.createElement("canvas");
  readonly readout = document.createElement("pre");
  readonly controls = document.createElement("div");
  /** Called before each draw while animating, with the frame time in seconds. */
  tick: ((dt: number) => boolean) | null = null;
  /** Called before each draw (palette is fresh). */
  draw: () => void = () => {};
  private frame = 0;
  private painted = false;
  private animating = false;
  private visible = false;
  private last = 0;
  private readonly cleanups: Array<() => void> = [];

  constructor(readonly root: HTMLElement, options: ShellOptions) {
    root.replaceChildren();
    const stageEl = document.createElement("div");
    stageEl.className = "demo-stage";
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", options.label);
    this.readout.className = "demo-readout";
    const hint = document.createElement("p");
    hint.className = "demo-hint";
    hint.textContent = options.hint;
    stageEl.append(this.canvas, this.readout, hint);
    this.controls.className = "demo-controls";
    root.append(stageEl, this.controls);

    this.stage = createStage(this.canvas, root, options);
    const resize = new ResizeObserver(() => {
      const rect = this.canvas.getBoundingClientRect();
      this.stage.resize(rect.width, rect.height);
      this.invalidate();
    });
    resize.observe(this.canvas);
    const io = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      this.schedule();
    });
    io.observe(this.canvas);
    // Theme switches (toggle or OS) change the palette.
    const theme = new MutationObserver(() => this.invalidate());
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const onScheme = () => this.invalidate();
    scheme.addEventListener("change", onScheme);
    const onVisibility = () => this.schedule();
    document.addEventListener("visibilitychange", onVisibility);
    this.cleanups.push(
      () => resize.disconnect(),
      () => io.disconnect(),
      () => theme.disconnect(),
      () => scheme.removeEventListener("change", onScheme),
      () => document.removeEventListener("visibilitychange", onVisibility)
    );
  }

  /** Redraw once, on the next animation frame. */
  invalidate() {
    if (!this.frame) this.frame = requestAnimationFrame((t) => this.run(t));
  }

  /** Keep calling tick() every frame while on screen, until it returns false. */
  animate() {
    if (reduceMotion()) {
      // Settle instantly instead of animating.
      for (let i = 0; i < 600 && this.tick?.(1 / 60); i++);
      this.invalidate();
      return;
    }
    if (!this.animating) {
      this.animating = true;
      this.last = performance.now();
    }
    this.schedule();
  }

  private schedule() {
    if (this.animating && this.visible && !document.hidden) this.invalidate();
  }

  private run(time: number) {
    this.frame = 0;
    if (this.animating && this.visible && !document.hidden) {
      const dt = Math.min(0.04, (time - this.last) / 1000);
      this.last = time;
      this.animating = this.tick?.(dt) ?? false;
      if (this.animating) this.frame = requestAnimationFrame((t) => this.run(t));
    }
    // Colours on the first draw, then whenever the theme changes.
    if (this.stage.applyPalette() || !this.painted) {
      this.painted = true;
      this.onPalette?.();
    }
    this.draw();
    this.stage.render();
  }

  /** Called when the CSS palette changed (first draw included). */
  onPalette: (() => void) | null = null;

  slider(opts: { label: string; min: number; max: number; step: number; value: number; format: (v: number) => string; onInput: (v: number) => void }): Slider {
    const wrap = document.createElement("label");
    wrap.className = "demo-slider";
    const title = document.createElement("span");
    title.textContent = opts.label;
    const input = document.createElement("input");
    Object.assign(input, { type: "range", min: String(opts.min), max: String(opts.max), step: String(opts.step), value: String(opts.value) });
    const out = document.createElement("output");
    out.textContent = opts.format(opts.value);
    wrap.append(title, input, out);
    this.controls.append(wrap);
    input.addEventListener("input", () => {
      const v = Number(input.value);
      out.textContent = opts.format(v);
      opts.onInput(v);
      this.invalidate();
    });
    return {
      input,
      set(v: number) {
        input.value = String(v);
        out.textContent = opts.format(Number(input.value));
      }
    };
  }

  button(text: string, onClick: () => void, container: HTMLElement = this.controls) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "demo-button";
    button.textContent = text;
    button.addEventListener("click", () => {
      onClick();
      this.invalidate();
    });
    container.append(button);
    return button;
  }

  /** One pressed button at a time. */
  segment<T extends string>(options: T[], value: T, onPick: (v: T) => void) {
    const group = document.createElement("div");
    group.className = "demo-segment";
    group.setAttribute("role", "group");
    const buttons = options.map((option) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = option;
      button.setAttribute("aria-pressed", String(option === value));
      button.addEventListener("click", () => {
        buttons.forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
        onPick(option);
        this.invalidate();
      });
      group.append(button);
      return button;
    });
    this.controls.append(group);
  }

  /** Drag to orbit (horizontal: azimuth, vertical: elevation). Touch keeps vertical scrolling. */
  orbit(view: View, limits: { minElevation: number; maxElevation: number } = { minElevation: 0.05, maxElevation: 1.3 }) {
    let drag: { x: number; y: number; azimuth: number; elevation: number } | null = null;
    this.canvas.style.cursor = "grab";
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, azimuth: view.azimuth, elevation: view.elevation };
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.style.cursor = "grabbing";
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      view.azimuth = drag.azimuth - (e.clientX - drag.x) * 0.008;
      if (e.pointerType !== "touch") {
        view.elevation = Math.min(limits.maxElevation, Math.max(limits.minElevation, drag.elevation + (e.clientY - drag.y) * 0.006));
      }
      this.stage.setView(view);
      this.invalidate();
    };
    const up = () => {
      drag = null;
      this.canvas.style.cursor = "grab";
    };
    this.canvas.addEventListener("pointerdown", down);
    this.canvas.addEventListener("pointermove", move);
    this.canvas.addEventListener("pointerup", up);
    this.canvas.addEventListener("pointercancel", up);
    this.stage.setView(view);
  }

  onDestroy(fn: () => void) {
    this.cleanups.push(fn);
  }

  destroy() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.animating = false;
    for (const fn of this.cleanups) fn();
    this.stage.dispose();
  }
}

/** A robot copy in the shell's scene, freed with it. */
async function addRobot(shell: Shell) {
  const robot = new RobotModel(await loadRobot());
  shell.stage.scene.add(robot.object);
  shell.onDestroy(() => robot.dispose());
  return robot;
}

/** Overlay objects drawn on top of the robot (no depth test), freed with the shell. */
function overlay(shell: Shell, parent: Object3D = shell.stage.scene) {
  const group = new Group();
  group.renderOrder = 10;
  parent.add(group);
  shell.onDestroy(() => disposeTree(group));
  return group;
}

const onTop = <T extends Object3D>(object: T) => {
  object.renderOrder = 10;
  object.traverse((o) => {
    const material = (o as Mesh).material as MeshBasicMaterial | undefined;
    if (material) {
      material.depthTest = false;
      material.transparent = true;
    }
    o.renderOrder = 10;
  });
  return object;
};

const lineOf = (points: number, material: LineBasicMaterial | LineDashedMaterial) => {
  const line = new Line(new BufferGeometry().setAttribute("position", new Float32BufferAttribute(new Float32Array(points * 3), 3)), material);
  line.frustumCulled = false;
  return onTop(line);
};

const setLine = (line: Line, points: Vector3[] | Vec3[]) => {
  const attr = line.geometry.getAttribute("position") as Float32BufferAttribute;
  points.forEach((p, i) => (Array.isArray(p) ? attr.setXYZ(i, p[0], p[1], p[2]) : attr.setXYZ(i, p.x, p.y, p.z)));
  attr.needsUpdate = true;
  if (line.material instanceof LineDashedMaterial) line.computeLineDistances();
};

const dotMesh = (radius: number, material: MeshBasicMaterial) => onTop(new Mesh(new SphereGeometry(radius, 16, 12), material));

/** A comfortable pose with the tool down, used as the starting point of several figures. */
const READY: Joints = inverse([0.32, 0.18, 0.22], 0.35, TCP_OFFSET);

// ---- 1. The model: visual, wireframe, collision -----------------------------------------------

async function modelDemo(root: HTMLElement) {
  const shell = new Shell(root, {
    label: "The UR5e arm with a Robotiq 2F-85 gripper, shown as visual meshes, triangle wireframe or collision geometry",
    hint: "drag to orbit · hover a link",
    floorRadius: 0.7
  });
  const robot = await addRobot(shell);
  robot.setArm(READY);
  robot.setGripper(DRIVER_OPEN);
  robot.object.updateMatrixWorld(true);
  const view: View = { azimuth: -0.75, elevation: 0.4, lookAt: new Vector3(0.1, 0.06, 0.33), radius: 0.5 };
  shell.orbit(view);

  // Joint frames: X red, Y green, Z blue, at every arm link origin.
  const frames = ARM_LINKS.map((name) => {
    const axes = onTop(new AxesHelper(0.07));
    axes.visible = false;
    robot.links.get(name)?.add(axes);
    shell.onDestroy(() => disposeTree(axes));
    return axes;
  });

  let mode: ViewMode = "visual";
  let hovered = "";
  shell.segment<ViewMode>(["visual", "wireframe", "collision"], mode, (m) => {
    mode = m;
    robot.setMode(m);
  });
  const framesButton = shell.button("joint frames: off", () => {
    const on = !frames[0].visible;
    frames.forEach((f) => (f.visible = on));
    framesButton.textContent = `joint frames: ${on ? "on" : "off"}`;
    framesButton.setAttribute("aria-pressed", String(on));
  });
  framesButton.setAttribute("aria-pressed", "false");

  // Hover a mesh: name its body and joint.
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  shell.canvas.addEventListener("pointermove", (e) => {
    if (e.buttons) return;
    const rect = shell.canvas.getBoundingClientRect();
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, shell.stage.camera);
    // Visual meshes only (collision shapes and helpers use other materials).
    const hit = raycaster.intersectObject(robot.object, true).find((h) => h.object instanceof Mesh && h.object.material instanceof MeshStandardMaterial);
    let body: Object3D | null = hit?.object ?? null;
    while (body && !body.userData.joint && body.name !== "base" && body.parent) body = body.parent;
    const joint = body?.userData.joint as { name: string; axis: Vec3 } | undefined;
    const label = body ? `${body.name}${joint ? `  ·  ${joint.name}, axis (${joint.axis.join(" ")})` : "  ·  fixed"}` : "";
    if (label !== hovered) {
      hovered = label;
      shell.invalidate();
    }
  });
  shell.canvas.addEventListener("pointerleave", () => {
    hovered = "";
    shell.invalidate();
  });

  const glbBytes = (performance.getEntriesByName(new URL(MODEL_URL, location.href).href)[0] as PerformanceResourceTiming | undefined)?.decodedBodySize;
  const primitives = [...robot.links.values()].reduce((n, link) => n + ((link.userData.collision as unknown[]) ?? []).length, 0);
  shell.onPalette = () => robot.setAccent(cssColor(shell.stage.palette.accent));
  shell.draw = () => {
    const size = glbBytes ? `${Math.round(glbBytes / 1024)} KiB GLB` : "GLB";
    const line =
      mode === "collision"
        ? `collision  ${primitives} primitives: capsules, cylinders, boxes`
        : `visual     ${robot.triangleCount().toLocaleString("en")} triangles drawn, from a ${size}`;
    shell.readout.textContent = `${line}\nsource     185,489 triangles in 34 MB of OBJ + STL\n${hovered || "hover a link to name it"}`;
  };
  shell.invalidate();
  return shell;
}

// ---- 2. Forward kinematics ------------------------------------------------------------------

async function forwardDemo(root: HTMLElement) {
  const shell = new Shell(root, {
    label: "The UR5e posed by six joint-angle sliders, with the tool frame computed by forward kinematics",
    hint: "drag to orbit",
    floorRadius: 0.9
  });
  const robot = await addRobot(shell);
  robot.setGripper(DRIVER_OPEN);
  const view: View = { azimuth: -0.7, elevation: 0.38, lookAt: new Vector3(0.05, 0.08, 0.32), radius: 0.62 };
  shell.orbit(view);

  const q: Joints = [...READY];
  let active = -1;
  const layer = overlay(shell);
  const tcpAxes = onTop(new AxesHelper(0.09));
  const arrow = new ArrowHelper(new Vector3(0, 0, 1), new Vector3(), 0.2, 0xffffff, 0.035, 0.02);
  onTop(arrow);
  arrow.visible = false;
  layer.add(tcpAxes, arrow);

  const names = ["q1 shoulder pan", "q2 shoulder lift", "q3 elbow", "q4 wrist 1", "q5 wrist 2", "q6 wrist 3"];
  const sliders = names.map((label, i) =>
    shell.slider({
      label,
      min: i === 2 ? -180 : -360,
      max: i === 2 ? 180 : 360,
      step: 1,
      value: Math.round(toDeg(q[i])),
      format: (v) => `${v}°`,
      onInput: (v) => {
        q[i] = toRad(v);
        active = i;
      }
    })
  );
  const toggles = document.createElement("div");
  toggles.className = "demo-toggles";
  shell.controls.append(toggles);
  const setAll = (next: Joints) => {
    next.forEach((v, i) => {
      q[i] = v;
      sliders[i].set(Math.round(toDeg(v)));
    });
    active = -1;
  };
  shell.button("ready pose", () => setAll(READY), toggles);
  shell.button("MuJoCo home", () => setAll(HOME), toggles);
  shell.button("random", () => setAll(q.map((_, i) => (i === 2 ? toRad(-150 + Math.random() * 300) : toRad(-180 + Math.random() * 360))) as Joints), toggles);

  const rotation = new Matrix4();
  shell.onPalette = () => {
    arrow.setColor(cssColor(shell.stage.palette.accent));
  };
  shell.draw = () => {
    robot.setArm(q);
    robot.object.updateMatrixWorld(true);
    // The tool frame from our own forward kinematics, drawn over the meshes posed by three.js:
    // if the two disagreed, the axes would float off the flange.
    const pose = forward(q, TCP_OFFSET);
    const R = pose.flange.R;
    rotation.set(R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, 0, 0, 0, 1);
    tcpAxes.position.set(...pose.tcp);
    tcpAxes.quaternion.setFromRotationMatrix(rotation);
    arrow.visible = active >= 0;
    if (active >= 0) {
      const link = robot.links.get(ARM_LINKS[active]);
      const axis = link ? v3((link.userData.joint as { axis: Vec3 }).axis).transformDirection(link.matrixWorld) : new Vector3(0, 0, 1);
      const origin = link ? new Vector3().setFromMatrixPosition(link.matrixWorld) : new Vector3();
      arrow.position.copy(origin.addScaledVector(axis, -0.1));
      arrow.setDirection(axis);
    }
    const t = pose.tool;
    shell.readout.textContent =
      `tcp   (${num(pose.tcp[0])}, ${num(pose.tcp[1])}, ${num(pose.tcp[2])}) m\n` +
      `tool  (${num(t[0], 2)}, ${num(t[1], 2)}, ${num(t[2], 2)})` +
      (active >= 0 ? `\nturning ${names[active].split(" ")[0]} about the arrow` : "");
  };
  shell.invalidate();
  return shell;
}

// ---- 3. Closed-form inverse kinematics --------------------------------------------------------

async function inverseDemo(root: HTMLElement) {
  const shell = new Shell(root, {
    label: "The UR5e reaching a target that follows the pointer on the floor, with the geometry of the closed-form solution drawn over it",
    hint: "move or drag on the floor",
    floorRadius: 0.95
  });
  const robot = await addRobot(shell);
  robot.setGripper(DRIVER_OPEN);
  const view: View = { azimuth: -0.55, elevation: 0.62, lookAt: new Vector3(0.12, 0.05, 0.2), radius: 0.68 };
  shell.stage.setView(view);

  let target: Vec3 = [0.42, 0.12, 0.12];
  let psi = toRad(20);
  let showGeometry = true;

  shell.slider({ label: "tcp height", min: 0.02, max: 0.6, step: 0.01, value: target[2], format: (v) => `${v.toFixed(2)} m`, onInput: (v) => (target = [target[0], target[1], v]) });
  shell.slider({ label: "finger angle ψ", min: -180, max: 180, step: 1, value: Math.round(toDeg(psi)), format: (v) => `${v}°`, onInput: (v) => (psi = toRad(v)) });
  const geometryButton = shell.button("geometry: on", () => {
    showGeometry = !showGeometry;
    geometryButton.textContent = `geometry: ${showGeometry ? "on" : "off"}`;
    geometryButton.setAttribute("aria-pressed", String(showGeometry));
  });
  geometryButton.setAttribute("aria-pressed", "true");

  // Overlays: target, wrist centre, the planar two-link triangle, the wrist offsets.
  const layer = overlay(shell);
  const accent = new LineBasicMaterial({ transparent: true });
  const warm = new LineBasicMaterial({ transparent: true });
  const dashed = new LineDashedMaterial({ transparent: true, dashSize: 0.015, gapSize: 0.01 });
  const accentFill = new MeshBasicMaterial({ transparent: true });
  const warmFill = new MeshBasicMaterial({ transparent: true });
  const ring = onTop(new Mesh(new RingGeometry(0.022, 0.027, 48), accentFill));
  const drop = lineOf(2, dashed);
  const triangle = lineOf(3, accent);
  const reach = lineOf(2, dashed);
  const offsets = lineOf(3, warm);
  const joints = [0, 1, 2].map(() => dotMesh(0.008, accentFill));
  const wristCentre = dotMesh(0.011, warmFill);
  const tcpDot = dotMesh(0.008, warmFill);
  const geometry = new Group();
  geometry.add(triangle, reach, offsets, wristCentre, ...joints);
  layer.add(ring, drop, tcpDot, geometry);

  // How long one solve takes on this machine (averaged; the figure re-solves on every move).
  const t0 = performance.now();
  for (let i = 0; i < 20000; i++) inverse([0.3 + (i % 7) * 0.05, 0.1, 0.1], i * 0.001, TCP_OFFSET);
  const microseconds = ((performance.now() - t0) / 20000) * 1000;

  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const floor = new Plane(new Vector3(0, 0, 1), 0);
  const hit = new Vector3();
  const aim = (e: PointerEvent) => {
    if (e.pointerType === "touch" && !e.buttons) return;
    const rect = shell.canvas.getBoundingClientRect();
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, shell.stage.camera);
    if (!raycaster.ray.intersectPlane(floor, hit)) return;
    const r = Math.hypot(hit.x, hit.y);
    const k = r > 0.95 ? 0.95 / r : 1;
    target = [hit.x * k, hit.y * k, target[2]];
    shell.invalidate();
  };
  shell.canvas.addEventListener("pointermove", aim);
  shell.canvas.addEventListener("pointerdown", aim);

  shell.onPalette = () => {
    const { accent: a, warm: w } = shell.stage.palette;
    accent.color = cssColor(a);
    dashed.color = cssColor(a);
    accentFill.color = cssColor(a);
    warm.color = cssColor(w);
    warmFill.color = cssColor(w);
  };
  shell.draw = () => {
    const reachable = canReach(target, TCP_OFFSET);
    const q = inverse(target, psi, TCP_OFFSET);
    robot.setArm(q);
    const pose = forward(q, TCP_OFFSET);
    const [, , upper, fore, wrist1, wrist2, wrist3] = pose.links.map((l) => l.p);
    ring.position.set(target[0], target[1], 0.002);
    ring.material = reachable ? accentFill : warmFill;
    setLine(drop, [[target[0], target[1], 0], target]);
    tcpDot.position.set(...pose.tcp);
    geometry.visible = showGeometry;
    setLine(triangle, [upper, fore, wrist1]);
    setLine(reach, [upper, wrist1]);
    setLine(offsets, [wrist1, wrist2, wrist3]);
    [upper, fore, wrist1].forEach((p, i) => joints[i].position.set(...p));
    wristCentre.position.set(...wrist3);
    shell.readout.textContent =
      `q  ${q.map((v) => deg(v).padStart(5)).join(" ")}\n` +
      `target (${num(target[0], 2)}, ${num(target[1], 2)}, ${num(target[2], 2)}) m  ${reachable ? "reachable" : "out of reach, clamped"}\n` +
      `closed form: ${microseconds < 1 ? microseconds.toFixed(2) : microseconds.toFixed(1)} µs per solve`;
  };
  shell.invalidate();
  return shell;
}

// ---- 4. The 2F-85 four-bar linkage ------------------------------------------------------------

async function gripperDemo(root: HTMLElement) {
  const shell = new Shell(root, {
    label: "Close-up of the Robotiq 2F-85 gripper with its four-bar linkage drawn over the meshes",
    hint: "drag to orbit",
    floorRadius: 0.9,
    shadows: false
  });
  const robot = await addRobot(shell);
  robot.setArm(HOME);
  robot.setGripper(0);
  robot.object.updateMatrixWorld(true);
  const gripperBase = robot.links.get("right_driver")?.parent;
  if (!gripperBase) throw new Error("gripper base not found");

  // Look along the linkage's pivot axes (the gripper base X axis), slightly from above.
  const baseMatrix = gripperBase.matrixWorld;
  const xAxis = new Vector3().setFromMatrixColumn(baseMatrix, 0);
  const zAxis = new Vector3().setFromMatrixColumn(baseMatrix, 2);
  const centre = new Vector3().setFromMatrixPosition(baseMatrix).addScaledVector(zAxis, 0.085);
  const view: View = { azimuth: Math.atan2(xAxis.y, xAxis.x), elevation: 0.12, lookAt: centre, radius: 0.1, fov: 26 };
  shell.orbit(view, { minElevation: -0.6, maxElevation: 1.2 });

  // Linkage overlay in the gripper base frame, one loop per finger (the left mirrors Y).
  const layer = overlay(shell, gripperBase);
  const loopMaterial = new LineBasicMaterial({ transparent: true });
  const gapMaterial = new LineDashedMaterial({ transparent: true, dashSize: 0.004, gapSize: 0.003 });
  const pivotFill = new MeshBasicMaterial({ transparent: true });
  const fingers = [1, -1].map((side) => {
    const loop = lineOf(5, loopMaterial);
    const dots = [0, 1, 2, 3].map(() => dotMesh(0.0022, pivotFill));
    layer.add(loop, ...dots);
    return { side, loop, dots };
  });
  const gap = lineOf(2, gapMaterial);
  layer.add(gap);

  // An optional box between the pads: the fingers stop on it.
  const boxMaterial = new MeshStandardMaterial({ roughness: 0.65 });
  const boxEdgeMaterial = new LineBasicMaterial({ transparent: true, opacity: 0.55 });
  const boxGeometry = new BoxGeometry(S, S, S);
  const box = new Mesh(boxGeometry, boxMaterial);
  box.add(new LineSegments(new EdgesGeometry(boxGeometry), boxEdgeMaterial));
  box.position.set(0, 0, gripperLinkage(driverForGap(S)).padCentreZ - GRIPPER_BASE_Z);
  box.visible = false;
  gripperBase.add(box);
  shell.onDestroy(() => disposeTree(box));

  let driver = 0;
  let goal = 0;
  const limit = () => (box.visible ? driverForGap(S) : DRIVER_RANGE[1]);
  const slider = shell.slider({
    label: "driver angle",
    min: 0,
    max: toDeg(DRIVER_RANGE[1]),
    step: 0.5,
    value: 0,
    format: (v) => `${v.toFixed(1)}°`,
    onInput: (v) => {
      driver = goal = Math.min(toRad(v), limit());
      slider.set(toDeg(driver));
    }
  });
  const toggles = document.createElement("div");
  toggles.className = "demo-toggles";
  shell.controls.append(toggles);
  const boxButton = shell.button(
    "grip a 55 mm box",
    () => {
      box.visible = !box.visible;
      boxButton.setAttribute("aria-pressed", String(box.visible));
      goal = box.visible ? driverForGap(S) : 0;
      if (box.visible) driver = 0;
      shell.animate();
    },
    toggles
  );
  boxButton.setAttribute("aria-pressed", "false");

  shell.tick = (dt) => {
    driver += (goal - driver) * (1 - Math.exp(-dt * 6));
    slider.set(toDeg(driver));
    if (Math.abs(goal - driver) < 1e-4) {
      driver = goal;
      return false;
    }
    return true;
  };
  shell.onPalette = () => {
    const { accent, warm } = shell.stage.palette;
    loopMaterial.color = cssColor(accent);
    pivotFill.color = cssColor(accent);
    gapMaterial.color = cssColor(warm);
    boxMaterial.color = cssColor(warm);
    boxEdgeMaterial.color = cssColor(warm).multiplyScalar(0.55);
  };
  shell.draw = () => {
    robot.setGripper(driver);
    const p = gripperPoints(driver);
    const linkage = gripperLinkage(driver);
    for (const { side, loop, dots } of fingers) {
      const pts = [p.driverPivot, p.couplerJoint, p.anchor, p.springPivot].map(([x, y, z]) => [x, y * side, z] as Vec3);
      setLine(loop, [...pts, pts[0]]);
      pts.forEach((pt, i) => dots[i].position.set(...pt));
    }
    setLine(gap, [p.padFace, [0, -p.padFace[1], p.padFace[2]]]);
    shell.readout.textContent =
      `driver ${deg(linkage.driver, 1)}  spring ${deg(linkage.spring, 1)}\n` +
      `coupler ${deg(linkage.coupler, 1)}  follower ${deg(linkage.follower, 1)}\n` +
      `gap ${(linkage.gap * 1000).toFixed(1)} mm${box.visible && Math.abs(driver - goal) < 1e-3 ? "  · holding the box" : ""}`;
  };
  shell.invalidate();
  return shell;
}

// ---- 5. Collision capsules shoving boxes -----------------------------------------------------

/** Arm stretched out level with the boxes (found by a search over the forward kinematics). */
const SWEEP_POSE: Joints = [0, 0.043, 0.02, -3.172, -Math.PI / 2, 0];

async function collisionDemo(root: HTMLElement) {
  const shell = new Shell(root, {
    label: "The UR5e sweeping its arm through towers of boxes; its collision capsules push them over",
    hint: "drag the slider or press sweep",
    floorRadius: 1
  });
  const robot = await addRobot(shell);
  robot.setGripper(DRIVER_OPEN);
  robot.setMode("collision");
  const view: View = { azimuth: 0.35, elevation: 0.7, lookAt: new Vector3(-0.3, 0, 0.05), radius: 0.8 };
  shell.orbit(view);

  // Towers on an arc in front of the arm. Joint 1 at q turns the arm to world angle (pi + q).
  const cell = new Cell(undefined, false);
  const layout: Array<[number, number, number]> = [
    [-55, 0.42, 3],
    [-20, 0.62, 2],
    [15, 0.48, 3],
    [50, 0.66, 2]
  ];
  const resetBoxes = () => {
    cell.boxes.length = 0;
    for (const [angle, radius, levels] of layout) {
      const a = Math.PI + toRad(angle);
      for (let level = 0; level < levels; level++) {
        cell.boxes.push({ p: [Math.cos(a) * radius, Math.sin(a) * radius, S / 2 + level * S], yaw: a, v: [0, 0, 0], held: false });
      }
    }
  };
  resetBoxes();
  const start = cell.boxes.map((b) => [...b.p] as Vec3);

  const boxGeometry = new BoxGeometry(S, S, S);
  const boxEdges = new EdgesGeometry(boxGeometry);
  const boxMaterial = new MeshStandardMaterial({ roughness: 0.65 });
  const boxEdgeMaterial = new LineBasicMaterial({ transparent: true, opacity: 0.55 });
  const boxes = new Group();
  shell.stage.scene.add(boxes);
  shell.onDestroy(() => disposeTree(boxes));
  const meshes = cell.boxes.map(() => {
    const mesh = new Mesh(boxGeometry, boxMaterial);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.add(new LineSegments(boxEdges, boxEdgeMaterial));
    boxes.add(mesh);
    return mesh;
  });

  const q: Joints = [...SWEEP_POSE];
  q[0] = toRad(-100);
  let sweep: { from: number; to: number; t: number } | null = null;
  let contacts = 0;
  const slider = shell.slider({
    label: "q1 shoulder pan",
    min: -110,
    max: 110,
    step: 1,
    value: Math.round(toDeg(q[0])),
    format: (v) => `${v}°`,
    onInput: (v) => {
      q[0] = toRad(v);
      sweep = null;
      shell.animate();
    }
  });
  const toggles = document.createElement("div");
  toggles.className = "demo-toggles";
  shell.controls.append(toggles);
  shell.button(
    "sweep",
    () => {
      const to = q[0] < 0 ? toRad(105) : toRad(-105);
      sweep = { from: q[0], to, t: 0 };
      shell.animate();
    },
    toggles
  );
  shell.button(
    "reset boxes",
    () => {
      resetBoxes();
      shell.animate();
    },
    toggles
  );
  shell.segment<ViewMode>(["visual", "collision"], "collision", (m) => robot.setMode(m));

  /** Physics in small steps, so a fast arm cannot tunnel through a box. */
  const step = (dt: number) => {
    robot.setArm(q);
    robot.object.updateMatrixWorld(true);
    cell.obstacles = robot.worldCapsules();
    contacts = cell.boxes.filter((b: Box) => cell.obstacles.some((c) => nearCapsule(b, c))).length;
    cell.stepPhysics(dt);
  };

  shell.tick = (dt) => {
    if (sweep) {
      sweep.t = Math.min(1, sweep.t + dt / 3.2);
      const s = sweep.t * sweep.t * (3 - 2 * sweep.t);
      q[0] = sweep.from + (sweep.to - sweep.from) * s;
      slider.set(Math.round(toDeg(q[0])));
      if (sweep.t >= 1) sweep = null;
    }
    const substeps = 4;
    for (let i = 0; i < substeps; i++) step(dt / substeps);
    const moving = cell.boxes.some((b) => Math.hypot(...b.v) > 1e-3 || b.p[2] - S / 2 > cell.surfaceAt(b.p, S * 0.55, b) + 1e-4);
    return sweep !== null || moving;
  };

  shell.onPalette = () => {
    const { warm, accent } = shell.stage.palette;
    boxMaterial.color = cssColor(warm);
    boxEdgeMaterial.color = cssColor(warm).multiplyScalar(0.55);
    robot.setAccent(cssColor(accent));
  };
  shell.draw = () => {
    robot.setArm(q);
    cell.boxes.forEach((b, i) => {
      meshes[i].position.set(...b.p);
      meshes[i].rotation.set(0, 0, b.yaw);
    });
    const moved = cell.boxes.filter((b, i) => Math.hypot(b.p[0] - start[i][0], b.p[1] - start[i][1], b.p[2] - start[i][2]) > 0.01).length;
    shell.readout.textContent =
      `q1 ${deg(wrapAngle(q[0]))}   capsules ${cell.obstacles.length || robot.worldCapsules().length}\n` +
      `touching ${contacts}   moved ${moved} of ${cell.boxes.length} boxes`;
  };
  shell.invalidate();
  return shell;
}

/** Whether a box's bounding cylinder overlaps a capsule (for the readout). */
function nearCapsule(b: Box, c: { a: Vec3; b: Vec3; radius: number }) {
  const ab = new Vector3(...c.b).sub(v3(c.a));
  const t = Math.max(0, Math.min(1, new Vector3(...b.p).sub(v3(c.a)).dot(ab) / ab.lengthSq()));
  const q = v3(c.a).addScaledVector(ab, t);
  return Math.hypot(b.p[0] - q.x, b.p[1] - q.y) < c.radius + S / 2 + 0.002 && Math.abs(b.p[2] - q.z) < c.radius + S / 2;
}

// ---- Mounting --------------------------------------------------------------------------------

const demos: Record<string, (root: HTMLElement) => Promise<Shell>> = {
  "demo3d-model": modelDemo,
  "demo3d-fk": forwardDemo,
  "demo3d-ik": inverseDemo,
  "demo3d-gripper": gripperDemo,
  "demo3d-collision": collisionDemo
};

const supportsWebGL = () => {
  try {
    return Boolean(document.createElement("canvas").getContext("webgl2"));
  } catch {
    return false;
  }
};

/** Mount every 3D figure on the page as it approaches the viewport. Returns a teardown. */
export function mountRobotDemos3D(): () => void {
  const roots = [...document.querySelectorAll<HTMLElement>(".robot-demo3d")];
  if (!supportsWebGL()) {
    for (const root of roots) root.querySelector("p")?.append(" (This figure needs WebGL, which is not available here.)");
    return () => {};
  }
  const shells: Shell[] = [];
  let destroyed = false;
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const root = entry.target as HTMLElement;
        io.unobserve(root);
        const name = Object.keys(demos).find((key) => root.classList.contains(key));
        if (!name) continue;
        demos[name](root)
          .then((shell) => (destroyed ? shell.destroy() : shells.push(shell)))
          .catch((error) => {
            console.warn(`robot figure ${name}:`, error);
            root.replaceChildren(Object.assign(document.createElement("p"), { textContent: "This figure could not load the robot model." }));
          });
      }
    },
    { rootMargin: "300px 0px" }
  );
  for (const root of roots) io.observe(root);
  return () => {
    destroyed = true;
    io.disconnect();
    for (const shell of shells) shell.destroy();
  };
}
