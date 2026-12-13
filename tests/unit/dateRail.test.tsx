// @vitest-environment jsdom
// C8: the date rail (spec 9.9): geometry, keys, click and drag.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DateRail } from "@/features/browser/DateRail";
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

/** 100 items in each month from December 2005 back to January 2002, in rows of 5 x 200 px. */
const LAYOUT = { columns: 5, cardSize: 150, rowHeight: 200 };
const MONTHS: Month[] = [];
for (let year = 2005; year >= 2002; year--)
  for (let month = 12; month >= 1; month--)
    MONTHS.push({
      month: `${year}-${String(month).padStart(2, "0")}`,
      firstPosition: MONTHS.length * 100 + 1,
    });
const ROWS = (MONTHS.length * 100) / LAYOUT.columns;
const HEIGHT = 800;
const CONTENT = 24 + ROWS * LAYOUT.rowHeight;
const MAX = CONTENT - HEIGHT;
const indexOf = (month: string) => MONTHS.findIndex((m) => m.month === month);

describe("geometry", () => {
  it("shows the month that a jump went to", () => {
    MONTHS.forEach((month, i) => {
      const top = monthTop(month, LAYOUT, MAX);
      expect(monthAt(top, MONTHS, LAYOUT, MAX)).toBe(i);
      if (i > 0) expect(monthAt(top - 50, MONTHS, LAYOUT, MAX)).toBe(i);
      if (i > 0) expect(monthAt(top - 250, MONTHS, LAYOUT, MAX)).toBe(i - 1);
    });
    expect(monthAt(MAX, MONTHS, LAYOUT, MAX)).toBe(MONTHS.length - 1);
  });

  it("finds a month that begins in the middle of a row", () => {
    const months = [
      { month: "2005-02", firstPosition: 1 },
      { month: "2005-01", firstPosition: 8 },
    ];
    expect(monthTop(months[1]!, LAYOUT, 9999)).toBe(200);
    expect(monthAt(200, months, LAYOUT, 9999)).toBe(1);
    expect(monthAt(0, months, LAYOUT, 9999)).toBe(0);
  });

  it("labels each year and puts dots between, without overlaps", () => {
    const marks = railMarks(MONTHS, LAYOUT, MAX, 700);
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
    const low = railMarks(MONTHS, LAYOUT, MAX, 50);
    expect(low.filter((m) => m.year).map((m) => m.year)).toEqual(["2005", "2003"]);
    expect(railMarks(MONTHS, LAYOUT, 0, 700)).toEqual([]);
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
    globalThis.fetch = vi.fn(async () =>
      Response.json({ rootId: "r", generation: 1, months: MONTHS }),
    ) as typeof fetch;
  });
  beforeEach(() => {
    jumps = [];
  });
  afterEach(cleanup);

  async function show() {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <div ref={scrollRef} data-testid="scroll" />
        <DateRail
          selection={{ rootId: "r", generation: 1, folderId: "f", recursive: true }}
          layout={LAYOUT}
          contentHeight={CONTENT}
          scrollRef={scrollRef}
          onJump={(index) => jumps.push(index)}
        />
      </QueryClientProvider>,
    );
    return screen.findByRole("slider", { name: "Go to date" });
  }
  /** jsdom sends no scroll event by itself. */
  const settle = () => fireEvent.scroll(scrollRef.current!);

  it("says where the list is and follows it", async () => {
    const rail = await show();
    expect(rail.getAttribute("aria-valuetext")).toBe("December 2005");
    expect(rail.getAttribute("aria-valuemax")).toBe(String(MONTHS.length - 1));
    scrollRef.current!.scrollTop = monthTop(MONTHS[20]!, LAYOUT, MAX);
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
    expect(scrollRef.current!.scrollTop).toBe(monthTop(MONTHS[indexOf("2003-12")]!, LAYOUT, MAX));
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
