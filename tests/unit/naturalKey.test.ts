// U1: natural sort keys (spec 6.3).
import { describe, expect, it } from "vitest";
import { compareNames, comparePaths, nameKey, pathKey } from "@/shared/naturalKey";

const sortNames = (names: string[]) => [...names].sort(compareNames);
const sortPaths = (paths: string[]) => [...paths].sort(comparePaths);

describe("natural sort keys (U1)", () => {
  it("orders numbers by value", () => {
    expect(sortNames(["10.jpg", "2.jpg", "1.jpg"])).toEqual(["1.jpg", "2.jpg", "10.jpg"]);
    expect(sortNames(["img10.jpg", "img9.jpg", "img100.jpg"])).toEqual([
      "img9.jpg",
      "img10.jpg",
      "img100.jpg",
    ]);
  });

  it("treats leading zeros as the same value and breaks the tie by raw name", () => {
    expect(nameKey("001.jpg")).toBe(nameKey("1.jpg"));
    expect(sortNames(["1.jpg", "001.jpg"])).toEqual(["001.jpg", "1.jpg"]);
  });

  it("ignores case", () => {
    expect(nameKey("IMG.JPG")).toBe(nameKey("img.jpg"));
    expect(sortNames(["b.jpg", "A.jpg", "a2.jpg"])).toEqual(["A.jpg", "a2.jpg", "b.jpg"]);
  });

  it("normalises Unicode to NFC", () => {
    const decomposed = "é.jpg"; // e + combining acute
    const composed = "é.jpg";
    expect(nameKey(decomposed)).toBe(nameKey(composed));
  });

  it("keeps digit runs longer than 20 characters as they are", () => {
    const long = "1".repeat(25);
    expect(nameKey(`${long}.jpg`)).toBe(`${long}.jpg`);
    expect(nameKey("7.jpg")).toBe(`${"0".repeat(19)}7.jpg`);
  });

  it("puts a folder's own path before its children and before similarly named siblings", () => {
    expect(sortPaths(["Trips2", "Trips/Beach", "Trips", ""])).toEqual([
      "",
      "Trips",
      "Trips/Beach",
      "Trips2",
    ]);
    expect(pathKey("")).toBe("");
    expect(pathKey("Trips/Beach")).toBe(`trips\u0001beach`);
  });

  it("orders folder paths naturally", () => {
    expect(sortPaths(["2023/10", "2023/9", "2023/10/Event 2", "2023/10/Event 10"])).toEqual([
      "2023/9",
      "2023/10",
      "2023/10/Event 2",
      "2023/10/Event 10",
    ]);
  });
});
