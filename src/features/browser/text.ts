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
