import { describe, expect, it } from "vitest";
import { carouselPages } from "@/features/viewer/useCarousel";
import { clampView, fill, fit, FIT, MAX_ZOOM, panByKey, zoomAt } from "@/features/viewer/zoom";

const stage = { width: 1000, height: 600 };

describe("fitting", () => {
  it("shrinks to the box and never enlarges", () => {
    expect(fit({ width: 4000, height: 3000 }, stage)).toEqual({ width: 800, height: 600 });
    expect(fit({ width: 3000, height: 1000 }, stage)).toEqual({ width: 1000, height: 1000 / 3 });
    expect(fit({ width: 320, height: 240 }, stage)).toEqual({ width: 320, height: 240 });
  });

  it("enlarges a thumbnail that stands for a larger original", () => {
    expect(fill({ width: 360, height: 270 }, stage)).toEqual({ width: 800, height: 600 });
  });
});

describe("zooming", () => {
  const fitted = { width: 800, height: 600 };

  it("keeps the point under the pointer in place", () => {
    const point = { x: 150, y: -100 };
    const a = zoomAt(FIT, 2, point, fitted, stage);
    const b = zoomAt(a, 1.5, point, fitted, stage);
    expect(b.scale).toBe(3);
    // Where the pointer is in the picture, as a share of its size.
    const under = (v: typeof a) => [(point.x - v.x) / v.scale, (point.y - v.y) / v.scale];
    expect(under(b)[0]).toBeCloseTo(150);
    expect(under(b)[1]).toBeCloseTo(-100);
  });

  it("stays between fit and 8 times, and fit is centred again", () => {
    const far = zoomAt(FIT, 100, { x: 0, y: 0 }, fitted, stage);
    expect(far.scale).toBe(MAX_ZOOM);
    const off = { ...far, x: 900, y: 900 };
    expect(zoomAt(off, 1 / 100, { x: 300, y: 200 }, fitted, stage)).toEqual(FIT);
  });

  it("does not pan past the picture's edge, or along a side that fits", () => {
    const view = { scale: 2, x: 5000, y: -5000 };
    expect(clampView(view, fitted, stage)).toEqual({ scale: 2, x: 300, y: -300 });
    expect(clampView({ ...view, scale: 1.2 }, fitted, stage)).toEqual({ scale: 1.2, x: 0, y: -60 });
  });

  it("pans towards the side the arrow names", () => {
    const view = { scale: 2, x: 0, y: 0 };
    expect(panByKey("ArrowRight", view, fitted, stage)).toEqual({ scale: 2, x: -80, y: 0 });
    expect(panByKey("ArrowUp", view, fitted, stage)).toEqual({ scale: 2, x: 0, y: 80 });
    expect(panByKey("a", view, fitted, stage)).toBeNull();
  });
});

describe("carouselPages (spec 10.5)", () => {
  it("loads the next page within 5 items of an edge, and keeps at most three", () => {
    expect(carouselPages([], 50, 1000)).toEqual([0]);
    expect(carouselPages([], 94, 1000)).toEqual([0]);
    expect(carouselPages([], 95, 1000)).toEqual([0, 1]);
    expect(carouselPages([0, 1], 104, 1000)).toEqual([0, 1]);
    expect(carouselPages([0, 1], 195, 1000)).toEqual([0, 1, 2]);
    expect(carouselPages([0, 1, 2], 200, 1000)).toEqual([1, 2]);
    expect(carouselPages([], 98, 99)).toEqual([0]);
    expect(carouselPages([], 999, 1000)).toEqual([9]);
  });

  it("returns the same list when nothing changes", () => {
    const kept = [0, 1];
    expect(carouselPages(kept, 120, 1000)).toBe(kept);
  });

  it("holds at most three pages over a long walk", () => {
    let pages: readonly number[] = [];
    for (let i = 0; i < 1000; i++) {
      pages = carouselPages(pages, i, 1000);
      expect(pages).toContain(Math.floor(i / 100));
      expect(pages.length).toBeLessThanOrEqual(3);
    }
  });
});
