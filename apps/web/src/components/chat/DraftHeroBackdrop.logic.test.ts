import { describe, expect, it } from "vite-plus/test";

import { BACKDROP_DOT_STRIDE, buildBackdropDots } from "./DraftHeroBackdrop.logic";

function countByColumn(cols: number, rows: number) {
  const { dots, count } = buildBackdropDots(cols, rows);
  const perColumn = new Array<number>(cols).fill(0);
  for (let index = 0; index < count; index += 1) {
    const row = dots[index * BACKDROP_DOT_STRIDE + 1] ?? 0;
    // Skip the cloud band; only the terrain along the floor is compared.
    if (row > rows * 0.5) perColumn[dots[index * BACKDROP_DOT_STRIDE] ?? 0]! += 1;
  }
  return perColumn;
}

describe("buildBackdropDots", () => {
  it("returns nothing for an empty grid", () => {
    expect(buildBackdropDots(0, 40).count).toBe(0);
  });

  it("is deterministic and stays inside the grid", () => {
    const first = buildBackdropDots(200, 120);
    const second = buildBackdropDots(200, 120);
    expect(Array.from(first.dots)).toEqual(Array.from(second.dots));
    for (let index = 0; index < first.count; index += 1) {
      expect(first.dots[index * BACKDROP_DOT_STRIDE]).toBeLessThan(200);
      expect(first.dots[index * BACKDROP_DOT_STRIDE + 1]).toBeLessThan(120);
    }
  });

  it("moves with time", () => {
    const still = buildBackdropDots(200, 120, 3);
    expect(Array.from(buildBackdropDots(200, 120, 3).dots)).toEqual(Array.from(still.dots));
    expect(Array.from(buildBackdropDots(200, 120, 4).dots)).not.toEqual(Array.from(still.dots));
  });

  it("keeps the middle, where the composer sits, lighter than the edges", () => {
    const perColumn = countByColumn(240, 150);
    const sum = (from: number, to: number) =>
      perColumn.slice(from, to).reduce((total, value) => total + value, 0);
    expect(sum(90, 150)).toBeLessThan(sum(0, 60));
    expect(sum(90, 150)).toBeLessThan(sum(180, 240));
  });
});
