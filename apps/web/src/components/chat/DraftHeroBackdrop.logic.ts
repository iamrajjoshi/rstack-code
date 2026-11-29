/** Grid pitch of the backdrop in CSS pixels. */
export const BACKDROP_CELL_PX = 6;
export const BACKDROP_DOT_STRIDE = 4;

const CLOUD_MIN_COLS = 220;

const BAYER_4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
] as const;

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function valueNoise(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const t = f * f * (3 - 2 * f);
  return hash(i) * (1 - t) + hash(i + 1) * t;
}

function ridge(x: number): number {
  return valueNoise(x) * 0.55 + valueNoise(x * 2.7 + 40) * 0.3 + valueNoise(x * 7.3 + 90) * 0.15;
}

function dithered(density: number, col: number, row: number): boolean {
  return density * 16 > (BAYER_4[row & 3]?.[col & 3] ?? 0) + 0.5;
}

export interface BackdropDots {
  /** Flat `[col, row, alpha, accent]` records; rows count down from the top, accent is 0 or 1. */
  readonly dots: Float32Array;
  readonly count: number;
}

/**
 * A dithered landscape: ridges rise at both edges and dip under the centered
 * composer, with a small cloud band on the left. Deterministic for a grid size
 * and time; advancing `seconds` rolls waves through the ridges and drifts the cloud.
 * Pass the previous result's `dots` as `reuse` to avoid reallocating every frame.
 */
export function buildBackdropDots(
  cols: number,
  rows: number,
  seconds = 0,
  reuse?: Float32Array,
): BackdropDots {
  if (cols <= 0 || rows <= 0) return { dots: new Float32Array(0), count: 0 };
  const size = cols * rows * BACKDROP_DOT_STRIDE;
  const dots = reuse?.length === size ? reuse : new Float32Array(size);
  let count = 0;
  const push = (col: number, row: number, alpha: number, accent: boolean) => {
    const offset = count * BACKDROP_DOT_STRIDE;
    dots[offset] = col;
    dots[offset + 1] = row;
    dots[offset + 2] = alpha;
    dots[offset + 3] = accent ? 1 : 0;
    count += 1;
  };

  for (let col = 0; col < cols; col += 1) {
    const u = cols === 1 ? 0.5 : col / (cols - 1);
    const edge = Math.abs(u * 2 - 1) ** 1.6;
    // Two swells travelling in opposite directions, taller toward the edges.
    const swell =
      (0.022 * Math.sin(col / 16 - seconds * 0.9) + 0.014 * Math.sin(col / 6.5 + seconds * 1.3)) *
      (0.5 + edge);
    // Fixed feature size in cells, so wider windows reveal more terrain instead of stretching it.
    const height =
      rows *
      (0.05 +
        0.1 * ridge(col / 34 + seconds * 0.04) +
        edge * (0.1 + 0.36 * ridge(col / 21 + 7 - seconds * 0.03)) +
        swell +
        // Per-column jitter breaks the ridge into a skyline of dotted bars.
        0.035 * hash(col * 1.7 + 11));
    const columnAlpha = 0.4 + 0.6 * hash(col * 3.1 + 5);
    const top = Math.max(0, Math.floor(rows - height));
    for (let row = top; row < rows; row += 1) {
      const depth = (row - (rows - height)) / Math.max(1, height);
      // Sparse at the ridge line, filling in just below it, then thinning toward the floor.
      const density = Math.min(1, 0.2 + depth * 6) * (1 - 0.6 * depth);
      if (!dithered(density, col, row)) continue;
      // A few stray accent dots along the ridge line.
      const accent = depth < 0.25 && hash(col * 91.7 + row * 13.3) > 0.94;
      push(col, row, accent ? 0.9 : columnAlpha * (1 - 0.6 * depth), accent);
    }
  }

  // The cloud lives in the side margin; narrow windows have none to spare beside the composer.
  if (cols < CLOUD_MIN_COLS) return { dots, count };
  const cloudCols = 38;
  const cloudRow = Math.floor(rows * 0.42 + 1.5 * Math.sin(seconds * 0.25));
  const cloudStart = Math.floor(cols * 0.015 + 3 * (1 + Math.sin(seconds * 0.11)));
  for (let c = 0; c < cloudCols; c += 1) {
    const span = Math.sin((c / cloudCols) * Math.PI);
    const thickness = Math.round(span * (2 + 5 * valueNoise(c / 5 + 300 + seconds * 0.2)));
    for (let r = -thickness; r <= 1; r += 1) {
      const col = cloudStart + c;
      const row = cloudRow + r;
      if (col >= cols || row < 0 || row >= rows) continue;
      const density = r === 1 ? 0.9 * span : 0.5 * span * (1 + r / (thickness + 1));
      if (dithered(density, col + 2, row + 1)) push(col, row, 0.55, false);
    }
  }

  return { dots, count };
}
