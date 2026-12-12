import { describe, expect, it } from "vitest";
import { parseRange } from "@/server/http/range";

const SIZE = 1000;

describe("parseRange (spec 12.2)", () => {
  it.each([
    [null, { kind: "full" }],
    ["", { kind: "full" }],
    ["bytes=0-99", { kind: "partial", start: 0, end: 99 }],
    ["bytes=500-", { kind: "partial", start: 500, end: 999 }],
    ["bytes=-100", { kind: "partial", start: 900, end: 999 }],
    ["bytes=-5000", { kind: "partial", start: 0, end: 999 }],
    ["bytes=990-2000", { kind: "partial", start: 990, end: 999 }],
    ["bytes=1000-", { kind: "unsatisfiable" }],
    ["bytes=1000-1001", { kind: "unsatisfiable" }],
    ["bytes=-0", { kind: "unsatisfiable" }],
    ["bytes=0-1,5-6", { kind: "full" }],
    ["bytes=abc", { kind: "full" }],
    ["items=0-1", { kind: "full" }],
    ["bytes=10-5", { kind: "full" }],
    ["bytes=-", { kind: "full" }],
  ] as const)("%s -> %j", (header, expected) => {
    expect(parseRange(header, SIZE)).toEqual(expected);
  });

  it("handles offsets beyond 2 GiB", () => {
    const size = 2.2 * 1024 ** 3;
    expect(parseRange(`bytes=${2 ** 31 + 7}-`, size)).toEqual({
      kind: "partial",
      start: 2 ** 31 + 7,
      end: size - 1,
    });
  });

  it("treats any range on an empty file as unsatisfiable", () => {
    expect(parseRange("bytes=0-", 0)).toEqual({ kind: "unsatisfiable" });
    expect(parseRange("bytes=-10", 0)).toEqual({ kind: "unsatisfiable" });
  });
});
