// User-facing wording (brand 10).
import type { SkipReason } from "@/shared/api";

const numberFormat = new Intl.NumberFormat();
const plural = new Intl.PluralRules();

export function formatCount(n: number): string {
  return numberFormat.format(n);
}

export function items(n: number): string {
  return `${formatCount(n)} ${plural.select(n) === "one" ? "item" : "items"}`;
}

/** "412 MB": decimal units, like the 1 GB limit of the cache. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e9)
    return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1e9)} GB`;
  if (bytes >= 1e6) return `${formatCount(Math.round(bytes / 1e6))} MB`;
  return `${formatCount(Math.ceil(bytes / 1e3))} KB`;
}

export const SKIP_REASON_TEXT: Record<SkipReason, string> = {
  access_denied: "No permission to open it",
  link: "Link or junction, not followed",
  io_error: "Could not be read",
  invalid_path: "Path too long or not valid",
};

export const FOLDER_SKIP_TOOLTIP: Record<SkipReason, string> = {
  access_denied: "You don't have permission to open this folder.",
  link: "This is a link to another location, so it is not followed.",
  io_error: "This folder couldn't be read.",
  invalid_path: "This folder's path is too long or not valid.",
};

/** "0:18", "12:05" or "1:02:03" (spec 9.5). */
export function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
}

const segmenter = new Intl.Segmenter();

/**
 * Splits a filename so CSS can shorten the middle and always keep the last characters and the
 * extension: "IMG_2023…0412.jpg" (brand 3).
 */
export function splitName(name: string): [head: string, tail: string] {
  const dot = name.lastIndexOf(".");
  const stemLength = dot > 0 ? dot : name.length;
  const stem = [...segmenter.segment(name.slice(0, stemLength))].map((s) => s.segment);
  if (stem.length <= 8) return [name, ""];
  const head = stem.slice(0, -4).join("");
  return [head, name.slice(head.length)];
}
