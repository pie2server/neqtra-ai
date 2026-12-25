import { FRAME_SECONDS, LEAD, TRAIL, TRAIL_START } from './liquidCurve';

/** Seconds from one resting state to the other. */
export const DURATION = (TRAIL_START + TRAIL.length - 1) * FRAME_SECONDS;

type Point = [x: number, y: number];

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const catmull = (a: number, b: number, c: number, d: number, k: number) =>
  b + 0.5 * k * (c - a + k * (2 * a - 5 * b + 4 * c - d + k * (3 * (b - c) + d - a)));

/** One traced edge at a moment in time, as nine shares of the card, 0 to 1. */
function sample(rows: number[][], frame: number): number[] {
  const at = Math.min(rows.length - 1, Math.max(0, frame));
  const i = Math.floor(at);
  const row = (n: number) => rows[Math.min(rows.length - 1, Math.max(0, n))];
  return row(i).map((_, p) => catmull(row(i - 1)[p], row(i)[p], row(i + 1)[p], row(i + 2)[p], at - i) / 1000);
}

export const leadEdge = (t: number) => sample(LEAD, t / FRAME_SECONDS);
export const trailEdge = (t: number) => sample(TRAIL, t / FRAME_SECONDS - TRAIL_START);

/** How far the spheres have travelled, 0 to 1, in the same video. */
const TRAVEL = [0, 0, 0.01, 0.03, 0.07, 0.11, 0.17, 0.21, 0.26, 0.33, 0.39, 0.45, 0.51, 0.57, 0.62, 0.66, 0.71, 0.77, 0.82, 0.86, 0.89, 0.92, 0.945, 0.965, 0.98, 0.99, 1];
export function travel(t: number): number {
  const at = Math.min(TRAVEL.length - 1, Math.max(0, t / FRAME_SECONDS));
  const i = Math.min(TRAVEL.length - 2, Math.floor(at));
  return lerp(TRAVEL[i], TRAVEL[i + 1], at - i);
}

/** The old welcome text is gone before the surface covers the card; the new one follows it out. */
export const oldTextOpacity = (t: number) => clamp01(1 - (t - 0.08) / 0.34);
export const newTextOpacity = (t: number) => clamp01((t - 1.1) / 0.42);

export interface Stage {
  width: number;
  height: number;
  /** Side by side on wide screens, stacked on phones. */
  stacked: boolean;
  /** Height of the green panel when stacked. */
  panel: number;
  /** True while the surface travels back to sign-in. */
  mirrored: boolean;
}

/**
 * Turns a traced point into pixels. The video shows two equal halves. When stacked, the green panel
 * is smaller than the form, so each edge is stretched to rest where its own panel ends.
 */
export function place(s: Stage, edge: 'lead' | 'trail', u: number, v: number): Point {
  if (!s.stacked) return [(s.mirrored ? 1 - u : u) * s.width, v * s.height];
  const share = edge === 'lead' ? s.panel / s.height : 1 - s.panel / s.height;
  const along = u < 0.5 ? u * 2 * share : share + (u - 0.5) * 2 * (1 - share);
  return [v * s.width, (s.mirrored ? 1 - along : along) * s.height];
}

const edgePoints = (s: Stage, edge: 'lead' | 'trail', values: number[]) =>
  values.map((u, i) => place(s, edge, u, i / (values.length - 1)));

const n = (x: number) => x.toFixed(1);
/** A smooth line through the points, continuing from the current position. */
function curve(p: Point[]): string {
  let d = '';
  for (let i = 0; i < p.length - 1; i += 1) {
    const [a, b, c, e] = [p[i - 1] ?? p[i], p[i], p[i + 1], p[i + 2] ?? p[i + 1]];
    d += `C${n(b[0] + (c[0] - a[0]) / 6)} ${n(b[1] + (c[1] - a[1]) / 6)} ${n(c[0] - (e[0] - b[0]) / 6)} ${n(c[1] - (e[1] - b[1]) / 6)} ${n(c[0])} ${n(c[1])}`;
  }
  return d;
}
const open = (p: Point[]) => `M${n(p[0][0])} ${n(p[0][1])}${curve(p)}`;
const join = (a: Point[], b: Point[]) => {
  const back = [...b].reverse();
  return `${open(a)}L${n(back[0][0])} ${n(back[0][1])}${curve(back)}Z`;
};

/** Every shape for one moment of the transition. */
export function shapes(s: Stage, t: number) {
  const lead = edgePoints(s, 'lead', leadEdge(t));
  const trail = edgePoints(s, 'trail', trailEdge(t));
  const start = edgePoints(s, 'trail', Array(9).fill(-0.35));
  const end = edgePoints(s, 'lead', Array(9).fill(1.35));
  return {
    surface: join(lead, trail),
    leadLine: open(lead),
    trailLine: open(trail),
    /** What the surface has not reached yet, and what it has already left. */
    ahead: join(lead, end),
    behind: join(trail, start),
  };
}

/**
 * Droplets: [start, edge, across, speed, drift, length, tilt, life]; lengths in shares of the card.
 * The front edge throws its drops ahead. Those at the back edge hang on to it and fall behind.
 */
const DROPS: Array<[number, 'lead' | 'trail', number, number, number, number, number, number]> = [
  [0.27, 'lead', 0.52, 1.7, 0.05, 0.034, 28, 0.72],
  [0.33, 'lead', 0.55, 1.4, 0.07, 0.016, 40, 0.62],
  [0.33, 'lead', 0.48, 1.35, -0.05, 0.015, -12, 0.6],
  [0.45, 'lead', 0.48, 1.45, 0.03, 0.028, 8, 0.6],
  [0.46, 'lead', 0.45, 1.5, -0.22, 0.02, -50, 0.56],
  [0.48, 'lead', 0.54, 1.4, 0.12, 0.018, 35, 0.52],
  [0.3, 'lead', 0.13, 1.35, 0.03, 0.012, -8, 0.6],
  [0.36, 'lead', 0.88, 1.45, 0.12, 0.018, 38, 0.6],
  [0.5, 'lead', 0.76, 1.4, -0.02, 0.018, -30, 0.45],
  [0.94, 'trail', 0.15, 0.02, 0.0, 0.01, 0, 0.62],
  [0.98, 'trail', 0.3, 0.05, 0.0, 0.015, 25, 0.66],
  [1.04, 'trail', 0.42, 0.05, 0.0, 0.017, 20, 0.66],
  [1.08, 'trail', 0.5, 0.03, 0.02, 0.01, 0, 0.66],
  [1.1, 'trail', 0.58, 0.07, 0.0, 0.015, 25, 0.7],
  [1.14, 'trail', 0.68, 0.06, 0.0, 0.017, 20, 0.7],
  [1.2, 'trail', 0.84, 0.03, 0.0, 0.011, 0, 0.6],
];
export const DROP_COUNT = DROPS.length;

/** SVG transform and size of one droplet, or null while it does not exist. */
export function droplet(s: Stage, index: number, t: number) {
  const [start, edge, across, speed, drift, length, tilt, life] = DROPS[index];
  const age = t - start;
  if (age <= 0 || age >= life) return null;
  const v = across + drift * age + 0.05 * age * age;
  const at = (values: number[]) => {
    const i = Math.min(7, Math.floor(v * 8));
    return lerp(values[i], values[i + 1], v * 8 - i);
  };
  const u =
    edge === 'lead'
      ? at(leadEdge(start)) - 0.02 + (speed * (1 - Math.exp(-3.2 * age))) / 3.2
      : at(trailEdge(t)) - 0.012 - speed * age;
  const [x, y] = place(s, edge, u, v);
  const size = Math.min(1, age / 0.1, (life - age) / 0.2) * length * (s.stacked ? 1.5 : 1) * s.width;
  return { x, y, rx: size, ry: size * 0.5, tilt: s.stacked ? 90 - tilt : s.mirrored ? -tilt : tilt };
}
