// Grid geometry, keyboard movement and page bookkeeping (spec 9.5), and card wording (brand 10).
import { describe, expect, it } from "vitest";
import { gridLayout, PADDING, retainPages } from "@/features/browser/gridLayout";
import { GridRows, moveIndex, pagesForRows } from "@/features/browser/gridRows";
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
  const rows = new GridRows({ columns: 5, rowHeight: 100 }, 23);
  const move = (key: string, from: number) => moveIndex(key, from, rows, 3);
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
    expect(moveIndex("End", 0, new GridRows({ columns: 5, rowHeight: 100 }, 0), 3)).toBeNull();
  });

  it("goes over month headings to the same column", () => {
    // 7 items in March (rows of 5 and 2), 9 in February (5 and 4), 3 in January.
    const months = [
      { month: "2002-03", firstPosition: 1 },
      { month: "2002-02", firstPosition: 8 },
      { month: "2002-01", firstPosition: 17 },
    ];
    const dated = new GridRows({ columns: 5, rowHeight: 100 }, 19, months);
    const go = (key: string, from: number) => moveIndex(key, from, dated, 2);
    expect(go("ArrowDown", 3)).toBe(6); // the short row: its last item
    expect(go("ArrowDown", 6)).toBe(8); // over the heading
    expect(go("ArrowUp", 8)).toBe(6);
    expect(go("ArrowUp", 13)).toBe(8);
    expect(go("ArrowDown", 14)).toBe(18);
    expect(go("ArrowDown", 18)).toBe(18);
    expect(go("PageDown", 2)).toBe(9);
    expect(go("PageUp", 18)).toBe(9);
    expect(go("ArrowRight", 6)).toBe(7);
    expect(go("ArrowLeft", 7)).toBe(6);
  });
});

describe("pages", () => {
  it("finds the pages behind the visible rows", () => {
    const rows = new GridRows({ columns: 6, rowHeight: 100 }, 30_000);
    expect(pagesForRows(-2, 5, rows, 100)).toEqual([0]);
    expect(pagesForRows(14, 20, rows, 100)).toEqual([0, 1]);
    expect(pagesForRows(4990, 5010, rows, 100)).toEqual([299]);
    expect(pagesForRows(0, 5, new GridRows({ columns: 6, rowHeight: 100 }, 0), 100)).toEqual([0]);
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
