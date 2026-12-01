// Generates the post cover illustrations (public/images/covers/<slug>.svg) and the
// in-post diagrams and charts (public/images/figures/<name>.svg).
//
//   npm run covers
//
// Everything is drawn in the site's dark terminal palette so covers look consistent in
// lists, on post pages and in related-post cards. Covers are 16:9 and keep their subject in
// the centre, because list thumbnails crop them to 16:10 (and 16:8 on mobile).

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const coverDir = join(root, "public/images/covers");
const figureDir = join(root, "public/images/figures");

const C = {
  bg: "#0b0d0f",
  surface: "#111417",
  surface2: "#161a1e",
  line: "#22282d",
  lineStrong: "#323a40",
  ink: "#d9dfdb",
  inkStrong: "#f2f5f3",
  muted: "#8e9993",
  faint: "#5f6964",
  accent: "#5ee6a0",
  warm: "#f2c46d",
  blue: "#6cb6ff",
  violet: "#c39bff",
  red: "#ff7b72",
  orange: "#f0883e"
};

const MONO = "'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
const SANS = "'IBM Plex Sans','Segoe UI',system-ui,Helvetica,Arial,sans-serif";

const esc = (text) =>
  String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const text = (x, y, content, { size = 28, fill = C.ink, weight = 400, anchor = "start", font = MONO, opacity } = {}) =>
  `<text x="${x}" y="${y}" font-family="${font}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${
    opacity ? ` opacity="${opacity}"` : ""
  }>${esc(content)}</text>`;

const box = (x, y, w, h, { fill = C.surface, stroke = C.lineStrong, r = 14, sw = 2, dash } = {}) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${
    dash ? ` stroke-dasharray="${dash}"` : ""
  }/>`;

const arrow = (x1, y1, x2, y2, { color = C.muted, sw = 4, head = 14 } = {}) => {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const bx = x2 - head * Math.cos(angle);
  const by = y2 - head * Math.sin(angle);
  const px = (head * 0.6) * Math.sin(angle);
  const py = (head * 0.6) * Math.cos(angle);
  return `<line x1="${x1}" y1="${y1}" x2="${bx}" y2="${by}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round"/>` +
    `<path d="M${x2} ${y2} L${bx + px} ${by - py} L${bx - px} ${by + py} Z" fill="${color}"/>`;
};

/** Dark canvas with a dot grid, a soft accent glow and a terminal path label. */
const canvas = (w, h, body, { label, glow = C.accent, glowX = 0.5, glowY = 0.45, id = "c" } = {}) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
<defs>
<pattern id="${id}-dots" width="32" height="32" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.6" fill="#ffffff" opacity="0.07"/></pattern>
<radialGradient id="${id}-glow" cx="${glowX}" cy="${glowY}" r="0.6"><stop offset="0" stop-color="${glow}" stop-opacity="0.16"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>
</defs>
<rect width="${w}" height="${h}" fill="${C.bg}"/>
<rect width="${w}" height="${h}" fill="url(#${id}-dots)"/>
<rect width="${w}" height="${h}" fill="url(#${id}-glow)"/>
${body}
${label ? text(56, h - 48, label, { size: 26, fill: C.faint }) : ""}
</svg>
`;

const W = 1600;
const H = 900;
const files = new Map();

/* ------------------------------------------------------------------ about-this-blog */

{
  const x = 300;
  const y = 150;
  const w = 1000;
  const h = 600;
  const lines = [
    [["$ ", C.accent], ["cat about.md", C.inkStrong]],
    [["# a place to keep track of my own thinking", C.muted]],
    [],
    [["$ ", C.accent], ["ls ~/notes", C.inkStrong]],
    [["robotics/   ", C.blue], ["architecture/   ", C.blue], ["experiments/", C.blue]],
    [["learning/   ", C.blue], ["projects.log    ", C.ink], ["ideas.md", C.ink]],
    [],
    [["$ ", C.accent], ["echo $STYLE", C.inkStrong]],
    [["dark · monospace · minimal · quiet", C.warm]],
    [["$ ", C.accent]]
  ];
  let body = "";
  // Window
  body += `<rect x="${x + 10}" y="${y + 18}" width="${w}" height="${h}" rx="22" fill="#000" opacity="0.45"/>`;
  body += box(x, y, w, h, { fill: C.surface, stroke: C.lineStrong, r: 22, sw: 2.5 });
  body += `<path d="M${x} ${y + 22} a22 22 0 0 1 22 -22 h${w - 44} a22 22 0 0 1 22 22 v42 h-${w} z" fill="${C.surface2}"/>`;
  body += `<line x1="${x}" y1="${y + 64}" x2="${x + w}" y2="${y + 64}" stroke="${C.lineStrong}" stroke-width="2"/>`;
  [C.red, C.warm, C.accent].forEach((color, i) => {
    body += `<circle cx="${x + 38 + i * 32}" cy="${y + 32}" r="9" fill="${color}" opacity="0.85"/>`;
  });
  body += text(x + w / 2, y + 42, "~/gsisinna — zsh", { size: 22, fill: C.muted, anchor: "middle" });
  // Lines
  const lh = 50;
  lines.forEach((parts, i) => {
    if (!parts.length) return;
    let tspans = "";
    for (const [content, fill] of parts) tspans += `<tspan fill="${fill}">${esc(content)}</tspan>`;
    body += `<text x="${x + 48}" y="${y + 118 + i * lh}" font-family="${MONO}" font-size="30" xml:space="preserve">${tspans}</text>`;
  });
  // Cursor after the last prompt
  body += `<rect x="${x + 48 + 36}" y="${y + 118 + 9 * lh - 27}" width="18" height="34" fill="${C.accent}"/>`;
  // Faint scanlines on the screen area
  body += `<g opacity="0.05">${Array.from({ length: 64 }, (_, i) => `<line x1="${x}" y1="${y + 70 + i * 8}" x2="${x + w}" y2="${y + 70 + i * 8}" stroke="#fff" stroke-width="1"/>`).join("")}</g>`;
  files.set("covers/about-this-blog.svg", canvas(W, H, body, { label: "~/notes/about-this-blog", id: "about" }));
}

/* ------------------------------------------------------------------ software-architecture-of-this-blog */

const pipeline = ({ width, height, compact }) => {
  // content -> collection -> pages + layout -> dist -> pages deploy, with dist fanning out.
  const steps = [
    { title: "*.md", sub: "src/content", color: C.warm },
    { title: "collections", sub: "zod schema", color: C.violet },
    { title: "pages", sub: "+ BaseLayout", color: C.blue },
    { title: "dist/", sub: "static output", color: C.accent },
    { title: "Pages", sub: "GitHub Actions", color: C.inkStrong }
  ];
  const n = steps.length;
  const margin = compact ? 90 : 60;
  const gap = compact ? 56 : 48;
  const bw = (width - margin * 2 - gap * (n - 1)) / n;
  const bh = compact ? 190 : 150;
  const y = compact ? 250 : 70;
  let body = "";
  steps.forEach((step, i) => {
    const x = margin + i * (bw + gap);
    body += box(x, y, bw, bh, { fill: C.surface, stroke: step.color, r: 16, sw: 3 });
    body += `<rect x="${x}" y="${y}" width="${bw}" height="10" rx="5" fill="${step.color}"/>`;
    body += text(x + bw / 2, y + bh / 2 + (compact ? 6 : 2), step.title, {
      size: compact ? 32 : 26, fill: C.inkStrong, weight: 700, anchor: "middle"
    });
    body += text(x + bw / 2, y + bh / 2 + (compact ? 50 : 38), step.sub, {
      size: compact ? 22 : 22, fill: C.muted, anchor: "middle"
    });
    if (i < n - 1) body += arrow(x + bw + 8, y + bh / 2, x + bw + gap - 6, y + bh / 2, { color: C.muted, sw: 4 });
  });
  // dist/ fans out into the generated files
  const di = 3;
  const dx = margin + di * (bw + gap) + bw / 2;
  const outputs = ["HTML", "rss.xml", "sitemap", "og/*.png", "search.json"];
  const oy = y + bh + (compact ? 120 : 95);
  const ow = compact ? 170 : 150;
  const og = compact ? 22 : 18;
  const total = outputs.length * ow + (outputs.length - 1) * og;
  const ox = Math.min(Math.max(dx - total / 2, margin), width - margin - total);
  outputs.forEach((out, i) => {
    const cx = ox + i * (ow + og) + ow / 2;
    body += `<path d="M${dx} ${y + bh + 4} C ${dx} ${oy - 40}, ${cx} ${y + bh + 40}, ${cx} ${oy - 4}" fill="none" stroke="${C.accent}" stroke-opacity="0.45" stroke-width="3"/>`;
    body += box(cx - ow / 2, oy, ow, compact ? 64 : 54, { fill: C.surface2, stroke: C.line, r: 10 });
    body += text(cx, oy + (compact ? 42 : 35), out, { size: compact ? 24 : 22, fill: C.accent, anchor: "middle" });
  });
  if (!compact) {
    body += text(margin, height - 40, "Content stays content; layout, SEO and feeds are generated in one place.", {
      size: 22, fill: C.muted, font: SANS
    });
  }
  return body;
};

files.set(
  "covers/software-architecture-of-this-blog.svg",
  canvas(W, H, pipeline({ width: W, height: H, compact: true }), { label: "~/notes/software-architecture", id: "arch" })
);
files.set(
  "figures/blog-architecture-pipeline.svg",
  canvas(1400, 480, pipeline({ width: 1400, height: 480, compact: false }), { id: "archfig", glowY: 0.3 })
);

/* ------------------------------------------------------------------ improving-performance-of-this-astro-site */

// Numbers from the post's "Results (local build)" section.
const PERF = [
  { name: "index.html", before: 42634, after: 37856 },
  { name: "search/index.html", before: 17601, after: 7777 }
];
const pct = (r) => `${Math.round(((r.after - r.before) / r.before) * 100)}%`;
const kb = (bytes) => `${(bytes / 1000).toFixed(1)} KB`;

{
  // Cover: two pairs of vertical bars with the reduction called out.
  const base = 700;
  const scale = 400 / 42634;
  const bw = 150;
  let body = "";
  for (let i = 0; i <= 4; i++) {
    const gy = base - i * 10000 * scale;
    body += `<line x1="250" y1="${gy}" x2="1350" y2="${gy}" stroke="${C.line}" stroke-width="2"${i ? ` stroke-dasharray="6 10"` : ""}/>`;
    if (i) body += text(236, gy + 8, `${i * 10}K`, { size: 22, fill: C.faint, anchor: "end" });
  }
  PERF.forEach((r, i) => {
    const gx = 380 + i * 560;
    const hb = r.before * scale;
    const ha = r.after * scale;
    body += box(gx, base - hb, bw, hb, { fill: C.lineStrong, stroke: "none", r: 10, sw: 0 });
    body += box(gx + bw + 24, base - ha, bw, ha, { fill: C.accent, stroke: "none", r: 10, sw: 0 });
    body += `<rect x="${gx + bw + 24}" y="${base - 10}" width="${bw}" height="10" fill="${C.accent}"/>`;
    body += `<rect x="${gx}" y="${base - 10}" width="${bw}" height="10" fill="${C.lineStrong}"/>`;
    body += text(gx + bw / 2, base - hb - 18, kb(r.before), { size: 24, fill: C.muted, anchor: "middle" });
    body += text(gx + bw * 1.5 + 24, base - ha - 18, kb(r.after), { size: 24, fill: C.accent, anchor: "middle" });
    body += text(gx + bw + 12, base + 48, r.name, { size: 26, fill: C.ink, anchor: "middle" });
    // Delta badge
    const bx = gx + bw + 12;
    const by = base - hb - 76;
    body += box(bx - 90, by - 46, 180, 66, { fill: C.bg, stroke: C.accent, r: 33, sw: 3 });
    body += text(bx, by - 2, pct(r), { size: 38, fill: C.accent, weight: 700, anchor: "middle" });
  });
  // Legend
  body += box(1080, 128, 22, 22, { fill: C.lineStrong, stroke: "none", r: 5, sw: 0 });
  body += text(1114, 147, "before", { size: 22, fill: C.muted });
  body += box(1220, 128, 22, 22, { fill: C.accent, stroke: "none", r: 5, sw: 0 });
  body += text(1254, 147, "after", { size: 22, fill: C.muted });
  body += text(250, 147, "$ npm run perf", { size: 28, fill: C.inkStrong });
  files.set("covers/improving-performance-of-this-astro-site.svg", canvas(W, H, body, { label: "~/notes/performance", id: "perf", glowY: 0.6 }));
}

{
  // Figure: horizontal before/after bars per page, plus the gzip sizes of the shipped assets.
  const w = 1400;
  const h = 560;
  const left = 300;
  const right = 1100;
  const scale = (right - left) / 45000;
  let body = text(60, 64, "HTML size before and after the pass (raw bytes, local build)", { size: 24, fill: C.inkStrong, font: SANS, weight: 600 });
  for (let k = 0; k <= 45000; k += 5000) {
    const gx = left + k * scale;
    body += `<line x1="${gx}" y1="100" x2="${gx}" y2="${100 + PERF.length * 150}" stroke="${C.line}" stroke-width="1.5"/>`;
    if (k % 10000 === 0) body += text(gx, 100 + PERF.length * 150 + 30, `${k / 1000} KB`, { size: 22, fill: C.faint, anchor: "middle" });
  }
  PERF.forEach((r, i) => {
    const y = 120 + i * 150;
    body += text(left - 24, y + 62, r.name, { size: 22, fill: C.ink, anchor: "end" });
    body += box(left, y, r.before * scale, 44, { fill: C.lineStrong, stroke: "none", r: 6, sw: 0 });
    body += text(left + r.before * scale + 14, y + 30, `${kb(r.before)} before`, { size: 22, fill: C.muted });
    body += box(left, y + 56, r.after * scale, 44, { fill: C.accent, stroke: "none", r: 6, sw: 0 });
    body += text(left + r.after * scale + 14, y + 86, `${kb(r.after)} after  (${pct(r)})`, { size: 22, fill: C.accent, weight: 700 });
  });
  body += text(60, h - 72, "gzip after the pass: homepage HTML ≈ 7.0 KB · search JS ≈ 1.7 KB", { size: 22, fill: C.muted, font: SANS });
  body += text(60, h - 36, "deferred home script ≈ 998 B · typing script ≈ 779 B", { size: 22, fill: C.muted, font: SANS });
  files.set("figures/perf-html-before-after.svg", canvas(w, h, body, { id: "perffig", glowX: 0.3, glowY: 0.4 }));
}

/* ------------------------------------------------------------------ learning-java-and-spring-boot */

{
  // Cover: plain Java building blocks on the left feed into the Spring Boot layers on the right.
  let body = "";
  const chips = ["class", "method()", "List<T>", "Map<K,V>", "for / if", "Exception", "interface", "record"];
  chips.forEach((chip, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 170 + col * 250;
    const y = 220 + row * 120;
    body += box(x, y, 224, 80, { fill: C.surface, stroke: C.orange, r: 12, sw: 2.5 });
    body += text(x + 112, y + 51, chip, { size: 28, fill: C.inkStrong, anchor: "middle" });
  });
  body += text(170 + 237, 180, "plain Java", { size: 28, fill: C.orange, anchor: "middle", weight: 700 });
  body += arrow(690, 450, 860, 450, { color: C.muted, sw: 6, head: 22 });
  const layers = [
    ["@RestController", C.blue],
    ["@Service", C.accent],
    ["Repository", C.violet],
    ["MongoDB", C.warm]
  ];
  layers.forEach(([name, color], i) => {
    const y = 210 + i * 130;
    body += box(900, y, 520, 92, { fill: C.surface, stroke: color, r: 14, sw: 3 });
    body += `<rect x="900" y="${y}" width="12" height="92" rx="6" fill="${color}"/>`;
    body += text(1160, y + 58, name, { size: 34, fill: C.inkStrong, anchor: "middle", weight: 700 });
    if (i < layers.length - 1) body += arrow(1160, y + 96, 1160, y + 126, { color: C.faint, sw: 4, head: 12 });
  });
  body += text(1160, 180, "Spring Boot", { size: 28, fill: C.blue, anchor: "middle", weight: 700 });
  files.set("covers/learning-java-and-spring-boot-with-a-small-repo.svg", canvas(W, H, body, { label: "~/notes/java-spring-boot", id: "java", glow: C.blue }));
}

{
  // Figure: request flow with constructor injection.
  const w = 1400;
  const h = 470;
  let body = "";
  const nodes = [
    { x: 40, label: "HTTP client", sub: "GET /api/items", color: C.muted },
    { x: 310, label: "Controller", sub: "@RestController", color: C.blue },
    { x: 580, label: "Service", sub: "@Service · rules", color: C.accent },
    { x: 850, label: "Repository", sub: "MongoRepository", color: C.violet },
    { x: 1120, label: "MongoDB", sub: "documents", color: C.warm }
  ];
  const y = 90;
  const nw = 230;
  const nh = 120;
  nodes.forEach((n, i) => {
    body += box(n.x, y, nw, nh, { fill: C.surface, stroke: n.color, r: 14, sw: 3 });
    body += text(n.x + nw / 2, y + 54, n.label, { size: 27, fill: C.inkStrong, anchor: "middle", weight: 700 });
    body += text(n.x + nw / 2, y + 90, n.sub, { size: 22, fill: C.muted, anchor: "middle" });
    if (i < nodes.length - 1) {
      body += arrow(n.x + nw + 4, y + 44, n.x + 270 - 4, y + 44, { color: C.ink, sw: 3, head: 12 });
      body += arrow(n.x + 270 - 4, y + 82, n.x + nw + 4, y + 82, { color: C.faint, sw: 3, head: 12 });
    }
  });
  body += text(40, 52, "request →", { size: 22, fill: C.ink });
  body += text(200, 52, "← response (DTO)", { size: 22, fill: C.faint });
  // DI container
  body += box(310, 290, 940, 110, { fill: "none", stroke: C.accent, r: 16, sw: 2.5, dash: "10 10" });
  body += text(330, 330, "Spring container", { size: 22, fill: C.accent, weight: 700 });
  body += text(330, 368, "builds each bean once and passes it into the next constructor", { size: 22, fill: C.muted, font: SANS });
  [425, 695, 965].forEach((cx) => {
    body += `<line x1="${cx}" y1="290" x2="${cx}" y2="${y + nh + 6}" stroke="${C.accent}" stroke-opacity="0.6" stroke-width="2.5" stroke-dasharray="6 8"/>`;
  });
  body += text(40, h - 28, "Each class asks for what it needs in its constructor. No `new` anywhere.", {
    size: 22, fill: C.muted, font: SANS
  });
  files.set("figures/spring-request-flow.svg", canvas(w, h, body, { id: "springfig", glow: C.blue, glowY: 0.3 }));
}

/* ------------------------------------------------------------------ robotics-ros2-gazebo-cpp-plugins */

const robotArm = (ox, oy, s = 1) => {
  // Side view of a simple articulated arm: base, shoulder, upper arm, forearm, wrist, gripper.
  const P = (x, y) => [ox + x * s, oy + y * s];
  const [bx, by] = P(0, 0);
  const shoulder = P(0, -150);
  const elbow = P(170, -330);
  const wrist = P(380, -250);
  const tool = P(450, -160);
  let g = "";
  g += `<ellipse cx="${bx}" cy="${by + 6 * s}" rx="${150 * s}" ry="${26 * s}" fill="#000" opacity="0.4"/>`;
  g += `<rect x="${bx - 100 * s}" y="${by - 40 * s}" width="${200 * s}" height="${46 * s}" rx="${10 * s}" fill="${C.surface2}" stroke="${C.lineStrong}" stroke-width="${3 * s}"/>`;
  g += `<rect x="${bx - 56 * s}" y="${by - 150 * s}" width="${112 * s}" height="${116 * s}" rx="${18 * s}" fill="${C.surface}" stroke="${C.lineStrong}" stroke-width="${3 * s}"/>`;
  const link = (a, b, wdt, color) =>
    `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${color}" stroke-width="${wdt * s}" stroke-linecap="round"/>` +
    `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#ffffff" stroke-opacity="0.12" stroke-width="${wdt * 0.35 * s}" stroke-linecap="round"/>`;
  g += link(shoulder, elbow, 70, "#2c5f48");
  g += link(elbow, wrist, 54, "#2c5f48");
  g += link(wrist, tool, 34, "#2c5f48");
  for (const [j, r] of [[shoulder, 46], [elbow, 38], [wrist, 28]]) {
    g += `<circle cx="${j[0]}" cy="${j[1]}" r="${r * s}" fill="${C.surface}" stroke="${C.accent}" stroke-width="${5 * s}"/>`;
    g += `<circle cx="${j[0]}" cy="${j[1]}" r="${r * 0.35 * s}" fill="${C.accent}"/>`;
  }
  // Gripper fingers
  const [tx, ty] = tool;
  g += `<path d="M${tx - 26 * s} ${ty + 4 * s} l ${-6 * s} ${60 * s} M${tx + 26 * s} ${ty + 4 * s} l ${6 * s} ${60 * s}" stroke="${C.ink}" stroke-width="${12 * s}" stroke-linecap="round"/>`;
  // Box being picked
  g += `<rect x="${tx - 34 * s}" y="${ty + 70 * s}" width="${68 * s}" height="${60 * s}" rx="${6 * s}" fill="${C.warm}" opacity="0.9"/>`;
  // Joint angle arc at the elbow
  g += `<path d="M ${elbow[0] + 70 * s} ${elbow[1] + 30 * s} A ${76 * s} ${76 * s} 0 0 0 ${elbow[0] - 44 * s} ${elbow[1] + 62 * s}" fill="none" stroke="${C.warm}" stroke-width="${3 * s}" stroke-dasharray="${8 * s} ${8 * s}"/>`;
  return g;
};

{
  let body = "";
  // Perspective floor grid (Gazebo-style ground plane)
  const horizon = 520;
  const vx = 800;
  let grid = "";
  for (let i = -14; i <= 14; i++) {
    grid += `<line x1="${vx + i * 26}" y1="${horizon}" x2="${vx + i * 170}" y2="${H}" stroke="${C.accent}" stroke-width="1.5"/>`;
  }
  for (let k = 0; k < 9; k++) {
    const t = Math.pow(k / 8, 1.8);
    const yy = horizon + t * (H - horizon);
    grid += `<line x1="0" y1="${yy}" x2="${W}" y2="${yy}" stroke="${C.accent}" stroke-width="1.5"/>`;
  }
  body += `<g opacity="0.16">${grid}</g>`;
  body += robotArm(560, 720, 1.05);
  // ROS 2 topic graph on the right
  const nodes = [
    { x: 1130, y: 170, label: "/joint_states", color: C.blue },
    { x: 1130, y: 290, label: "/tf", color: C.blue },
    { x: 1130, y: 410, label: "/clock", color: C.blue },
    { x: 1130, y: 560, label: "gz::sim::System", color: C.warm }
  ];
  body += box(1080, 120, 420, 540, { fill: C.surface, stroke: C.lineStrong, r: 18, sw: 2 });
  body += text(1110, 160 - 4, "ros2 topic list", { size: 22, fill: C.faint });
  nodes.forEach((n, i) => {
    const y = n.y + 24;
    body += `<circle cx="${n.x + 16}" cy="${y}" r="10" fill="${n.color}"/>`;
    body += text(n.x + 44, y + 10, n.label, { size: 28, fill: C.inkStrong });
    if (i === 3) body += text(n.x + 44, y + 50, "C++ plugin", { size: 22, fill: C.warm });
  });
  body += `<line x1="1110" y1="${520}" x2="1470" y2="${520}" stroke="${C.lineStrong}" stroke-width="2" stroke-dasharray="6 8"/>`;
  // Dashed link from the robot to the panel
  body += `<path d="M 1020 400 C 1050 400, 1050 300, 1080 300" fill="none" stroke="${C.blue}" stroke-width="3" stroke-dasharray="8 8"/>`;
  files.set("covers/robotics-ros2-gazebo-cpp-plugins.svg", canvas(W, H, body, { label: "~/notes/ros2-gazebo", id: "robo", glowX: 0.4, glowY: 0.5 }));
}

{
  // Figure: the stack in one sentence, as three layers with what lives where.
  const w = 1400;
  const h = 560;
  let body = "";
  const cols = [
    {
      x: 60, title: "ROS 2", tag: "nervous system", color: C.blue,
      items: ["planning", "perception", "task coordination", "diagnostics", "lifecycle"]
    },
    {
      x: 520, title: "C++ plugins", tag: "behavior the world needs", color: C.warm,
      items: ["world-side events", "custom sensors", "fault injection", "test-only hooks"]
    },
    {
      x: 980, title: "Gazebo", tag: "body and world", color: C.accent,
      items: ["physics + contacts", "joints + controllers", "sensors", "repeatable worlds"]
    }
  ];
  const cw = 360;
  cols.forEach((col) => {
    body += box(col.x, 70, cw, 400, { fill: C.surface, stroke: col.color, r: 18, sw: 3 });
    body += `<rect x="${col.x}" y="70" width="${cw}" height="12" rx="6" fill="${col.color}"/>`;
    body += text(col.x + 30, 134, col.title, { size: 34, fill: C.inkStrong, weight: 700 });
    body += text(col.x + 30, 170, col.tag, { size: 22, fill: col.color });
    col.items.forEach((item, i) => {
      body += `<circle cx="${col.x + 38}" cy="${226 + i * 50}" r="5" fill="${col.color}"/>`;
      body += text(col.x + 58, 233 + i * 50, item, { size: 22, fill: C.ink, font: SANS });
    });
  });
  // Arrows: ROS 2 <-> plugins <-> Gazebo
  body += arrow(430, 250, 512, 250, { color: C.ink, sw: 3, head: 12 });
  body += arrow(512, 300, 430, 300, { color: C.faint, sw: 3, head: 12 });
  body += arrow(890, 250, 972, 250, { color: C.ink, sw: 3, head: 12 });
  body += arrow(972, 300, 890, 300, { color: C.faint, sw: 3, head: 12 });
  body += text(60, 40, "Keep the boundaries sharp: long-lived logic in ROS 2, physics in Gazebo, plugins only for the gaps.", {
    size: 22, fill: C.muted, font: SANS
  });
  body += text(60, h - 40, "Topics, services and /clock cross the boundary; everything else stays on its own side.", {
    size: 22, fill: C.faint, font: SANS
  });
  files.set("figures/ros2-gazebo-plugin-stack.svg", canvas(w, h, body, { id: "robofig", glow: C.blue, glowY: 0.4 }));
}

/* ------------------------------------------------------------------ caged-system-electric-guitar */

{
  // Cover: C major chord tones in the five CAGED voicings across a dark fretboard.
  const TUNING = { 1: 64, 2: 59, 3: 55, 4: 50, 5: 45, 6: 40 }; // e B G D A E (MIDI)
  const NAMES = { 0: "C", 4: "E", 7: "G" };
  const shapes = [
    // [shape, colour, frets for strings 6..1 (null = muted)]
    ["C", "#ef8a5a", [null, 3, 2, 0, 1, 0]],
    ["A", "#9ccc4f", [null, 3, 5, 5, 5, 3]],
    ["G", "#6cb6ff", [8, 7, 5, 5, 5, 8]],
    ["E", "#f2c46d", [8, 10, 10, 9, 8, 8]],
    ["D", "#c39bff", [null, null, 10, 12, 13, 12]],
    ["C", "#ef8a5a", [null, 15, 14, 12, 13, 12]]
  ];
  const x0 = 150;
  const x1 = 1500;
  const top = 280;
  const gapY = 70;
  const frets = 15;
  const fx = (f) => x0 + (f / frets) * (x1 - x0);
  const sy = (s) => top + (s - 1) * gapY; // string 1 (high e) on top
  let body = "";
  // Shape bands above the board
  const bands = [
    ["C", "#ef8a5a", 0, 3, 0],
    ["A", "#9ccc4f", 3, 5, 1],
    ["G", "#6cb6ff", 5, 8, 0],
    ["E", "#f2c46d", 8, 10, 1],
    ["D", "#c39bff", 10, 13, 0],
    ["C", "#ef8a5a", 12, 15, 1]
  ];
  bands.forEach(([name, color, a, b, lane]) => {
    const y = 170 + lane * 46;
    const xa = a === 0 ? x0 - 40 : (fx(a - 1) + fx(a)) / 2 - 20;
    const xb = (fx(b - 1) + fx(b)) / 2 + 20;
    body += `<rect x="${xa}" y="${y}" width="${xb - xa}" height="10" rx="5" fill="${color}"/>`;
    body += text(xa, y - 12, name, { size: 30, fill: color, weight: 700 });
  });
  // Board
  body += `<rect x="${x0}" y="${top - 30}" width="${x1 - x0}" height="${gapY * 5 + 60}" rx="8" fill="${C.surface}" stroke="${C.lineStrong}" stroke-width="2"/>`;
  for (const f of [3, 5, 7, 9, 15]) body += `<circle cx="${(fx(f - 1) + fx(f)) / 2}" cy="${top + gapY * 2.5}" r="12" fill="${C.lineStrong}"/>`;
  body += `<circle cx="${(fx(11) + fx(12)) / 2}" cy="${top + gapY * 1.5}" r="12" fill="${C.lineStrong}"/>`;
  body += `<circle cx="${(fx(11) + fx(12)) / 2}" cy="${top + gapY * 3.5}" r="12" fill="${C.lineStrong}"/>`;
  for (let f = 1; f <= frets; f++) body += `<line x1="${fx(f)}" y1="${top - 30}" x2="${fx(f)}" y2="${top + gapY * 5 + 30}" stroke="${C.lineStrong}" stroke-width="3"/>`;
  body += `<rect x="${x0 - 6}" y="${top - 30}" width="12" height="${gapY * 5 + 60}" fill="${C.ink}" opacity="0.7"/>`;
  for (let s = 1; s <= 6; s++) body += `<line x1="${x0}" y1="${sy(s)}" x2="${x1}" y2="${sy(s)}" stroke="${C.muted}" stroke-width="${1.5 + s * 0.6}"/>`;
  for (const f of [3, 5, 7, 9, 12, 15]) body += text((fx(f - 1) + fx(f)) / 2, top + gapY * 5 + 76, String(f), { size: 24, fill: C.faint, anchor: "middle" });
  // Dots (first shape to claim a spot wins its colour)
  const seen = new Set();
  for (const [, color, voicing] of shapes) {
    voicing.forEach((f, idx) => {
      if (f === null) return;
      const s = 6 - idx;
      const key = `${s}:${f}`;
      if (seen.has(key)) return;
      seen.add(key);
      const pc = (TUNING[s] + f) % 12;
      const name = NAMES[pc];
      const cx = f === 0 ? x0 - 34 : (fx(f - 1) + fx(f)) / 2;
      const cy = sy(s);
      const isRoot = pc === 0;
      body += `<circle cx="${cx}" cy="${cy}" r="25" fill="${isRoot ? color : C.bg}" stroke="${color}" stroke-width="5"/>`;
      body += text(cx, cy + 9, name, { size: 24, fill: isRoot ? C.bg : C.inkStrong, weight: 700, anchor: "middle", font: SANS });
    });
  }
  body += text(x1, 120, "C major · C E G", { size: 28, fill: C.muted, anchor: "end" });
  files.set("covers/caged-system-electric-guitar.svg", canvas(W, H, body, { label: "~/notes/caged", id: "caged", glow: C.warm, glowY: 0.55 }));
}

/* ------------------------------------------------------------------ how-the-home-page-robot-works */

{
  // The hero scene as a technical drawing: perspective floor, line-art arm with joint rings,
  // a small box tower, and the joint readout.
  let body = "";
  const horizon = 430;
  const vx = 760;
  let grid = "";
  for (let i = -16; i <= 16; i++) grid += `<line x1="${vx + i * 22}" y1="${horizon}" x2="${vx + i * 150}" y2="${H}" stroke="${C.accent}" stroke-width="1.5"/>`;
  for (let k = 0; k < 10; k++) {
    const yy = horizon + Math.pow(k / 9, 1.8) * (H - horizon);
    grid += `<line x1="0" y1="${yy}" x2="${W}" y2="${yy}" stroke="${C.accent}" stroke-width="1.5"/>`;
  }
  body += `<g opacity="0.13">${grid}</g>`;

  const ring = (cx, cy, rx, ry, rot = 0, color = C.accent, sw = 5, op = 0.9) =>
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" transform="rotate(${rot} ${cx} ${cy})" fill="none" stroke="${color}" stroke-width="${sw}" opacity="${op}"/>`;
  const link = (a, b, w, color) => `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${color}" stroke-width="${w}" stroke-linecap="round"/>`;
  const cube = (x, y, s) => {
    // Simple oblique cube: front face plus top and side.
    const d = s * 0.42;
    let g = "";
    g += `<path d="M${x} ${y} h${s} l${d} ${-d * 0.6} v${-s} h${-s} l${-d} ${d * 0.6} z" fill="${C.surface}"/>`;
    g += `<rect x="${x}" y="${y - s}" width="${s}" height="${s}" fill="${C.warm}" fill-opacity="0.1" stroke="${C.warm}" stroke-width="4" stroke-linejoin="round"/>`;
    g += `<path d="M${x} ${y - s} l${d} ${-d * 0.6} h${s} l${-d} ${d * 0.6} z" fill="${C.warm}" fill-opacity="0.22" stroke="${C.warm}" stroke-width="4" stroke-linejoin="round"/>`;
    g += `<path d="M${x + s} ${y} l${d} ${-d * 0.6} v${-s} l${-d} ${d * 0.6} z" fill="${C.warm}" fill-opacity="0.14" stroke="${C.warm}" stroke-width="4" stroke-linejoin="round"/>`;
    return g;
  };

  // Base ring and shadow
  const base = [620, 700];
  body += `<ellipse cx="${base[0] + 40}" cy="${base[1] + 6}" rx="230" ry="34" fill="#000" opacity="0.35"/>`;
  body += ring(base[0], base[1], 120, 30, 0, C.muted, 3, 0.8);
  const shoulder = [620, 470];
  const elbow = [820, 285];
  const wrist = [1040, 380];
  const flange = [1040, 430];
  body += link(base, shoulder, 34, C.muted);
  body += ring(620, 590, 80, 20, 0, C.accent, 4, 0.55); // q1
  body += link(shoulder, elbow, 26, C.inkStrong);
  body += link(elbow, wrist, 20, C.inkStrong);
  body += link(wrist, flange, 14, C.inkStrong);
  body += ring(shoulder[0], shoulder[1], 22, 52, 0, C.accent); // q2
  body += ring(elbow[0], elbow[1], 18, 44, 0, C.accent); // q3
  body += ring(930, 332, 18, 36, 64, C.accent, 4); // q4 along forearm
  body += ring(wrist[0], wrist[1], 16, 34, 0, C.accent, 4); // q5
  body += ring(flange[0], flange[1] + 4, 34, 10, 0, C.accent, 4); // q6
  for (const [p, r, color] of [[shoulder, 10, C.inkStrong], [elbow, 9, C.inkStrong], [wrist, 8, C.accent]]) {
    body += `<circle cx="${p[0]}" cy="${p[1]}" r="${r}" fill="${C.bg}" stroke="${color}" stroke-width="4"/>`;
  }
  // Gripper holding a box
  body += link([1004, 438], [1076, 438], 8, C.accent);
  body += link([1004, 438], [1004, 490], 7, C.accent);
  body += link([1076, 438], [1076, 490], 7, C.accent);
  body += cube(1008, 540, 64);
  // Target tower: three boxes, the next spot marked on the floor
  body += cube(1180, 740, 80) + cube(1180, 660, 80) + cube(1180, 580, 80);
  body += `<ellipse cx="${1240}" cy="${770}" rx="${76}" ry="${18}" fill="none" stroke="${C.muted}" stroke-width="3" stroke-dasharray="8 8" opacity="0.6"/>`;
  // Dashed path the tool will follow: up, across, down
  body += `<path d="M1040 540 V 470 H 1240 V 530" fill="none" stroke="${C.warm}" stroke-width="3" stroke-dasharray="10 10" opacity="0.7"/>`;

  // Readout panel
  body += box(150, 150, 400, 200, { fill: C.surface, stroke: C.lineStrong, r: 16, sw: 2 });
  const rows = [
    ["q1 +038.2°  q2 +041.7°", C.ink],
    ["q3 −092.4°  q4 +003.1°", C.ink],
    ["q5 −038.9°  q6 +021.6°", C.ink],
    ["tcp +0.62 +0.48 +0.91", C.accent],
    ["auto  grip closed", C.warm]
  ];
  rows.forEach(([t, fill], i) => (body += text(180, 198 + i * 34, t, { size: 24, fill })));

  files.set("covers/how-the-home-page-robot-works.svg", canvas(W, H, body, { label: "~/notes/robot-arm.ts", id: "robotarm", glowX: 0.55, glowY: 0.5 }));
}

/* ------------------------------------------------------------------ write */

mkdirSync(coverDir, { recursive: true });
mkdirSync(figureDir, { recursive: true });
for (const [name, svg] of files) {
  writeFileSync(join(root, "public/images", name), svg);
  console.log(`wrote public/images/${name}`);
}
