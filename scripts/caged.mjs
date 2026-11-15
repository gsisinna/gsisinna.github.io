#!/usr/bin/env node
// Generates every fretboard diagram, tab and computed table used by the CAGED post, and checks
// the music theory behind them before writing anything.
//
//   npm run caged
//
// Nothing here is drawn by hand: each note is computed from standard tuning (string + fret ->
// pitch), labelled with its degree relative to the key, and verified (scale membership, complete
// positions, chord qualities, tab degrees). Any failed check aborts the run with a non-zero exit.
//
// Output: SVGs in public/images/caged/, and the `<!-- gen:name -->` regions of the post.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "public/images/caged");
const postPath = join(root, "src/content/journal/caged-system-electric-guitar.md");

// ---------------------------------------------------------------------------------------------
// Fretboard model
// ---------------------------------------------------------------------------------------------

/** MIDI pitch of each open string, keyed by string number (1 = high e, 6 = low E). */
const TUNING = { 1: 64, 2: 59, 3: 55, 4: 50, 5: 45, 6: 40 };
const STRING_NAMES = { 1: "e", 2: "B", 3: "G", 4: "D", 5: "A", 6: "E" };
const MAX_FRET = 15;

const SHARP_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const mod12 = (n) => ((n % 12) + 12) % 12;
const pitch = (s, f) => TUNING[s] + f;
const ascii = (label) => label.replaceAll("♭", "b").replaceAll("♯", "#");

const SCALES = {
  major: { intervals: [0, 2, 4, 5, 7, 9, 11], labels: ["1", "2", "3", "4", "5", "6", "7"] },
  minor: { intervals: [0, 2, 3, 5, 7, 8, 10], labels: ["1", "2", "♭3", "4", "5", "♭6", "♭7"] },
  majorPent: { intervals: [0, 2, 4, 7, 9], labels: ["1", "2", "3", "5", "6"] },
  minorPent: { intervals: [0, 3, 5, 7, 10], labels: ["1", "♭3", "4", "5", "♭7"] },
  minorBlues: { intervals: [0, 3, 5, 6, 7, 10], labels: ["1", "♭3", "4", "♭5", "5", "♭7"], blue: [6] },
  majorBlues: { intervals: [0, 2, 3, 4, 7, 9], labels: ["1", "2", "♭3", "3", "5", "6"], blue: [3] },
  majorTriad: { intervals: [0, 4, 7], labels: ["1", "3", "5"] },
  minorTriad: { intervals: [0, 3, 7], labels: ["1", "♭3", "5"] }
};

const CHORD_TYPES = [
  { intervals: [0, 4, 7], suffix: "", quality: "major" },
  { intervals: [0, 3, 7], suffix: "m", quality: "minor" },
  { intervals: [0, 3, 6], suffix: "dim", quality: "diminished" },
  { intervals: [0, 4, 8], suffix: "aug", quality: "augmented" },
  { intervals: [0, 4, 7, 11], suffix: "maj7", quality: "major 7th" },
  { intervals: [0, 3, 7, 10], suffix: "m7", quality: "minor 7th" },
  { intervals: [0, 4, 7, 10], suffix: "7", quality: "dominant 7th" },
  { intervals: [0, 3, 6, 10], suffix: "m7♭5", quality: "half-diminished" }
];

const inScale = (scale, rootPc, p) => scale.intervals.includes(mod12(p - rootPc));
const degreeOf = (scale, rootPc, p) => {
  const index = scale.intervals.indexOf(mod12(p - rootPc));
  return index === -1 ? null : scale.labels[index];
};
const roleOf = (scale, rootPc, p) => {
  const interval = mod12(p - rootPc);
  if (interval === 0) return "root";
  if (scale.blue?.includes(interval)) return "blue";
  if (interval === 3 || interval === 4) return "third";
  if (interval === 7) return "fifth";
  return "other";
};
const nextScalePitch = (scale, rootPc, p) => {
  let q = p + 1;
  while (!inScale(scale, rootPc, q)) q++;
  return q;
};

/** Names a set of pitches as a chord (any inversion), or null when it is not a known chord. */
const identifyChord = (pitches) => {
  const pcs = [...new Set(pitches.map(mod12))];
  for (const candidate of pcs) {
    const set = pcs.map((pc) => mod12(pc - candidate)).sort((a, b) => a - b);
    const type = CHORD_TYPES.find(
      (t) => t.intervals.length === set.length && t.intervals.every((iv, i) => iv === set[i])
    );
    if (type) {
      const bass = mod12(Math.min(...pitches));
      return { rootPc: candidate, name: SHARP_NAMES[candidate] + type.suffix, type, inverted: bass !== candidate };
    }
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------------------------

const failures = [];
let checks = 0;
const check = (condition, message) => {
  checks++;
  if (!condition) failures.push(message);
};

// The pitch model must agree with an independent note-name count (E-F and B-C are semitones).
{
  const naturalSteps = ["C", "D", "E", "F", "G", "A", "B"];
  const openNames = { 1: "E", 2: "B", 3: "G", 4: "D", 5: "A", 6: "E" };
  for (const s of [1, 2, 3, 4, 5, 6]) {
    let name = openNames[s];
    let sharp = false;
    for (let f = 0; f <= 24; f++) {
      const counted = PC[name] + (sharp ? 1 : 0);
      check(mod12(pitch(s, f)) === mod12(counted), `pitch model: string ${s} fret ${f}`);
      // Step one semitone by name.
      if (!sharp && name !== "E" && name !== "B") sharp = true;
      else {
        sharp = false;
        name = naturalSteps[(naturalSteps.indexOf(name) + 1) % 7];
      }
    }
  }
}

/**
 * Builds a scale position: on each string, from low E up, every scale note inside the fret window
 * that is higher than the last note taken. When the window misses a scale note between two
 * strings (the B-string shift), it is added with a one-fret stretch just outside the window.
 */
const buildPosition = ({ scale, rootPc, lo, hi }) => {
  const notes = [];
  let last = -Infinity;
  const take = (s, f, stretch = false) => {
    notes.push({ s, f, p: pitch(s, f), stretch });
    last = pitch(s, f);
  };
  for (let s = 6; s >= 1; s--) {
    for (let f = Math.max(lo, 0); f <= hi; f++) {
      const p = pitch(s, f);
      if (p > last && inScale(scale, rootPc, p)) take(s, f);
    }
    if (s === 1) break;
    const needed = nextScalePitch(scale, rootPc, last);
    const nextFirst = [];
    for (let f = Math.max(lo, 0); f <= hi; f++) {
      const p = pitch(s - 1, f);
      if (p > last && inScale(scale, rootPc, p)) nextFirst.push(p);
    }
    if (nextFirst[0] === needed) continue;
    if (needed - TUNING[s] === hi + 1) take(s, hi + 1, true);
    else if (needed - TUNING[s - 1] === lo - 1 && lo - 1 >= 0) {
      // Taken as the first note of the next string.
      notes.push({ s: s - 1, f: lo - 1, p: needed, stretch: true });
      last = needed;
    }
  }
  return notes.sort((a, b) => a.p - b.p);
};

const span = (notes) => {
  const frets = notes.map((n) => n.f);
  return [Math.min(...frets), Math.max(...frets)];
};

const verifyPosition = (label, notes, { scale, rootPc, perString = [2, 3], maxSpan = 4 }) => {
  for (const n of notes) check(inScale(scale, rootPc, n.p), `${label}: ${n.s}/${n.f} is not in the scale`);
  for (let i = 1; i < notes.length; i++) {
    check(
      notes[i].p === nextScalePitch(scale, rootPc, notes[i - 1].p),
      `${label}: gap or duplicate between ${notes[i - 1].s}/${notes[i - 1].f} and ${notes[i].s}/${notes[i].f}`
    );
  }
  const degrees = new Set(notes.map((n) => degreeOf(scale, rootPc, n.p)));
  check(degrees.size === scale.labels.length, `${label}: missing degrees (${[...degrees].join(" ")})`);
  for (const s of [1, 2, 3, 4, 5, 6]) {
    const count = notes.filter((n) => n.s === s).length;
    check(count >= perString[0] && count <= perString[1], `${label}: string ${s} has ${count} notes`);
  }
  const [a, b] = span(notes);
  check(b - a <= maxSpan, `${label}: spans frets ${a}-${b}`);
  const roots = notes.filter((n) => mod12(n.p - rootPc) === 0).length;
  check(roots >= 2, `${label}: only ${roots} root(s)`);
};

const sameNotes = (a, b) =>
  a.length === b.length && a.every((n, i) => n.s === b[i].s && n.f === b[i].f);

/** Every scale note from fret 0 to MAX_FRET must belong to one of the positions (or its octave). */
const verifyCoverage = (label, positions, { scale, rootPc }) => {
  for (const s of [1, 2, 3, 4, 5, 6]) {
    for (let f = 0; f <= MAX_FRET; f++) {
      if (!inScale(scale, rootPc, pitch(s, f))) continue;
      const covered = positions.some((pos) =>
        pos.notes.some((n) => n.s === s && [0, 12, -12].includes(n.f - f))
      );
      check(covered, `${label}: ${s}/${f} is not covered by any position`);
    }
  }
};

// ---------------------------------------------------------------------------------------------
// SVG rendering
// ---------------------------------------------------------------------------------------------

const COLORS = {
  card: "#fbfaf7",
  board: "#f1ebdf",
  boardEdge: "#d9cfbd",
  fret: "#b8ad9a",
  nut: "#3a3530",
  string: "#8a8276",
  inlay: "#ddd2bf",
  text: "#2a2826",
  muted: "#77716a",
  link: "#9b907f",
  root: "#d43f3a",
  third: "#2d6ad3",
  fifth: "#25985a",
  other: "#ffffff",
  otherStroke: "#4a4540",
  blue: "#8a4fd0"
};
const SHAPE_COLORS = { C: "#a35a2a", A: "#5d7d2a", G: "#3f6ea8", E: "#c4880f", D: "#8a5a96" };
const FONT = "'IBM Plex Sans','Segoe UI',Helvetica,Arial,sans-serif";
const LEGEND = {
  root: "Root (1)",
  third: "Third (3 or ♭3)",
  fifth: "Fifth (5)",
  other: "Other degrees",
  blue: "Blue note"
};

const esc = (text) =>
  String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const dot = (x, y, role, label, r = 12.5) => {
  const fill = COLORS[role];
  const stroke = role === "other" ? COLORS.otherStroke : "none";
  const textColor = role === "other" ? COLORS.text : "#ffffff";
  const size = (label.length > 2 ? 0.76 : label.length > 1 ? 0.88 : 1) * r;
  return (
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>` +
    `<text x="${x}" y="${y + size * 0.36}" text-anchor="middle" font-size="${size}" font-weight="700" fill="${textColor}">${esc(label)}</text>`
  );
};

/**
 * Draws a horizontal fretboard seen as in tab: string 1 (high e) on top, frets left to right.
 * notes: [{ s, f, label, role }], muted: string numbers drawn as ×, brackets: shape ranges drawn
 * above the board, links: pairs of notes joined by a dashed line.
 */
const renderBoard = ({
  from,
  to,
  notes,
  title,
  subtitle,
  muted = [],
  brackets = [],
  links = [],
  legend = [],
  fretW
}) => {
  const start = Math.max(from, 1);
  const frets = to - start + 1;
  // Window diagrams are shown at half width, so they get larger strings and dots.
  const compact = frets <= 8;
  const fw = fretW ?? (compact ? 66 : 46);
  const sh = compact ? 38 : 32;
  const r = compact ? 15.5 : 12.5;
  const pad = 22;
  const labelW = 26;
  const openW = from === 0 || muted.length ? 38 : 0;
  const titleH = title ? 44 : 14;

  // Brackets go on rows so overlapping ranges do not collide.
  const rows = [];
  const placed = [...brackets]
    .sort((a, b) => a.from - b.from)
    .map((b) => {
      let row = rows.findIndex((end) => end < b.from);
      if (row === -1) row = rows.length;
      rows[row] = b.to;
      return { ...b, row };
    });
  const bracketH = rows.length ? rows.length * 26 + 6 : 0;

  const nutX = pad + labelW + openW;
  const boardTop = titleH + bracketH + 14;
  const boardW = frets * fw;
  const width = nutX + boardW + pad;
  const stringY = (s) => boardTop + (s - 1) * sh;
  const boardBottom = stringY(6);
  const fretNumY = boardBottom + 30;
  const legendY = fretNumY + 30;
  const height = (legend.length ? legendY + 22 : fretNumY + 16) + 4;
  const cellX = (f) => (f === 0 ? nutX - openW / 2 : nutX + (f - start + 0.5) * fw);
  const cellLeft = (f) => (f === 0 ? nutX - openW + 4 : nutX + (f - start) * fw + 3);
  const cellRight = (f) => (f === 0 ? nutX - 4 : nutX + (f - start + 1) * fw - 3);

  const out = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}">`
  );
  out.push(`<rect width="${width}" height="${height}" rx="14" fill="${COLORS.card}"/>`);
  if (title) {
    out.push(
      `<text x="${pad}" y="29" font-size="16" font-weight="700" fill="${COLORS.text}">${esc(title)}` +
        (subtitle ? `<tspan font-weight="400" fill="${COLORS.muted}" font-size="13">   ${esc(subtitle)}</tspan>` : "") +
        `</text>`
    );
  }

  for (const b of placed) {
    const y = titleH + 6 + b.row * 26;
    const x1 = cellLeft(b.from);
    const x2 = cellRight(b.to);
    const color = b.color ?? COLORS.muted;
    out.push(`<rect x="${x1}" y="${y + 13}" width="${x2 - x1}" height="6" rx="3" fill="${color}"/>`);
    out.push(`<text x="${x1}" y="${y + 9}" font-size="11.5" font-weight="700" fill="${color}">${esc(b.label)}</text>`);
  }

  // Board, inlays, frets, nut.
  out.push(
    `<rect x="${nutX}" y="${boardTop - 14}" width="${boardW}" height="${boardBottom - boardTop + 28}" fill="${COLORS.board}" stroke="${COLORS.boardEdge}"/>`
  );
  const midY = (stringY(3) + stringY(4)) / 2;
  for (let f = start; f <= to; f++) {
    const x = cellX(f);
    if ([3, 5, 7, 9, 15, 17, 19, 21].includes(f)) out.push(`<circle cx="${x}" cy="${midY}" r="7" fill="${COLORS.inlay}"/>`);
    if (f === 12 || f === 24) {
      out.push(`<circle cx="${x}" cy="${(stringY(2) + stringY(3)) / 2}" r="7" fill="${COLORS.inlay}"/>`);
      out.push(`<circle cx="${x}" cy="${(stringY(4) + stringY(5)) / 2}" r="7" fill="${COLORS.inlay}"/>`);
    }
  }
  for (let k = 1; k <= frets; k++) {
    const x = nutX + k * fw;
    out.push(`<line x1="${x}" y1="${boardTop - 14}" x2="${x}" y2="${boardBottom + 14}" stroke="${COLORS.fret}" stroke-width="2"/>`);
  }
  if (start === 1) {
    out.push(`<rect x="${nutX - 3}" y="${boardTop - 15}" width="6" height="${boardBottom - boardTop + 30}" rx="1.5" fill="${COLORS.nut}"/>`);
  } else {
    out.push(`<line x1="${nutX}" y1="${boardTop - 14}" x2="${nutX}" y2="${boardBottom + 14}" stroke="${COLORS.fret}" stroke-width="2"/>`);
  }

  // Strings and their names.
  for (const s of [1, 2, 3, 4, 5, 6]) {
    const y = stringY(s);
    const w = [0, 1, 1.2, 1.5, 1.9, 2.3, 2.7][s];
    out.push(`<line x1="${nutX - openW}" y1="${y}" x2="${nutX + boardW}" y2="${y}" stroke="${COLORS.string}" stroke-width="${w}"/>`);
    out.push(`<text x="${pad + labelW - 10}" y="${y + 4.5}" text-anchor="end" font-size="13" font-weight="700" fill="${COLORS.muted}">${STRING_NAMES[s]}</text>`);
  }
  for (const s of muted) {
    out.push(`<text x="${nutX - openW / 2}" y="${stringY(s) + 5.5}" text-anchor="middle" font-size="17" fill="${COLORS.muted}">×</text>`);
  }

  // Fret numbers.
  if (from === 0) out.push(`<text x="${cellX(0)}" y="${fretNumY}" text-anchor="middle" font-size="12" fill="${COLORS.muted}">0</text>`);
  for (let f = start; f <= to; f++) {
    const marked = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24].includes(f);
    out.push(
      `<text x="${cellX(f)}" y="${fretNumY}" text-anchor="middle" font-size="12" font-weight="${marked ? 700 : 400}" fill="${marked ? COLORS.text : COLORS.muted}">${f}</text>`
    );
  }

  for (const [a, b] of links) {
    out.push(
      `<line x1="${cellX(a.f)}" y1="${stringY(a.s)}" x2="${cellX(b.f)}" y2="${stringY(b.s)}" stroke="${COLORS.link}" stroke-width="2" stroke-dasharray="5 4"/>`
    );
  }
  for (const n of notes) {
    if (n.f < from || n.f > to) throw new Error(`${title}: note ${n.s}/${n.f} outside frets ${from}-${to}`);
    out.push(dot(cellX(n.f), stringY(n.s), n.role, n.label, r));
  }

  if (legend.length) {
    let x = pad + 8;
    for (const role of legend) {
      out.push(dot(x, legendY, role, "", 7));
      out.push(`<text x="${x + 13}" y="${legendY + 4.5}" font-size="12.5" fill="${COLORS.text}">${esc(LEGEND[role])}</text>`);
      x += 30 + LEGEND[role].length * 6.6;
    }
  }
  out.push(`</svg>`);
  return out.join("\n");
};

const svgFiles = new Map();
const save = (name, svg) => svgFiles.set(name, svg);

/** Labels notes with degree and colour for a key. */
const label = (notes, scale, rootPc) =>
  notes.map((n) => ({ ...n, label: degreeOf(scale, rootPc, pitch(n.s, n.f)), role: roleOf(scale, rootPc, pitch(n.s, n.f)) }));

/** Every note of a scale between two frets. */
const allNotes = (scale, rootPc, from = 0, to = MAX_FRET) => {
  const notes = [];
  for (const s of [1, 2, 3, 4, 5, 6]) {
    for (let f = from; f <= to; f++) if (inScale(scale, rootPc, pitch(s, f))) notes.push({ s, f, p: pitch(s, f) });
  }
  return notes;
};

const legendFor = (scale) => {
  const roles = new Set(scale.intervals.map((iv) => roleOf(scale, 0, iv)));
  return ["root", "third", "fifth", "other", "blue"].filter((r) => roles.has(r));
};

/** Window shown around a position: seven frets from one before it, so all diagrams share a scale. */
const windowFor = (notes) => {
  const [a, b] = span(notes);
  const from = a <= 1 ? 0 : a - 1;
  const to = Math.max(from, 1) + 6;
  if (b > to) throw new Error(`position ${a}-${b} does not fit in a 7-fret window`);
  return { from, to };
};

/** Bracket list for the full-neck overview: each shape where it sits, twice if it fits twice. */
const bracketsFor = (positions, prefix) => {
  const list = [];
  for (const pos of positions) {
    const [a, b] = span(pos.notes);
    for (const shift of [-12, 0, 12]) {
      if (a + shift >= 0 && b + shift <= MAX_FRET) {
        list.push({ from: a + shift, to: b + shift, label: `${prefix}${pos.number} · ${pos.shape}`, color: SHAPE_COLORS[pos.shape[0]] });
      }
    }
  }
  return list;
};

// ---------------------------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------------------------

const C = PC.C;
const A = PC.A;

// 1. Natural notes and octave shapes ----------------------------------------------------------

{
  const naturals = [];
  for (const s of [1, 2, 3, 4, 5, 6]) {
    for (let f = 0; f <= 12; f++) {
      const name = Object.keys(PC).find((n) => PC[n] === mod12(pitch(s, f)));
      if (name) naturals.push({ s, f, label: name, role: name === "C" ? "root" : "other" });
    }
  }
  check(naturals.length === 6 * 8, "natural notes: expected 8 per string from fret 0 to 12");
  save(
    "natural-notes",
    renderBoard({ from: 0, to: 12, notes: naturals, title: "Natural notes, frets 0–12", subtitle: "every C in red · empty frets are sharps/flats" })
  );

  const cs = allNotes(SCALES.majorTriad, C).filter((n) => mod12(n.p) === C);
  const at = (s, f) => {
    const n = cs.find((x) => x.s === s && x.f === f);
    check(Boolean(n), `octave shapes: no C at ${s}/${f}`);
    return { s, f };
  };
  // Octave shapes: two strings up and two frets up (three across the B string), same fret two octaves up.
  const links = [
    [at(6, 8), at(4, 10)],
    [at(5, 3), at(3, 5)],
    [at(4, 10), at(2, 13)],
    [at(3, 5), at(1, 8)]
  ];
  for (const [a, b] of links) check(pitch(b.s, b.f) - pitch(a.s, a.f) === 12, `octave shape ${a.s}/${a.f} -> ${b.s}/${b.f} is not an octave`);
  check(pitch(1, 8) - pitch(6, 8) === 24, "6th and 1st string at the same fret are two octaves apart");
  save(
    "octaves-c",
    renderBoard({
      from: 0,
      to: MAX_FRET,
      notes: cs.map((n) => ({ ...n, label: "C", role: "root" })),
      links: [...links, [{ s: 6, f: 8 }, { s: 1, f: 8 }]],
      title: "Every C from fret 0 to 15",
      subtitle: "dashed lines: octave shapes"
    })
  );
}

// 2. The five chord shapes of C major --------------------------------------------------------

/** Voicings from low E to high e; null = string not played. Shape order along the neck: C A G E D. */
const CHORD_SHAPES = [
  { shape: "E", number: 1, voicing: [8, 10, 10, 9, 8, 8], fingers: "1 3 4 2 1 1" },
  { shape: "D", number: 2, voicing: [null, null, 10, 12, 13, 12], fingers: "– – 1 2 4 3" },
  { shape: "C", number: 3, voicing: [null, 15, 14, 12, 13, 12], fingers: "– 4 3 1 2 1" },
  { shape: "A", number: 4, voicing: [null, 3, 5, 5, 5, 3], fingers: "– 1 3 3 3 1" },
  { shape: "G", number: 5, voicing: [8, 7, 5, 5, 5, 8], fingers: "3 2 1 1 1 4" }
];
const voicingNotes = (voicing) =>
  voicing.map((f, i) => (f === null ? null : { s: 6 - i, f, p: pitch(6 - i, f) })).filter(Boolean);
const tabVoicing = (voicing) => voicing.map((f) => (f === null ? "x" : f)).join(" ");

for (const c of CHORD_SHAPES) {
  const notes = voicingNotes(c.voicing);
  const chord = identifyChord(notes.map((n) => n.p));
  check(chord?.name === "C" && !chord.inverted, `${c.shape} shape: voicing is ${chord?.name ?? "not a chord"}`);
  c.rootStrings = notes.filter((n) => mod12(n.p) === C).map((n) => n.s);
  c.notes = notes;
}
{
  // CAGED is the order the shapes meet going up the neck, starting from the open C shape.
  const order = [...CHORD_SHAPES]
    .sort((a, b) => mod12(Math.min(...a.notes.map((n) => n.f))) - mod12(Math.min(...b.notes.map((n) => n.f))))
    .map((c) => c.shape)
    .join("");
  check(order === "CAGED", `chord shapes meet in the order ${order}, not CAGED`);
}

// 3. Scale positions --------------------------------------------------------------------------

/** Fret windows per shape for the key of C (major shapes) and A (minor shapes). */
const MAJOR_WINDOWS = { E: [7, 10], D: [9, 13], C: [12, 15], A: [2, 5], G: [4, 8] };
const MAJOR_PENT_WINDOWS = { E: [7, 10], D: [9, 13], C: [12, 15], A: [2, 5], G: [5, 8] };
const MINOR_WINDOWS = { Em: [4, 8], Dm: [7, 10], Cm: [9, 13], Am: [12, 15], Gm: [2, 5] };
const MINOR_PENT_WINDOWS = { Em: [5, 8], Dm: [7, 10], Cm: [9, 13], Am: [12, 15], Gm: [2, 5] };
const NUMBER = { E: 1, D: 2, C: 3, A: 4, G: 5, Em: 1, Dm: 2, Cm: 3, Am: 4, Gm: 5 };
/** Minor position n sits on the same frets as major position n − 1 of the relative major. */
const RELATIVE = { Em: "G", Dm: "E", Cm: "D", Am: "C", Gm: "A" };

const positionsFor = (scale, rootPc, windows, opts) =>
  Object.entries(windows)
    .map(([shape, [lo, hi]]) => {
      const notes = buildPosition({ scale, rootPc, lo, hi });
      verifyPosition(`${ascii(SHARP_NAMES[rootPc])} ${shape} shape`, notes, { scale, rootPc, ...opts });
      return { shape, number: NUMBER[shape], notes };
    })
    .sort((a, b) => a.number - b.number);

const majorPositions = positionsFor(SCALES.major, C, MAJOR_WINDOWS);
const minorPositions = positionsFor(SCALES.minor, A, MINOR_WINDOWS);
const majorPentPositions = positionsFor(SCALES.majorPent, C, MAJOR_PENT_WINDOWS, { perString: [2, 2], maxSpan: 4 });
const minorPentPositions = positionsFor(SCALES.minorPent, A, MINOR_PENT_WINDOWS, { perString: [2, 2], maxSpan: 4 });
const bluesPositions = positionsFor(SCALES.minorBlues, A, MINOR_PENT_WINDOWS, { perString: [2, 3], maxSpan: 4 });

for (const [label, positions, scale, rootPc] of [
  ["C major", majorPositions, SCALES.major, C],
  ["A minor", minorPositions, SCALES.minor, A],
  ["C major pentatonic", majorPentPositions, SCALES.majorPent, C],
  ["A minor pentatonic", minorPentPositions, SCALES.minorPent, A],
  ["A minor blues", bluesPositions, SCALES.minorBlues, A]
]) {
  verifyCoverage(label, positions, { scale, rootPc });
  const keys = positions.map((p) => p.notes.map((n) => `${n.s}/${n.f}`).join(","));
  check(new Set(keys).size === keys.length, `${label}: duplicate positions`);
}

// Each chord shape must sit inside the scale position of the same name.
for (const c of CHORD_SHAPES) {
  const pos = majorPositions.find((p) => p.shape === c.shape);
  for (const n of c.notes) {
    check(pos.notes.some((m) => m.s === n.s && m.f === n.f), `${c.shape} chord note ${n.s}/${n.f} is outside position ${pos.number}`);
  }
}
// Relative keys: A minor positions are C major positions, note for note.
for (const pos of minorPositions) {
  const rel = majorPositions.find((p) => p.shape === RELATIVE[pos.shape]);
  check(sameNotes(pos.notes, rel.notes), `A minor ${pos.shape} differs from C major ${rel.shape}`);
}
for (const pos of minorPentPositions) {
  const rel = majorPentPositions.find((p) => p.shape === RELATIVE[pos.shape]);
  check(sameNotes(pos.notes, rel.notes), `A minor pentatonic ${pos.shape} differs from C major pentatonic ${rel.shape}`);
}
// Each pentatonic box sits on the frets of the scale position with the same shape.
for (const pos of minorPentPositions) {
  const [a, b] = span(minorPositions.find((p) => p.shape === pos.shape).notes);
  const [c, d] = span(pos.notes);
  check(Math.abs(a - c) <= 1 && Math.abs(b - d) <= 1, `pentatonic ${pos.shape}: frets ${c}-${d} drift from scale position ${a}-${b}`);
}
for (const pos of bluesPositions) {
  const pent = minorPentPositions.find((p) => p.shape === pos.shape);
  const withoutBlue = pos.notes.filter((n) => mod12(n.p - A) !== 6);
  check(sameNotes(withoutBlue, pent.notes), `blues ${pos.shape}: removing ♭5 does not give pentatonic box`);
}

const drawPositions = (slug, positions, scale, rootPc, keyName, prefix) => {
  for (const pos of positions) {
    const { from, to } = windowFor(pos.notes);
    const [a, b] = span(pos.notes);
    save(
      `${slug}-pos${pos.number}`,
      renderBoard({
        from,
        to,
        notes: label(pos.notes, scale, rootPc),
        title: `${keyName} · ${prefix.trim() === "Box" ? "Box" : "Position"} ${pos.number} (${pos.shape} shape)`,
        subtitle: `frets ${a}–${b}`,
        legend: legendFor(scale)
      })
    );
  }
  save(
    `${slug}-neck`,
    renderBoard({
      from: 0,
      to: MAX_FRET,
      notes: label(allNotes(scale, rootPc), scale, rootPc),
      brackets: bracketsFor(positions, prefix),
      title: `${keyName} on the whole neck`,
      subtitle: "frets 0–15 · bars show the five positions",
      legend: legendFor(scale)
    })
  );
};

drawPositions("c-major", majorPositions, SCALES.major, C, "C major", "Pos ");
drawPositions("a-minor", minorPositions, SCALES.minor, A, "A natural minor", "Pos ");
drawPositions("c-major-pent", majorPentPositions, SCALES.majorPent, C, "C major pentatonic", "Pos ");
drawPositions("a-minor-pent", minorPentPositions, SCALES.minorPent, A, "A minor pentatonic", "Box ");
drawPositions("a-blues", bluesPositions, SCALES.minorBlues, A, "A blues", "Box ");

// Chord shape diagrams and the chord-tone map.
for (const c of CHORD_SHAPES) {
  const { from, to } = windowFor(majorPositions.find((p) => p.shape === c.shape).notes);
  const played = new Set(c.notes.map((n) => n.s));
  save(
    `chord-${c.shape.toLowerCase()}`,
    renderBoard({
      from,
      to,
      notes: label(c.notes, SCALES.major, C),
      muted: [1, 2, 3, 4, 5, 6].filter((s) => !played.has(s)),
      title: `C major · ${c.shape} shape`,
      subtitle: tabVoicing(c.voicing),
      legend: ["root", "third", "fifth"]
    })
  );
}
const chordShapeBrackets = [];
for (const c of CHORD_SHAPES) {
  const pos = majorPositions.find((p) => p.shape === c.shape);
  const [a, b] = span(c.notes);
  for (const shift of [-12, 0, 12]) {
    if (a + shift >= 0 && b + shift <= MAX_FRET) {
      chordShapeBrackets.push({ from: a + shift, to: b + shift, label: `${c.shape} shape`, color: SHAPE_COLORS[c.shape] });
    }
  }
  check(Boolean(pos), `${c.shape}: no matching position`);
}
save(
  "c-chord-tones",
  renderBoard({
    from: 0,
    to: MAX_FRET,
    notes: label(allNotes(SCALES.majorTriad, C), SCALES.majorTriad, C),
    brackets: chordShapeBrackets,
    title: "C major chord tones (C, E, G) on the whole neck",
    subtitle: "the five shapes overlap and repeat after 12 frets",
    legend: ["root", "third", "fifth"]
  })
);
save(
  "legend",
  renderBoard({
    from: 7,
    to: 10,
    notes: label(majorPositions[0].notes, SCALES.major, C),
    title: "How to read the diagrams",
    subtitle: "top line = high e, as in tab · numbers = degrees",
    legend: ["root", "third", "fifth", "other", "blue"],
    fretW: 120
  })
);

// 4. Triads on the top three strings ---------------------------------------------------------

const triads = [];
for (let f3 = 0; f3 <= MAX_FRET; f3++) {
  for (let f2 = 0; f2 <= MAX_FRET; f2++) {
    for (let f1 = 0; f1 <= MAX_FRET; f1++) {
      const frets = [f3, f2, f1];
      if (Math.max(...frets) - Math.min(...frets) > 3) continue;
      const ps = [pitch(3, f3), pitch(2, f2), pitch(1, f1)];
      const chord = identifyChord(ps);
      if (chord?.name === "C" && new Set(ps.map(mod12)).size === 3) triads.push({ frets, ps, bass: mod12(ps[0]) });
    }
  }
}
const inversionName = { [C]: "Root position", [PC.E]: "1st inversion", [PC.G]: "2nd inversion" };
// 0-1-0, 5-5-3, 9-8-8 and 12-13-12; the next one (17-17-15) is past fret 15.
check(triads.length === 4, `expected 4 C triads on strings 3-2-1 from fret 0 to 15, found ${triads.length}`);
check(new Set(triads.map((t) => t.bass)).size === 3, "triads: all three inversions must appear");
save(
  "c-triads-top",
  renderBoard({
    from: 0,
    to: MAX_FRET,
    notes: label(
      triads.flatMap((t) => [
        { s: 3, f: t.frets[0] },
        { s: 2, f: t.frets[1] },
        { s: 1, f: t.frets[2] }
      ]),
      SCALES.majorTriad,
      C
    ),
    brackets: triads.map((t) => ({
      from: Math.min(...t.frets),
      to: Math.max(...t.frets),
      label: inversionName[t.bass].replace(" position", "").replace(" inversion", " inv."),
      color: COLORS.muted
    })),
    title: "C major triads on the G, B and e strings",
    subtitle: "three inversions, repeating after 12 frets",
    legend: ["root", "third", "fifth"]
  })
);

// ---------------------------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------------------------

/** Pitch classes of a chord name such as "Am", "F♯m7" or "Cmaj7". */
const chordPcs = (name) => {
  const m = ascii(name).match(/^([A-G])([#b]?)(.*)$/);
  const rootPc = mod12(PC[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0));
  const type = CHORD_TYPES.find((t) => ascii(t.suffix) === m[3]);
  if (!type) throw new Error(`unknown chord ${name}`);
  return type.intervals.map((iv) => mod12(rootPc + iv));
};

/**
 * Parses "s:f[:expected]" tokens. A fret may carry a technique prefix (h, p, /) and the token "|"
 * is a bar line. Chords are "[6:8 5:10 ...]=Name". "@Name" writes the chord being played over
 * above the next note, which must be one of that chord's tones.
 */
const parseTab = (source) => {
  const cols = [];
  const re = /\[([^\]]+)\]=(\S+)|\||@(\S+)|(\d):([hp/]?)(\d+)(?::(\S+))?/g;
  let over = null;
  for (const m of source.matchAll(re)) {
    if (m[0] === "|") cols.push({ bar: true });
    else if (m[3]) over = m[3];
    else if (m[1]) {
      const notes = m[1].trim().split(/\s+/).map((t) => {
        const [s, f] = t.split(":");
        return { s: Number(s), f: Number(f), pre: "" };
      });
      cols.push({ notes, expect: m[2], chord: true });
    } else {
      cols.push({ notes: [{ s: Number(m[4]), f: Number(m[6]), pre: m[5] }], expect: m[7], over });
      over = null;
    }
  }
  return cols;
};

const renderTab = (name, source, { scale, rootPc, header }) => {
  const cols = parseTab(source);
  for (const col of cols) {
    if (col.bar) continue;
    const ps = col.notes.map((n) => pitch(n.s, n.f));
    if (col.chord) {
      const chord = identifyChord(ps);
      // "Name~Shape" checks the chord name but prints the shape it is played with.
      const [expected, shape] = col.expect.split("~");
      const found = chord ? ascii(chord.name) : "?";
      check(found === expected, `tab ${name}: chord is ${found}, expected ${expected}`);
      col.label = shape ? `${shape} shape` : found;
    } else {
      const deg = degreeOf(scale, rootPc, ps[0]);
      col.label = deg ? ascii(deg) : "?";
      check(deg !== null, `tab ${name}: ${col.notes[0].s}/${col.notes[0].f} is outside the scale`);
      if (col.expect) check(col.label === col.expect, `tab ${name}: ${col.notes[0].s}/${col.notes[0].f} is ${col.label}, expected ${col.expect}`);
      if (col.over) check(chordPcs(col.over).includes(mod12(ps[0])), `tab ${name}: ${col.notes[0].s}/${col.notes[0].f} is not a tone of ${col.over}`);
    }
  }
  const lines = Object.fromEntries([1, 2, 3, 4, 5, 6].map((s) => [s, `${STRING_NAMES[s]}|-`]));
  let degrees = "   ";
  let chords = "   ";
  for (const col of cols) {
    if (col.bar) {
      for (const s of [1, 2, 3, 4, 5, 6]) lines[s] += "|-";
      degrees += "  ";
      chords += "  ";
      continue;
    }
    if (col.over) chords = chords.padEnd(degrees.length) + ascii(col.over);
    const cells = Object.fromEntries([1, 2, 3, 4, 5, 6].map((s) => {
      const n = col.notes.find((x) => x.s === s);
      return [s, n ? `${n.pre}${n.f}` : ""];
    }));
    const w = Math.max(...Object.values(cells).map((c) => c.length), col.label.length);
    for (const s of [1, 2, 3, 4, 5, 6]) lines[s] += cells[s].padEnd(w, "-") + "--";
    degrees += col.label.padEnd(w) + "  ";
  }
  const body = [1, 2, 3, 4, 5, 6].map((s) => `${lines[s]}|`).join("\n");
  const top = chords.trim() ? chords.trimEnd() : header ?? null;
  return ["```text", top, body, degrees.trimEnd(), "```"].filter((l) => l !== null).join("\n");
};

// Each bar starts on the 3rd of its chord (E over C, C over Am, A over F, B over G), then resolves to C.
const TARGET_TONES =
  "@C 3:9:3 2:8:5 1:8:1 2:10:6 | @Am 4:10:1 3:9:3 2:10:6 3:7:2 | @F 2:10:6 1:8:1 3:10:4 2:8:5 | @G 1:7:7 2:8:5 3:7:2 1:10:2 | @C 1:8:1";

const tabOfPosition = (notes) => notes.map((n) => `${n.s}:${n.f}`).join(" ");
const pos1 = majorPositions.find((p) => p.number === 1).notes;

const TABS = {
  "tab-c-major-pos1": renderTab("C major Pos 1", tabOfPosition(pos1), { scale: SCALES.major, rootPc: C }),
  // Diatonic thirds: each scale note followed by the note two steps above it.
  "tab-c-major-thirds": renderTab(
    "C major thirds",
    pos1
      .slice(1, 9)
      .map((n, i) => `${n.s}:${n.f} ${pos1[i + 3].s}:${pos1[i + 3].f}`)
      .join(" "),
    { scale: SCALES.major, rootPc: C }
  ),
  "tab-caged-cycle": renderTab(
    "CAGED cycle",
    [
      "[5:3 4:2 3:0 2:1 1:0]=C~C",
      "[5:3 4:5 3:5 2:5 1:3]=C~A",
      "[6:8 5:7 4:5 3:5 2:5 1:8]=C~G",
      "[6:8 5:10 4:10 3:9 2:8 1:8]=C~E",
      "[4:10 3:12 2:13 1:12]=C~D",
      "[5:15 4:14 3:12 2:13 1:12]=C~C"
    ].join(" | "),
    { scale: SCALES.major, rootPc: C, header: "   C major, five times up the neck" }
  ),
  "tab-lick-minor-pent": renderTab(
    "minor pentatonic lick",
    "1:8:b3 1:5:1 2:8:b7 2:5:5 | 3:7:4 3:5:b3 4:7:1 4:5:b7 | 4:7:1",
    { scale: SCALES.minorPent, rootPc: A }
  ),
  "tab-lick-blues": renderTab(
    "blues lick",
    "5:5:4 5:h6:b5 5:h7:5 4:5:b7 4:7:1 | 3:5:b3 3:7:4 3:h8:b5 3:p7:4 3:p5:b3 | 4:7:1",
    { scale: SCALES.minorBlues, rootPc: A }
  ),
  "tab-lick-major-blues": renderTab(
    "major blues lick",
    "4:7:6 4:10:1 3:7:2 3:8:b3 3:h9:3 | 2:8:5 2:10:6 1:8:1 2:10:6 2:8:5 | 3:9:3",
    { scale: SCALES.majorBlues, rootPc: C }
  ),
  "tab-progression-pop": renderTab(
    "I-vi-IV-V",
    [
      "[6:8 5:10 4:10 3:9 2:8 1:8]=C",
      "[4:7 3:9 2:10 1:8]=Am",
      "[5:8 4:10 3:10 2:10 1:8]=F",
      "[5:10 4:9 3:7 2:8 1:7]=G"
    ].join(" | "),
    { scale: SCALES.major, rootPc: C }
  ),
  "tab-progression-251": renderTab(
    "ii-V-I",
    ["[5:5 4:7 3:5 2:6 1:5]=Dm7", "[6:3 5:5 4:3 3:4 2:3 1:3]=G7", "[5:3 4:5 3:4 2:5 1:3]=Cmaj7"].join(" | "),
    { scale: SCALES.major, rootPc: C }
  ),
  "tab-target-tones": renderTab(
    "target chord tones",
    TARGET_TONES,
    { scale: SCALES.major, rootPc: C }
  )
};
// The target-tone line must start every chord change on the 3rd of the chord.
{
  // The last bar resolves to the root; the four changes before it start on the 3rd.
  const starts = parseTab(TARGET_TONES).filter((c) => c.over).slice(0, -1);
  check(starts.length === 4, "target tones: expected four chord changes before the resolution");
  for (const col of starts) {
    const n = col.notes[0];
    check(mod12(pitch(n.s, n.f)) === chordPcs(col.over)[1], `target tones: ${n.s}/${n.f} is not the 3rd of ${col.over}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------------------------

const ROMAN = ["I", "ii", "iii", "IV", "V", "vi", "vii°"];
const FUNCTION = ["Tonic", "Subdominant", "Tonic", "Subdominant", "Dominant", "Tonic", "Dominant"];
const diatonic = SCALES.major.intervals.map((iv, i) => {
  const stack = (n) => Array.from({ length: n }, (_, k) => SCALES.major.intervals[(i + 2 * k) % 7] + (i + 2 * k >= 7 ? 12 : 0));
  const triad = identifyChord(stack(3).map((x) => 60 + x));
  const seventh = identifyChord(stack(4).map((x) => 60 + x));
  check(mod12(triad.rootPc) === mod12(iv) && !triad.inverted, `diatonic ${ROMAN[i]}: wrong root`);
  const notes = stack(4).map((x) => SHARP_NAMES[mod12(x)]);
  return { roman: ROMAN[i], triad, seventh, notes };
});
check(
  diatonic.map((d) => d.triad.type.suffix).join(",") === ",m,m,,,m,dim",
  "diatonic triads of the major scale must be maj min min maj maj min dim"
);
check(
  diatonic.map((d) => d.seventh.type.suffix).join(",") === "maj7,m7,m7,maj7,7,m7,m7♭5",
  "diatonic sevenths must be maj7 m7 m7 maj7 7 m7 m7♭5"
);
const diatonicTable = [
  "| Degree | Triad | Notes | Seventh chord | Function |",
  "| --- | --- | --- | --- | --- |",
  ...diatonic.map(
    (d, i) => `| ${d.roman} | ${d.triad.name} (${d.triad.type.quality}) | ${d.notes.slice(0, 3).join(" – ")} | ${d.seventh.name} | ${FUNCTION[i]} |`
  )
].join("\n");

const KEYS = ["C", "G", "D", "A", "E", "B", "F♯", "D♭", "A♭", "E♭", "B♭", "F"];
const KEY_PC = { C: 0, G: 7, D: 2, A: 9, E: 4, B: 11, "F♯": 6, "D♭": 1, "A♭": 8, "E♭": 3, "B♭": 10, F: 5 };
const MINOR_NAMES = { 9: "Am", 4: "Em", 11: "Bm", 6: "F♯m", 1: "C♯m", 8: "G♯m", 3: "D♯m", 10: "B♭m", 5: "Fm", 0: "Cm", 7: "Gm", 2: "Dm" };
/** Lowest fretted copy of each position (first fret ≥ 1), as in the source manual. */
const placeIn = (keyPc, notes) => {
  const [a, b] = span(notes);
  let shift = keyPc;
  while (a + shift - 12 >= 1) shift -= 12;
  while (a + shift < 1) shift += 12;
  return [a + shift, b + shift];
};
const transposeRows = KEYS.map((key) => {
  const pc = KEY_PC[key];
  const cells = majorPositions.map((pos) => placeIn(pc, pos.notes));
  // Check: the shifted E shape's root on the low E string lands on the key note.
  const eRoot = CHORD_SHAPES[0].voicing[0] + cells[0][0] - span(majorPositions[0].notes)[0];
  check(mod12(pitch(6, eRoot)) === pc, `transpose ${key}: E-shape root is not ${key}`);
  const relative = MINOR_NAMES[mod12(pc + 9)];
  // Spelling: the relative minor is the 6th degree, five letter names above the key.
  const letters = "CDEFGAB";
  check(letters.indexOf(relative[0]) === (letters.indexOf(key[0]) + 5) % 7, `transpose ${key}: relative minor spelled ${relative}`);
  return { key, pc, cells, relative, eRoot };
});
// Cross-check against the table printed in the source manual (B.4).
{
  const manual = {
    C: ["7-10", "9-13", "12-15", "2-6", "4-8"],
    G: ["2-5", "4-8", "7-10", "9-13", "11-15"],
    D: ["9-12", "11-15", "2-5", "4-8", "6-10"],
    A: ["4-7", "6-10", "9-12", "11-15", "1-5"],
    E: ["11-14", "1-5", "4-7", "6-10", "8-12"],
    B: ["6-9", "8-12", "11-14", "1-5", "3-7"],
    F: ["12-15", "2-6", "5-8", "7-11", "9-13"]
  };
  for (const row of transposeRows) {
    if (!manual[row.key]) continue;
    const mine = row.cells.map(([a, b]) => `${a}-${b}`);
    check(mine.join() === manual[row.key].join(), `transpose ${row.key}: ${mine.join(" ")} vs manual ${manual[row.key].join(" ")}`);
  }
}
const transposeTable = [
  "| Key | Relative minor | Pos 1 · E | Pos 2 · D | Pos 3 · C | Pos 4 · A | Pos 5 · G |",
  "| --- | --- | --- | --- | --- | --- | --- |",
  ...transposeRows.map(
    (r) => `| **${r.key}** | ${r.relative} | ${r.cells.map(([a, b]) => `${a}–${b}`).join(" | ")} |`
  )
].join("\n");

const shapeTable = [
  "| Position | Shape | Frets | Voicing (low E → high e) | Fingers | Roots on strings |",
  "| --- | --- | --- | --- | --- | --- |",
  ...CHORD_SHAPES.map((c) => {
    const [a, b] = span(c.notes);
    return `| ${c.number} | ${c.shape} | ${a}–${b} | \`${tabVoicing(c.voicing)}\` | ${c.fingers} | ${c.rootStrings.sort((x, y) => y - x).join(", ")} |`;
  })
].join("\n");

const positionTable = (positions, rootPc, scale) =>
  [
    "| Position | Shape | Frets | Roots (string / fret) |",
    "| --- | --- | --- | --- |",
    ...positions.map((pos) => {
      const [a, b] = span(pos.notes);
      const roots = pos.notes.filter((n) => mod12(n.p - rootPc) === 0).map((n) => `${n.s}/${n.f}`);
      const stretch = pos.notes.filter((n) => n.stretch).map((n) => `${STRING_NAMES[n.s]} string fret ${n.f}`);
      check(roots.every((r) => degreeOf(scale, rootPc, pitch(...r.split("/").map(Number))) === "1"), "root table");
      return `| ${pos.number} | ${pos.shape} | ${a}–${b}${stretch.length ? ` (stretch: ${stretch.join(", ")})` : ""} | ${roots.join(" · ")} |`;
    })
  ].join("\n");

const REGIONS = {
  ...TABS,
  "table-shapes": shapeTable,
  "table-c-major-positions": positionTable(majorPositions, C, SCALES.major),
  "table-relative": [
    "| A minor position | Same frets as C major | Frets |",
    "| --- | --- | --- |",
    ...minorPositions.map((p) => {
      const rel = majorPositions.find((m) => m.shape === RELATIVE[p.shape]);
      const [a, b] = span(p.notes);
      return `| ${p.number} · ${p.shape} | ${rel.number} · ${rel.shape} | ${a}–${b} |`;
    })
  ].join("\n"),
  "table-pentatonic": [
    "| Box | A minor shape | Same notes as C major pent. | Frets |",
    "| --- | --- | --- | --- |",
    ...minorPentPositions.map((p) => {
      const rel = majorPentPositions.find((m) => m.shape === RELATIVE[p.shape]);
      const [a, b] = span(p.notes);
      return `| ${p.number} | ${p.shape} | Pos ${rel.number} · ${rel.shape} | ${a}–${b} |`;
    })
  ].join("\n"),
  "table-diatonic": diatonicTable,
  "table-transpose": transposeTable
};

// ---------------------------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------------------------

if (failures.length) {
  console.error(`✗ ${failures.length} of ${checks} checks failed:`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
for (const [name, svg] of svgFiles) writeFileSync(join(outDir, `${name}.svg`), svg + "\n");

let post = readFileSync(postPath, "utf8");
for (const [name, content] of Object.entries(REGIONS)) {
  const re = new RegExp(`<!-- gen:${name} -->[\\s\\S]*?<!-- /gen -->`);
  if (re.test(post)) post = post.replace(re, `<!-- gen:${name} -->\n\n${content}\n\n<!-- /gen -->`);
  else console.warn(`  (region ${name} is not used in the post)`);
}
writeFileSync(postPath, post);

console.log(`✓ ${checks} checks passed`);
console.log(`  ${svgFiles.size} diagrams in public/images/caged/, ${Object.keys(REGIONS).length} generated regions`);
