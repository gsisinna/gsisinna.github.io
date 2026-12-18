#!/usr/bin/env node
// Build the home page robot model: a UR5e arm with a Robotiq 2F-85 gripper.
//
//   npm run robot-model
//
// Source: MuJoCo Menagerie (pinned commit), which derives both models from the public
// ROS-Industrial URDF descriptions. UR5e is BSD-3-Clause, 2F-85 is BSD-2-Clause; both licence
// texts are copied next to the output.
//
// The script reads each MJCF, keeps the body tree (frames, joint axes), simplifies the visual
// meshes, turns the collision geoms into simple primitives, and writes one meshopt-compressed GLB:
//
//   - one glTF node per body, in the body's frame (MuJoCo convention: Z up, metres);
//     joint bodies carry `extras.joint = { name, axis }`
//   - visual meshes as children of their body, one primitive per material
//   - collision geoms in `extras.collision` of their body: capsules and cylinders as given,
//     collision meshes reduced to their local bounding box
//   - the gripper mounted on the UR5e flange (`attachment_site`)

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { dedup, meshopt, prune } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = join(root, "node_modules", ".cache", "robot-model");
const outDir = join(root, "public", "models");
const outFile = join(outDir, "ur5e-2f85.glb");

const MENAGERIE = "https://raw.githubusercontent.com/google-deepmind/mujoco_menagerie";
const COMMIT = "c78175e250ba36b0c131b8886bdce64eb77bb22a";

// Fraction of triangles kept per visual mesh, and the largest allowed deviation (relative to
// the mesh size). Small meshes are kept whole: they are already cheap.
const KEEP_RATIO = 0.18;
const MAX_ERROR = 0.004;
const MIN_TRIANGLES = 400;
const CREASE_ANGLE = (35 * Math.PI) / 180;

const MODELS = {
  arm: { dir: "universal_robots_ur5e", xml: "ur5e.xml" },
  gripper: { dir: "robotiq_2f85", xml: "2f85.xml" }
};

// ---- Download (cached) -------------------------------------------------------------------

async function fetchFile(path) {
  const local = join(cacheDir, COMMIT, path);
  if (existsSync(local)) return readFileSync(local);
  const response = await fetch(`${MENAGERIE}/${COMMIT}/${path}`);
  if (!response.ok) throw new Error(`GET ${path}: ${response.status} ${response.statusText}`);
  const data = Buffer.from(await response.arrayBuffer());
  mkdirSync(dirname(local), { recursive: true });
  writeFileSync(local, data);
  return data;
}

// ---- Minimal XML (MJCF has no text content we need, no CDATA, no entities) ------------------

function parseXml(text) {
  const rootNode = { tag: "#root", attrs: {}, children: [] };
  const stack = [rootNode];
  const clean = text.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "");
  const tagRe = /<(\/?)([\w:-]+)((?:\s+[\w:-]+\s*=\s*"[^"]*")*)\s*(\/?)>/g;
  for (const match of clean.matchAll(tagRe)) {
    const [, closing, tag, attrText, selfClosing] = match;
    if (closing) {
      const open = stack.pop();
      if (open.tag !== tag) throw new Error(`XML: </${tag}> closes <${open.tag}>`);
      continue;
    }
    const attrs = {};
    for (const [, key, value] of attrText.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) attrs[key] = value;
    const node = { tag, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  if (stack.length !== 1) throw new Error("XML: unclosed tags");
  return rootNode.children[0];
}

const child = (node, tag) => node.children.find((c) => c.tag === tag);
const childrenOf = (node, tag) => node.children.filter((c) => c.tag === tag);
const numbers = (value) => value.trim().split(/\s+/).map(Number);

// ---- MJCF defaults --------------------------------------------------------------------------

/** Map class name -> { tag -> attrs }, with nested classes inheriting from their parents. */
function collectDefaults(mjcf) {
  const classes = { main: {} };
  const visit = (node, name, inherited) => {
    const own = structuredClone(inherited);
    for (const c of node.children) {
      if (c.tag !== "default") own[c.tag] = { ...(own[c.tag] ?? {}), ...c.attrs };
    }
    classes[name] = own;
    for (const c of childrenOf(node, "default")) visit(c, c.attrs.class, own);
  };
  const top = child(mjcf, "default");
  if (top) visit(top, "main", {});
  return classes;
}

function resolve(node, classes, inheritedClass) {
  const cls = node.attrs.class ?? inheritedClass ?? "main";
  const defaults = classes[cls]?.[node.tag] ?? {};
  return { ...defaults, ...node.attrs };
}

// ---- Rotations (MuJoCo quaternions are w x y z) ---------------------------------------------

const normalizeQuat = ([w, x, y, z]) => {
  const n = Math.hypot(w, x, y, z) || 1;
  return [w / n, x / n, y / n, z / n];
};

const quatMul = ([aw, ax, ay, az], [bw, bx, by, bz]) => [
  aw * bw - ax * bx - ay * by - az * bz,
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw
];

const rotate = (q, [x, y, z]) => {
  const [, rx, ry, rz] = quatMul(quatMul(q, [0, x, y, z]), [q[0], -q[1], -q[2], -q[3]]);
  return [rx, ry, rz];
};

/** glTF wants x y z w. */
const toGltfQuat = ([w, x, y, z]) => [x, y, z, w];

const frameOf = (attrs) => ({
  pos: attrs.pos ? numbers(attrs.pos) : [0, 0, 0],
  quat: attrs.quat ? normalizeQuat(numbers(attrs.quat)) : [1, 0, 0, 0]
});

// ---- Mesh files ---------------------------------------------------------------------------

/** Triangle soup (positions only) from an OBJ; faces may be polygons. */
function parseObj(text) {
  const verts = [];
  const tris = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("v ")) verts.push(numbers(line.slice(2)));
    else if (line.startsWith("f ")) {
      const idx = line.slice(2).trim().split(/\s+/).map((token) => {
        const i = parseInt(token.split("/")[0], 10);
        return i < 0 ? verts.length + i : i - 1;
      });
      for (let k = 1; k + 1 < idx.length; k++) tris.push(idx[0], idx[k], idx[k + 1]);
    }
  }
  const out = new Float32Array(tris.length * 3);
  tris.forEach((v, i) => out.set(verts[v], i * 3));
  return out;
}

/** Triangle soup from a binary STL. */
function parseStl(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const count = view.getUint32(80, true);
  if (84 + count * 50 !== buffer.byteLength) throw new Error("only binary STL is supported");
  const out = new Float32Array(count * 9);
  for (let t = 0; t < count; t++) {
    for (let k = 0; k < 9; k++) out[t * 9 + k] = view.getFloat32(84 + t * 50 + 12 + k * 4, true);
  }
  return out;
}

/** Merge identical positions: soup -> indexed. */
function weld(soup) {
  const map = new Map();
  const positions = [];
  const indices = new Uint32Array(soup.length / 3);
  for (let i = 0; i < indices.length; i++) {
    const x = soup[i * 3];
    const y = soup[i * 3 + 1];
    const z = soup[i * 3 + 2];
    const key = `${Math.round(x * 1e6)},${Math.round(y * 1e6)},${Math.round(z * 1e6)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = positions.length / 3;
      map.set(key, id);
      positions.push(x, y, z);
    }
    indices[i] = id;
  }
  return { positions: new Float32Array(positions), indices };
}

/** Drop degenerate triangles (repeated vertex or zero area). */
function dropDegenerate(positions, indices) {
  const kept = [];
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
    if (a === b || b === c || a === c) continue;
    const n = faceNormal(positions, a, b, c, false);
    if (Math.hypot(...n) < 1e-12) continue;
    kept.push(a, b, c);
  }
  return new Uint32Array(kept);
}

function faceNormal(p, a, b, c, normalize = true) {
  const ux = p[b * 3] - p[a * 3];
  const uy = p[b * 3 + 1] - p[a * 3 + 1];
  const uz = p[b * 3 + 2] - p[a * 3 + 2];
  const vx = p[c * 3] - p[a * 3];
  const vy = p[c * 3 + 1] - p[a * 3 + 1];
  const vz = p[c * 3 + 2] - p[a * 3 + 2];
  const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  if (!normalize) return n;
  const l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

/**
 * Normals that stay smooth across curved surfaces but keep hard CAD edges: each corner
 * averages the normals of the faces around its vertex that are within CREASE_ANGLE of its own
 * face, weighted by area. Corners with equal normals are shared again afterwards.
 */
function creasedNormals(positions, indices) {
  const faceCount = indices.length / 3;
  const faceN = [];
  const faceArea = [];
  for (let f = 0; f < faceCount; f++) {
    const raw = faceNormal(positions, indices[f * 3], indices[f * 3 + 1], indices[f * 3 + 2], false);
    const area = Math.hypot(...raw);
    faceArea.push(area);
    faceN.push(raw.map((v) => v / (area || 1)));
  }
  const facesOfVertex = new Map();
  for (let i = 0; i < indices.length; i++) {
    const list = facesOfVertex.get(indices[i]) ?? [];
    list.push(Math.floor(i / 3));
    facesOfVertex.set(indices[i], list);
  }
  const cosLimit = Math.cos(CREASE_ANGLE);
  const outPos = [];
  const outNrm = [];
  const outIdx = new Uint32Array(indices.length);
  const seen = new Map();
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    const own = faceN[Math.floor(i / 3)];
    const sum = [0, 0, 0];
    for (const f of facesOfVertex.get(v)) {
      const n = faceN[f];
      if (n[0] * own[0] + n[1] * own[1] + n[2] * own[2] < cosLimit) continue;
      sum[0] += n[0] * faceArea[f];
      sum[1] += n[1] * faceArea[f];
      sum[2] += n[2] * faceArea[f];
    }
    const l = Math.hypot(...sum) || 1;
    const n = sum.map((c) => c / l);
    const key = `${v}|${n.map((c) => Math.round(c * 1000)).join(",")}`;
    let id = seen.get(key);
    if (id === undefined) {
      id = outPos.length / 3;
      seen.set(key, id);
      outPos.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
      outNrm.push(...n);
    }
    outIdx[i] = id;
  }
  return { positions: new Float32Array(outPos), normals: new Float32Array(outNrm), indices: outIdx };
}

function simplify(positions, indices) {
  const triangles = indices.length / 3;
  if (triangles <= MIN_TRIANGLES) return indices;
  const target = Math.max(MIN_TRIANGLES, Math.round(triangles * KEEP_RATIO)) * 3;
  const [result] = MeshoptSimplifier.simplify(indices, positions, 3, target, MAX_ERROR, ["LockBorder"]);
  return result;
}

function bounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], positions[i + k]);
      max[k] = Math.max(max[k], positions[i + k]);
    }
  }
  return { min, max };
}

// ---- Model loading ------------------------------------------------------------------------

async function loadModel({ dir, xml }) {
  const mjcf = parseXml((await fetchFile(`${dir}/${xml}`)).toString("utf8"));
  const classes = collectDefaults(mjcf);
  const compiler = child(mjcf, "compiler")?.attrs ?? {};
  const meshDir = compiler.meshdir ?? ".";
  const asset = child(mjcf, "asset");

  const materials = {};
  for (const m of childrenOf(asset, "material")) materials[m.attrs.name] = numbers(m.attrs.rgba ?? "0.6 0.6 0.6 1");

  const meshes = {};
  for (const m of childrenOf(asset, "mesh")) {
    const attrs = resolve(m, classes);
    const name = attrs.name ?? attrs.file.replace(/\.\w+$/, "");
    const scale = attrs.scale ? numbers(attrs.scale) : [1, 1, 1];
    const data = await fetchFile(`${dir}/${meshDir}/${attrs.file}`);
    const soup = attrs.file.endsWith(".stl") ? parseStl(data) : parseObj(data.toString("utf8"));
    for (let i = 0; i < soup.length; i++) soup[i] *= scale[i % 3];
    meshes[name] = soup;
  }

  const license = (await fetchFile(`${dir}/LICENSE`)).toString("utf8");
  return { mjcf, classes, materials, meshes, license };
}

// ---- glTF building --------------------------------------------------------------------------

async function build() {
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;

  const arm = await loadModel(MODELS.arm);
  const gripper = await loadModel(MODELS.gripper);

  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene("robot");
  const materialCache = new Map();
  const stats = { input: 0, output: 0 };

  const materialFor = (name, rgba) => {
    const key = `${name}:${rgba.join(",")}`;
    if (!materialCache.has(key)) {
      materialCache.set(
        key,
        doc
          .createMaterial(name)
          .setBaseColorFactor([rgba[0], rgba[1], rgba[2], rgba[3] ?? 1])
          .setRoughnessFactor(name === "metal" ? 0.4 : 0.55)
          .setMetallicFactor(name === "metal" ? 0.6 : 0.05)
      );
    }
    return materialCache.get(key);
  };

  const meshCache = new Map();
  const primitiveFor = (model, meshName) => {
    if (meshCache.has(meshName)) return meshCache.get(meshName);
    const soup = model.meshes[meshName];
    const welded = weld(soup);
    const clean = dropDegenerate(welded.positions, welded.indices);
    const reduced = simplify(welded.positions, clean);
    const shaded = creasedNormals(welded.positions, reduced);
    stats.input += soup.length / 9;
    stats.output += shaded.indices.length / 3;
    const prim = doc
      .createPrimitive()
      .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(shaded.positions).setBuffer(buffer))
      .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(shaded.normals).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType("SCALAR").setArray(shaded.indices).setBuffer(buffer));
    meshCache.set(meshName, prim);
    return prim;
  };

  /** Collision geom -> plain primitive description in the body frame. */
  const collisionOf = (model, attrs) => {
    const { pos, quat } = frameOf(attrs);
    const size = attrs.size ? numbers(attrs.size) : [];
    const type = attrs.type ?? "sphere";
    if (type === "capsule" || type === "cylinder") {
      // MuJoCo: size = radius, half-length along the geom's local Z.
      const half = rotate(quat, [0, 0, size[1]]);
      return {
        type,
        radius: size[0],
        from: pos.map((p, i) => p - half[i]),
        to: pos.map((p, i) => p + half[i])
      };
    }
    if (type === "box") return { type, pos, quat: toGltfQuat(quat), half: size };
    if (type === "mesh") {
      const { min, max } = bounds(model.meshes[attrs.mesh]);
      const centre = min.map((v, i) => (v + max[i]) / 2);
      return {
        type: "box",
        pos: rotate(quat, centre).map((v, i) => v + pos[i]),
        quat: toGltfQuat(quat),
        half: max.map((v, i) => (v - min[i]) / 2)
      };
    }
    throw new Error(`unsupported collision geom: ${type}`);
  };

  const isVisual = (attrs) => attrs.contype === "0" && attrs.conaffinity === "0";

  /** MJCF body -> glTF node (recursively). `mounts` attaches extra subtrees at named sites. */
  const addBody = (model, body, parentClass, mounts) => {
    const cls = body.attrs.childclass ?? parentClass;
    const { pos, quat } = frameOf(body.attrs);
    const node = doc.createNode(body.attrs.name).setTranslation(pos).setRotation(toGltfQuat(quat));
    const extras = {};

    const joint = child(body, "joint");
    if (joint) {
      const attrs = resolve(joint, model.classes, cls);
      extras.joint = { name: attrs.name, axis: numbers(attrs.axis ?? "0 0 1") };
      // Pivot in the body frame, when the joint is not at the body origin (2F-85 followers).
      if (attrs.pos && numbers(attrs.pos).some((v) => v !== 0)) extras.joint.pos = numbers(attrs.pos);
      if (attrs.range) extras.joint.range = numbers(attrs.range);
    }

    const visualGroups = new Map();
    const collision = [];
    for (const geom of childrenOf(body, "geom")) {
      const attrs = resolve(geom, model.classes, cls);
      if (isVisual(attrs)) {
        if (attrs.type !== "mesh") continue;
        const matName = attrs.material ?? "default";
        const rgba = attrs.rgba ? numbers(attrs.rgba) : (model.materials[matName] ?? [0.6, 0.6, 0.6, 1]);
        const { pos: gp, quat: gq } = frameOf(attrs);
        const key = `${gp.join()}|${gq.join()}`;
        const group = visualGroups.get(key) ?? { pos: gp, quat: gq, prims: [] };
        group.prims.push(primitiveFor(model, attrs.mesh).clone().setMaterial(materialFor(matName, rgba)));
        visualGroups.set(key, group);
      } else {
        collision.push(collisionOf(model, attrs));
      }
    }
    for (const group of visualGroups.values()) {
      const mesh = doc.createMesh(`${body.attrs.name}_visual`);
      for (const prim of group.prims) mesh.addPrimitive(prim);
      // Always a child node: quantization rewrites the transform of mesh nodes, and the body
      // node's transform is the joint frame.
      node.addChild(doc.createNode(`${body.attrs.name}_visual`).setMesh(mesh).setTranslation(group.pos).setRotation(toGltfQuat(group.quat)));
    }
    if (collision.length) extras.collision = collision;
    if (Object.keys(extras).length) node.setExtras(extras);

    for (const site of childrenOf(body, "site")) {
      const mount = mounts?.[site.attrs.name];
      if (!mount) continue;
      const { pos: sp, quat: sq } = frameOf(site.attrs);
      const siteNode = doc.createNode(site.attrs.name).setTranslation(sp).setRotation(toGltfQuat(sq));
      for (const sub of mount()) siteNode.addChild(sub);
      node.addChild(siteNode);
    }
    for (const sub of childrenOf(body, "body")) node.addChild(addBody(model, sub, cls, mounts));
    return node;
  };

  const gripperRoots = () =>
    childrenOf(child(gripper.mjcf, "worldbody"), "body").map((b) => addBody(gripper, b, undefined, undefined));
  for (const body of childrenOf(child(arm.mjcf, "worldbody"), "body")) {
    scene.addChild(addBody(arm, body, undefined, { attachment_site: gripperRoots }));
  }

  // Tool centre point: the gripper's pinch site, expressed in the flange (attachment) frame.
  const pinch = findSite(child(gripper.mjcf, "worldbody"), "pinch");
  scene.setExtras({
    source: `${MENAGERIE}/${COMMIT}`,
    models: ["universal_robots_ur5e (BSD-3-Clause)", "robotiq_2f85 (BSD-2-Clause)"],
    pinch
  });

  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await doc.transform(dedup(), prune({ keepExtras: true }), meshopt({ encoder: MeshoptEncoder, level: "high" }));

  const io = new NodeIO().registerExtensions([KHRMeshQuantization, EXTMeshoptCompression]).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
  const glb = await io.writeBinary(doc);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(outFile, glb);
  writeFileSync(
    join(outDir, "ur5e-2f85.LICENSE.txt"),
    `ur5e-2f85.glb is generated by scripts/robot-model.mjs from MuJoCo Menagerie\n` +
      `(${MENAGERIE}/${COMMIT}), derived from the ROS-Industrial URDF descriptions.\n\n` +
      `==== universal_robots_ur5e (BSD-3-Clause) ====\n\n${arm.license}\n\n` +
      `==== robotiq_2f85 (BSD-2-Clause) ====\n\n${gripper.license}\n`
  );
  const hash = createHash("sha256").update(glb).digest("hex").slice(0, 12);
  console.log(
    `ur5e-2f85.glb: ${(glb.byteLength / 1024).toFixed(0)} KiB, ` +
      `${stats.output.toLocaleString()} of ${stats.input.toLocaleString()} triangles, sha256 ${hash}`
  );
}

/** Position of a site, accumulated through the body frames from the model root. */
function findSite(node, name, frame = { pos: [0, 0, 0], quat: [1, 0, 0, 0] }) {
  for (const site of childrenOf(node, "site")) {
    if (site.attrs.name !== name) continue;
    const local = frameOf(site.attrs).pos;
    return rotate(frame.quat, local).map((v, i) => v + frame.pos[i]);
  }
  for (const body of childrenOf(node, "body")) {
    const { pos, quat } = frameOf(body.attrs);
    const next = {
      pos: rotate(frame.quat, pos).map((v, i) => v + frame.pos[i]),
      quat: quatMul(frame.quat, quat)
    };
    const found = findSite(body, name, next);
    if (found) return found;
  }
  return null;
}

build().catch((error) => {
  console.error(error);
  process.exit(1);
});
