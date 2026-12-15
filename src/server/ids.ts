import { randomBytes } from "node:crypto";

/** Random opaque id: prefix, underscore, 16 base64url characters (spec 4.2). */
export function newId(prefix: "r" | "f" | "m" | "s" | "x" | "d"): string {
  return `${prefix}_${randomBytes(12).toString("base64url")}`;
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}
