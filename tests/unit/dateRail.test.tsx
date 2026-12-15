// @vitest-environment jsdom
// C8: the date rail (spec 9.9) and the month headings (9.5): geometry, keys, click and drag.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DateRail } from "@/features/browser/DateRail";
import { GridRows, HEADING_HEIGHT } from "@/features/browser/gridRows";
import {
  monthAt,
  monthName,
  monthTop,
  moveMonth,
  railMarks,
  TRACK_INSET,
  type Month,
} from "@/features/browser/railLayout";
import { fakeLayout } from "../support/jsdomLayout";

/** 100 items in each month from December 2005 back to January 2002, in rows of 5 x 200 px. Each
 * month has a heading. */
const LAYOUT = { columns: 5, cardSize: 150, rowHeight: 200 };
const MONTHS: Month[] = [];
for (let year = 2005; year >= 2002; year--)
  for (let month = 12; month >= 1; month--)
    MONTHS.push({
      month: `${year}-${String(month).padStart(2, "0")}`,
      firstPosition: MONTHS.length * 100 + 1,
    });
const ROWS = new GridRows(LAYOUT, MONTHS.length * 100, MONTHS);
const HEIGHT = 800;
const MAX = ROWS.height - HEIGHT;
const indexOf = (month: string) => MONTHS.findIndex((m) => m.month === month);

describe("geometry", () => {
  it("shows the month that a jump went to", () => {
    MONTHS.forEach((_, i) => {
      if (monthTop(i, ROWS, MAX) === MAX) return;
      const top = monthTop(i, ROWS, MAX);
      expect(ROWS.row(ROWS.firstVisibleRow(top))).toEqual({
        kind: "month",
        month: MONTHS[i]!.month,
      });
      expect(monthAt(top, ROWS, MAX)).toBe(i);
      if (i > 0) expect(monthAt(top - 50, ROWS, MAX)).toBe(i);
      if (i > 0) expect(monthAt(top - 250, ROWS, MAX)).toBe(i - 1);
    });
    expect(monthAt(MAX, ROWS, MAX)).toBe(MONTHS.length - 1);
  });

  it("starts each month on a row of its own, under its heading", () => {
    const months = [
      { month: "2005-02", firstPosition: 1 },
      { month: "2005-01", firstPosition: 8 },
    ];
    const rows = new GridRows(LAYOUT, 9, months);
    expect([0, 1, 2, 3, 4].map((r) => rows.row(r))).toEqual([
      { kind: "month", month: "2005-02" },
      { kind: "cards", first: 0, count: 5 },
      { kind: "cards", first: 5, count: 2 },
      { kind: "month", month: "2005-01" },
      { kind: "cards", first: 7, count: 2 },
    ]);
    expect(rows.count).toBe(5);
    expect([0, 1, 2, 3, 4].map((r) => rows.top(r))).toEqual([12, 52, 252, 452, 492]);
    expect(rows.height).toBe(12 + 2 * HEADING_HEIGHT + 3 * 200 + 12);
    expect([0, 4, 5, 6, 7, 8].map((i) => rows.rowOf(i))).toEqual([1, 1, 2, 2, 4, 4]);
    expect([0, 30, 51, 52, 451, 452, 600, 9999].map((y) => rows.rowAt(y))).toEqual([
      0, 0, 0, 1, 2, 3, 4, 4,
    ]);
    expect([0, 1, 3, 5].map((r) => rows.firstItemFrom(r))).toEqual([0, 0, 7, 9]);
    expect(monthTop(1, rows, 9999)).toBe(440);
    expect(monthAt(440, rows, 9999)).toBe(1);
    expect(monthAt(0, rows, 9999)).toBe(0);
  });

  it("has no headings in the other orders", () => {
    const rows = new GridRows(LAYOUT, 23);
    expect(rows.count).toBe(5);
    expect(rows.height).toBe(24 + 5 * 200);
    for (let r = 0; r < 5; r++) expect(rows.top(r)).toBe(12 + r * 200);
    expect(rows.row(4)).toEqual({ kind: "cards", first: 20, count: 3 });
    expect(rows.months).toBeNull();
  });

  it("labels each year and puts dots between, without overlaps", () => {
    const marks = railMarks(ROWS, MAX, 700);
    expect(marks.filter((m) => m.year).map((m) => m.year)).toEqual([
      "2005",
      "2004",
      "2003",
      "2002",
    ]);
    expect(marks.filter((m) => !m.year).length).toBeGreaterThan(30);
    marks.slice(1).forEach((mark, i) => {
      const space = mark.y - marks[i]!.y;
      expect(space).toBeGreaterThanOrEqual(mark.year || marks[i]!.year ? 10 : 6);
    });
    // In a low window the years stay readable and the dots go.
    const low = railMarks(ROWS, MAX, 50);
    expect(low.filter((m) => m.year).map((m) => m.year)).toEqual(["2005", "2003"]);
    expect(railMarks(ROWS, 0, 700)).toEqual([]);
  });

  it("moves by month and by year", () => {
    const from = indexOf("2003-06");
    const to = (key: string) => MONTHS[moveMonth(key, from, MONTHS)!]!.month;
    expect(to("ArrowDown")).toBe("2003-05");
    expect(to("ArrowUp")).toBe("2003-07");
    expect(to("PageDown")).toBe("2002-12");
    expect(to("PageUp")).toBe("2003-12");
    expect(to("Home")).toBe("2005-12");
    expect(to("End")).toBe("2002-01");
    expect(moveMonth("a", from, MONTHS)).toBeNull();
    const first = indexOf("2003-12");
    expect(MONTHS[moveMonth("PageUp", first, MONTHS)!]!.month).toBe("2004-12");
    expect(moveMonth("PageDown", MONTHS.length - 1, MONTHS)).toBe(MONTHS.length - 1);
    expect(moveMonth("PageUp", 0, MONTHS)).toBe(0);
  });

  it("names months", () => {
    expect(monthName("2002-03", "short")).toBe("Mar 2002");
    expect(monthName("2002-03", "long")).toBe("March 2002");
  });
});

describe("the rail", () => {
  const scrollRef = createRef<HTMLDivElement>();
  let jumps: number[];

  beforeAll(() => {
    fakeLayout(72, HEIGHT);
    HTMLElement.prototype.setPointerCapture = () => {};
  });
  beforeEach(() => {
    jumps = [];
  });
  afterEach(cleanup);

  async function show() {
    render(
      <>
        <div ref={scrollRef} data-testid="scroll" />
        <DateRail rows={ROWS} scrollRef={scrollRef} onJump={(index) => jumps.push(index)} />
      </>,
    );
    return screen.findByRole("slider", { name: "Go to date" });
  }
  /** jsdom sends no scroll event by itself. */
  const settle = () => fireEvent.scroll(scrollRef.current!);

  it("says where the list is and follows it", async () => {
    const rail = await show();
    expect(rail.getAttribute("aria-valuetext")).toBe("December 2005");
    expect(rail.getAttribute("aria-valuemax")).toBe(String(MONTHS.length - 1));
    scrollRef.current!.scrollTop = monthTop(20, ROWS, MAX);
    settle();
    expect(rail.getAttribute("aria-valuetext")).toBe("April 2004");
    expect(rail.textContent).toContain("Apr 2004");
  });

  it("goes by keys", async () => {
    const rail = await show();
    fireEvent.keyDown(rail, { key: "PageDown" });
    settle();
    expect(rail.getAttribute("aria-valuetext")).toBe("December 2004");
    expect(jumps).toEqual([1200]);
    fireEvent.keyDown(rail, { key: "ArrowDown", ctrlKey: true });
    expect(jumps).toHaveLength(1);
  });

  it("goes exactly to a year that is clicked", async () => {
    const rail = await show();
    const label = screen.getByText("2003");
    fireEvent.pointerDown(label, { button: 0, clientY: 400 });
    fireEvent.pointerUp(rail);
    expect(scrollRef.current!.scrollTop).toBe(monthTop(indexOf("2003-12"), ROWS, MAX));
    expect(jumps).toEqual([2400]);
  });

  it("follows the pointer only while the button is down", async () => {
    const rail = await show();
    const move = (clientY: number) => fireEvent.pointerMove(rail, { clientY });
    move(300);
    expect(scrollRef.current!.scrollTop).toBe(0);
    fireEvent.pointerDown(rail, { button: 2, clientY: 300 });
    expect(scrollRef.current!.scrollTop).toBe(0);
    fireEvent.pointerDown(rail, { button: 0, clientY: HEIGHT / 2 });
    expect(scrollRef.current!.scrollTop).toBeCloseTo(MAX / 2, 0);
    move(HEIGHT - TRACK_INSET);
    expect(scrollRef.current!.scrollTop).toBeCloseTo(MAX, 0);
    move(5000);
    expect(scrollRef.current!.scrollTop).toBeCloseTo(MAX, 0);
    fireEvent.pointerUp(rail);
    move(100);
    expect(scrollRef.current!.scrollTop).toBeCloseTo(MAX, 0);
  });
});
