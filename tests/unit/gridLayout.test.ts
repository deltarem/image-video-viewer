// Grid geometry, keyboard movement and page bookkeeping (spec 9.5), and card wording (brand 10).
import { describe, expect, it } from "vitest";
import {
  gridLayout,
  moveIndex,
  PADDING,
  pagesForRows,
  retainPages,
} from "@/features/browser/gridLayout";
import { formatDuration, splitName } from "@/features/browser/text";

describe("gridLayout", () => {
  it("follows the column formula and fills the width", () => {
    const at = (inner: number) => gridLayout(inner + PADDING * 2, true);
    expect(at(167).columns).toBe(1);
    expect(at(343).columns).toBe(1);
    expect(at(344).columns).toBe(2); // 2 x 168 + 8
    expect(at(1272).columns).toBe(7);
    for (const inner of [300, 344, 800, 1272, 3800]) {
      const { columns, cardSize } = at(inner);
      expect(columns).toBe(Math.max(1, Math.floor((inner + 8) / 176)));
      const used = columns * cardSize + (columns - 1) * 8;
      expect(inner - used).toBeGreaterThanOrEqual(0);
      expect(inner - used).toBeLessThan(columns);
    }
  });

  it("only adds the folder line in recursive mode", () => {
    expect(gridLayout(900, true).rowHeight - gridLayout(900, false).rowHeight).toBe(16);
  });
});

describe("moveIndex", () => {
  // 23 items in 5 columns: rows 0 to 3 are full, row 4 holds 20, 21 and 22.
  const move = (key: string, from: number) => moveIndex(key, from, 23, 5, 3);
  it.each([
    ["ArrowRight", 4, 5],
    ["ArrowRight", 22, 22],
    ["ArrowLeft", 5, 4],
    ["ArrowLeft", 0, 0],
    ["ArrowDown", 3, 8],
    ["ArrowDown", 19, 22], // nothing below in this column: the last item
    ["ArrowDown", 21, 21],
    ["ArrowUp", 8, 3],
    ["ArrowUp", 3, 3],
    ["PageDown", 1, 16],
    ["PageDown", 16, 22],
    ["PageUp", 16, 1],
    ["PageUp", 7, 2],
    ["Home", 14, 0],
    ["End", 3, 22],
    ["a", 3, null],
  ])("%s from %i goes to %s", (key, from, to) => {
    expect(move(key, from)).toBe(to);
  });
  it("does nothing in an empty list", () => {
    expect(moveIndex("End", 0, 0, 5, 3)).toBeNull();
  });
});

describe("pages", () => {
  it("finds the pages behind the visible rows", () => {
    expect(pagesForRows(-2, 5, 6, 30_000, 100)).toEqual([0]);
    expect(pagesForRows(14, 20, 6, 30_000, 100)).toEqual([0, 1]);
    expect(pagesForRows(4990, 5010, 6, 30_000, 100)).toEqual([299]);
    expect(pagesForRows(0, 5, 6, 0, 100)).toEqual([0]);
  });

  it("keeps the five most recently viewed pages", () => {
    let kept: readonly number[] = [0];
    for (const p of [1, 2, 3, 4]) kept = retainPages(kept, [p], 5);
    expect(kept).toEqual([0, 1, 2, 3, 4]);
    kept = retainPages(kept, [0], 5); // looked at again
    kept = retainPages(kept, [5, 6], 5);
    expect(kept).toEqual([3, 4, 0, 5, 6]);
    expect(retainPages(kept, [6, 5], 5)).toBe(kept); // unchanged: same object
    expect(retainPages(kept, [1, 2, 3, 4, 5, 6, 7], 5)).toHaveLength(7);
  });
});

describe("card text", () => {
  it.each([
    [0, "0:00"],
    [18_400, "0:18"],
    [59_600, "1:00"],
    [725_000, "12:05"],
    [3_599_000, "59:59"],
    [3_723_000, "1:02:03"],
  ])("formats %i ms as %s", (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });

  it("keeps the end of a long name and the extension together", () => {
    expect(splitName("IMG_20230412_0412.jpg")).toEqual(["IMG_20230412_", "0412.jpg"]);
    expect(splitName("001.jpg")).toEqual(["001.jpg", ""]);
    expect(splitName("no extension here")).toEqual(["no extension ", "here"]);
    // Never cuts through a character made of several code points.
    const family = "\u{1F468}‍\u{1F469}‍\u{1F467}";
    const [head, tail] = splitName(`holiday ${family}abc.jpg`);
    expect(tail).toBe(`${family}abc.jpg`);
    expect(head).toBe("holiday ");
  });
});
