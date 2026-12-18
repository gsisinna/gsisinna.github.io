// Shared three.js plumbing for the UR5e scenes: the home page hero (scene3d.ts) and the
// interactive figures in its post (demos3d.ts).
//
// - createStage(): renderer, lights, shadow-catching floor with a fading grid, orbit camera.
// - loadRobot(): the GLB from scripts/robot-model.mjs, fetched and parsed once per page.
// - RobotModel: one posable copy of it, with joint bindings, the gripper linkage, and
//   visual / wireframe / collision views.

import {
  ACESFilmicToneMapping,
  BoxGeometry,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  EdgesGeometry,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PCFShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  Quaternion,
  Scene,
  ShaderMaterial,
  ShadowMaterial,
  Vector3,
  WebGLRenderer,
  type Material
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { readPalette, type Palette } from "../robot-arm";
import type { Capsule } from "./cell";
import { gripperLinkage, type Joints, type Vec3 } from "./ur5e";

export const MODEL_URL = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/models/ur5e-2f85.glb`;

export const ARM_JOINTS = ["shoulder_pan_joint", "shoulder_lift_joint", "elbow_joint", "wrist_1_joint", "wrist_2_joint", "wrist_3_joint"];
export const ARM_LINKS = ["shoulder_link", "upper_arm_link", "forearm_link", "wrist_1_link", "wrist_2_link", "wrist_3_link"];

/** Any CSS colour (hex, rgb(), named, ...) as a three.js colour, via the 2D canvas parser. */
export const cssColor = (() => {
  let ctx: CanvasRenderingContext2D | null | undefined;
  return (css: string, out = new Color()) => {
    ctx ??= document.createElement("canvas").getContext("2d");
    if (!ctx) return out.set("#888888");
    ctx.fillStyle = "#888888";
    ctx.fillStyle = css;
    const value = String(ctx.fillStyle);
    const rgb = value.match(/rgba?\(([^)]+)\)/);
    if (rgb) {
      const [r, g, b] = rgb[1].split(",").map((v) => parseFloat(v) / 255);
      return out.setRGB(r, g, b, "srgb");
    }
    return out.setStyle(value, "srgb");
  };
})();

/** Free every geometry and material under `root`. */
export function disposeTree(root: Object3D) {
  root.traverse((object) => {
    const drawable = object as Partial<Mesh>;
    drawable.geometry?.dispose();
    const material = drawable.material;
    for (const m of Array.isArray(material) ? material : material ? [material] : []) m.dispose();
  });
}

// ---- Stage --------------------------------------------------------------------------------

export interface View {
  azimuth: number;
  elevation: number;
  lookAt: Vector3;
  /** Radius of the sphere around `lookAt` that must fit in the frame. */
  radius: number;
  fov?: number;
}

export interface StageOptions {
  floorRadius: number;
  shadows?: boolean;
  /** Tighter shadow camera for close-ups (half-size of its square, metres). */
  shadowExtent?: number;
}

export interface Stage {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  palette: Palette;
  /** Re-read the CSS palette (theme switch). Returns true when it changed. */
  applyPalette(): boolean;
  resize(width: number, height: number): void;
  setView(view: View): void;
  render(): void;
  /** Frees the renderer, floor and environment; objects added by the caller are theirs to free. */
  dispose(): void;
}

const GRID_VERTEX = /* glsl */ `
  varying vec2 vXY;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vXY = world.xy;
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;

const GRID_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uRadius;
  uniform float uOpacity;
  varying vec2 vXY;
  float gridLine(vec2 p, float spacing) {
    vec2 q = p / spacing;
    vec2 d = abs(fract(q - 0.5) - 0.5) / fwidth(q);
    return 1.0 - min(min(d.x, d.y), 1.0);
  }
  void main() {
    float r = length(vXY) / uRadius;
    float fade = clamp(1.0 - r * r, 0.0, 1.0);
    float line = max(gridLine(vXY, 0.1) * 0.45, gridLine(vXY, 0.5));
    gl_FragColor = vec4(uColor, line * fade * uOpacity);
    #include <colorspace_fragment>
  }`;

/** Renderer, lights and floor for one canvas; `root` is where the CSS palette is read. */
export function createStage(canvas: HTMLCanvasElement, root: HTMLElement, options: StageOptions): Stage {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = ACESFilmicToneMapping;
  const shadows = options.shadows ?? true;
  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = environment;
  scene.environmentIntensity = 0.55;
  scene.add(new HemisphereLight(0xffffff, 0x404040, 0.6));

  const sun = new DirectionalLight(0xffffff, 2.2);
  sun.position.set(0.9, -0.6, 2.2);
  sun.target.position.set(0.25, 0, 0);
  if (shadows) {
    const extent = options.shadowExtent ?? 1;
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, near: 0.5, far: 4 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.01;
    sun.shadow.radius = 4;
  }
  scene.add(sun, sun.target);

  const shadowFloor = new Mesh(new CircleGeometry(options.floorRadius + 0.3, 64), new ShadowMaterial({ opacity: 0.3 }));
  shadowFloor.receiveShadow = true;
  const gridMaterial = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uColor: { value: new Color() }, uRadius: { value: options.floorRadius }, uOpacity: { value: 0.55 } },
    vertexShader: GRID_VERTEX,
    fragmentShader: GRID_FRAGMENT
  });
  const grid = new Mesh(new CircleGeometry(options.floorRadius + 0.1, 64), gridMaterial);
  grid.position.z = 0.0005;
  scene.add(shadowFloor, grid);

  const camera = new PerspectiveCamera(30, 1, 0.02, 20);
  camera.up.set(0, 0, 1);
  let view: View | null = null;

  const placeCamera = () => {
    if (!view) return;
    camera.fov = view.fov ?? 30;
    const vertical = (camera.fov * Math.PI) / 180 / 2;
    const horizontal = Math.atan(Math.tan(vertical) * camera.aspect);
    const distance = view.radius / Math.sin(Math.min(vertical, horizontal));
    const { azimuth: a, elevation: e } = view;
    camera.position.set(Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)).multiplyScalar(distance).add(view.lookAt);
    camera.lookAt(view.lookAt);
    camera.updateProjectionMatrix();
  };

  let paletteKey = "";
  const stage: Stage = {
    renderer,
    scene,
    camera,
    palette: readPalette(root),
    applyPalette() {
      stage.palette = readPalette(root);
      const key = Object.values(stage.palette).join("|");
      if (key === paletteKey) return false;
      paletteKey = key;
      gridMaterial.uniforms.uColor.value = cssColor(stage.palette.muted);
      return true;
    },
    resize(width, height) {
      if (width === 0 || height === 0) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      placeCamera();
    },
    setView(next) {
      view = next;
      placeCamera();
    },
    render() {
      renderer.render(scene, camera);
    },
    dispose() {
      // Only what the stage created: callers own (and dispose) what they add to the scene.
      disposeTree(shadowFloor);
      disposeTree(grid);
      environment.dispose();
      pmrem.dispose();
      renderer.dispose();
    }
  };
  stage.applyPalette();
  return stage;
}

// ---- Robot model ----------------------------------------------------------------------------

const templates = new Map<string, Promise<Object3D>>();

/** Fetch and parse the robot GLB once per page; every caller gets the same template. */
export function loadRobot(url = MODEL_URL): Promise<Object3D> {
  let template = templates.get(url);
  if (!template) {
    template = new GLTFLoader()
      .setMeshoptDecoder(MeshoptDecoder)
      .loadAsync(url)
      .then((gltf) => gltf.scene);
    template.catch(() => templates.delete(url));
    templates.set(url, template);
  }
  return template;
}

interface JointBinding {
  object: Object3D;
  axis: Vector3;
  rest: Quaternion;
  restPosition: Vector3;
  pivot?: Vector3;
}

type CollisionGeom =
  | { type: "capsule" | "cylinder"; radius: number; from: Vec3; to: Vec3 }
  | { type: "box"; pos: Vec3; quat: [number, number, number, number]; half: Vec3 };

export type ViewMode = "visual" | "wireframe" | "collision";

const scratch = { a: new Vector3(), b: new Vector3(), q: new Quaternion() };

/** A posable copy of the robot template, with its own materials. */
export class RobotModel {
  readonly object: Object3D;
  readonly links = new Map<string, Object3D>();
  private readonly joints = new Map<string, JointBinding>();
  private readonly materials: MeshStandardMaterial[] = [];
  private readonly visuals: Mesh[] = [];
  private readonly collisionShapes: Object3D[] = [];
  private readonly capsules: { object: Object3D; from: Vector3; to: Vector3; radius: number }[] = [];
  private readonly wireframes: LineSegments[] = [];
  readonly collisionMaterial = new MeshBasicMaterial({ transparent: true, opacity: 0.35, depthWrite: false });
  readonly collisionEdgeMaterial = new LineBasicMaterial({ transparent: true, opacity: 0.8 });
  readonly wireMaterial = new LineBasicMaterial({ transparent: true, opacity: 0.55 });
  mode: ViewMode = "visual";

  constructor(template: Object3D) {
    this.object = template.clone(true);
    // Own materials, so view modes and highlights do not leak into other copies.
    const copies = new Map<Material, MeshStandardMaterial>();
    this.object.traverse((object) => {
      if (object.userData.joint || object.userData.collision) this.links.set(object.name, object);
      this.bindJoint(object);
      if (object instanceof Mesh) {
        const source = object.material as MeshStandardMaterial;
        let copy = copies.get(source);
        if (!copy) {
          copy = source.clone();
          copies.set(source, copy);
          this.materials.push(copy);
        }
        object.material = copy;
        object.castShadow = true;
        object.receiveShadow = true;
        this.visuals.push(object);
      }
    });
    for (const [, link] of this.links) this.addCollisionShapes(link);
    const missing = ARM_JOINTS.filter((name) => !this.joints.has(name));
    if (missing.length) throw new Error(`robot model lacks joints: ${missing.join(", ")}`);
  }

  private bindJoint(object: Object3D) {
    const spec = object.userData.joint as { name: string; axis: Vec3; pos?: Vec3 } | undefined;
    if (!spec) return;
    this.joints.set(spec.name, {
      object,
      axis: new Vector3(...spec.axis).normalize(),
      rest: object.quaternion.clone(),
      restPosition: object.position.clone(),
      pivot: spec.pos ? new Vector3(...spec.pos) : undefined
    });
  }

  /** Collision geoms as translucent shapes in their body frame (hidden until asked for). */
  private addCollisionShapes(link: Object3D) {
    const geoms = (link.userData.collision ?? []) as CollisionGeom[];
    for (const geom of geoms) {
      let mesh: Mesh;
      if (geom.type === "box") {
        mesh = new Mesh(new BoxGeometry(geom.half[0] * 2, geom.half[1] * 2, geom.half[2] * 2), this.collisionMaterial);
        mesh.position.set(...geom.pos);
        mesh.quaternion.set(...geom.quat);
      } else {
        const from = new Vector3(...geom.from);
        const to = new Vector3(...geom.to);
        const span = from.distanceTo(to);
        mesh = new Mesh(
          geom.type === "capsule" ? new CapsuleGeometry(geom.radius, span, 6, 16) : new CylinderGeometry(geom.radius, geom.radius, span, 20),
          this.collisionMaterial
        );
        mesh.position.copy(from).add(to).multiplyScalar(0.5);
        // three.js capsules and cylinders run along Y.
        mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), to.clone().sub(from).normalize());
        if (ARM_LINKS.includes(link.name)) this.capsules.push({ object: link, from, to, radius: geom.radius });
      }
      mesh.add(new LineSegments(new EdgesGeometry(mesh.geometry, 30), this.collisionEdgeMaterial));
      mesh.visible = false;
      link.add(mesh);
      this.collisionShapes.push(mesh);
    }
  }

  /** Rotate a body about its joint axis (through the joint pivot, when it has one). */
  setJoint(name: string, angle: number) {
    const joint = this.joints.get(name);
    if (!joint) return;
    const turn = scratch.q.setFromAxisAngle(joint.axis, angle);
    joint.object.quaternion.copy(joint.rest).multiply(turn);
    if (joint.pivot) {
      // position = rest + R_rest (pivot - R_joint pivot)
      const offset = scratch.a.copy(joint.pivot).sub(scratch.b.copy(joint.pivot).applyQuaternion(turn)).applyQuaternion(joint.rest);
      joint.object.position.copy(joint.restPosition).add(offset);
    }
  }

  setArm(q: Joints) {
    q.forEach((angle, i) => this.setJoint(ARM_JOINTS[i], angle));
  }

  /** Drive both fingers through the four-bar linkage. */
  setGripper(driver: number) {
    const linkage = gripperLinkage(driver);
    for (const side of ["left", "right"]) {
      this.setJoint(`${side}_driver_joint`, linkage.driver);
      this.setJoint(`${side}_coupler_joint`, linkage.coupler);
      this.setJoint(`${side}_spring_link_joint`, linkage.spring);
      this.setJoint(`${side}_follower_joint`, linkage.follower);
    }
  }

  /** Visual meshes, their triangle edges, or translucent meshes with the collision geoms. */
  setMode(mode: ViewMode) {
    this.mode = mode;
    if (mode === "wireframe" && this.wireframes.length === 0) {
      for (const mesh of this.visuals) {
        const lines = new LineSegments(new EdgesGeometry(mesh.geometry, 1), this.wireMaterial);
        lines.visible = false;
        mesh.add(lines);
        this.wireframes.push(lines);
      }
    }
    const ghost = mode !== "visual";
    for (const material of this.materials) {
      material.transparent = ghost;
      material.opacity = mode === "wireframe" ? 0.08 : ghost ? 0.18 : 1;
      material.depthWrite = !ghost;
      material.needsUpdate = true;
    }
    for (const lines of this.wireframes) lines.visible = mode === "wireframe";
    for (const shape of this.collisionShapes) shape.visible = mode === "collision";
  }

  /** Tint the materials (collision shapes, wireframe edges) with the page accent. */
  setAccent(color: Color) {
    this.collisionMaterial.color.copy(color);
    this.collisionEdgeMaterial.color.copy(color);
    this.wireMaterial.color.copy(color);
  }

  /** World-space arm capsules (call after updateMatrixWorld). */
  worldCapsules(): Capsule[] {
    return this.capsules.map(({ object, from, to, radius }) => {
      const a = scratch.a.copy(from).applyMatrix4(object.matrixWorld);
      const b = scratch.b.copy(to).applyMatrix4(object.matrixWorld);
      return { a: [a.x, a.y, a.z], b: [b.x, b.y, b.z], radius };
    });
  }

  /** Triangles in the visual meshes. */
  triangleCount() {
    return this.visuals.reduce((sum, mesh) => sum + (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.getAttribute("position").count) / 3, 0);
  }

  dispose() {
    // Geometry is shared with the template; only this copy's materials and helpers are freed.
    for (const material of this.materials) material.dispose();
    for (const shape of this.collisionShapes) disposeTree(shape);
    for (const lines of this.wireframes) lines.geometry.dispose();
    this.collisionMaterial.dispose();
    this.collisionEdgeMaterial.dispose();
    this.wireMaterial.dispose();
  }
}
