// U3: path containment (spec 12.1) and U10: isSupportedLocation (spec 5.3).
import { describe, expect, it } from "vitest";
import { isDriveRoot, isInsideOrEqual, samePath } from "@/server/paths";
import { displayNameFor, isSupportedLocation } from "@/server/roots/validate";

describe("isInsideOrEqual (U3)", () => {
  it.each([
    ["D:\\Photos\\2023\\a.jpg", "D:\\Photos", true],
    ["D:\\Photos", "D:\\Photos", true],
    ["D:\\Photos\\", "D:\\Photos", true],
    ["d:\\photos\\x", "D:\\Photos", true],
    ["D:/Photos/x", "D:\\Photos", true],
    ["D:\\Photos2\\a.jpg", "D:\\Photos", false],
    ["D:\\Photo", "D:\\Photos", false],
    ["E:\\Photos\\a.jpg", "D:\\Photos", false],
    ["D:\\Photos\\..\\Other\\a.jpg", "D:\\Photos", false],
    ["D:\\Photos\\sub\\..\\a.jpg", "D:\\Photos", true],
    ["\\\\?\\D:\\Photos\\a.jpg", "D:\\Photos", true],
    ["D:\\anything", "D:\\", true],
    ["\\\\server\\share\\a", "\\\\server\\share", true],
    ["\\\\server\\other\\a", "\\\\server\\share", false],
  ])("%s inside %s -> %s", (child, parent, expected) => {
    expect(isInsideOrEqual(child, parent)).toBe(expected);
  });

  it("compares whole paths case-insensitively", () => {
    expect(samePath("C:\\Users\\A\\AppData", "c:/users/a/appdata/")).toBe(true);
    expect(samePath("C:\\Users\\A", "C:\\Users\\AB")).toBe(false);
  });

  it("recognises drive roots", () => {
    expect(isDriveRoot("D:\\")).toBe(true);
    expect(isDriveRoot("D:")).toBe(true);
    expect(isDriveRoot("D:\\Photos")).toBe(false);
    expect(displayNameFor("D:\\")).toBe("D:\\");
    expect(displayNameFor("D:\\Photos\\Trips")).toBe("Trips");
  });
});

describe("isSupportedLocation (U10)", () => {
  it.each([
    ["\\\\server\\share\\Photos", "Fixed", false],
    ["\\\\?\\UNC\\server\\share", null, false],
    ["//server/share", null, false],
    ["Z:\\Photos", "Network", false],
    ["Z:\\Photos", "network", false],
    ["C:\\Photos", "Fixed", true],
    ["E:\\DCIM", "Removable", true],
    ["S:\\", "Fixed", true], // subst drives report Fixed
    ["C:\\Photos", null, true],
    ["\\\\?\\C:\\Photos", "Fixed", true],
  ])("%s (%s) -> %s", (p, driveType, expected) => {
    expect(isSupportedLocation(p, driveType)).toBe(expected);
  });
});
