// Times as typed and shown in the editor: "1:20.0" or "1:02:03.5" (spec 18.4).

/** "0:12.0", "1:20.5" or "1:02:03.5", to a tenth of a second. */
export function formatEditTime(ms: number): string {
  const tenths = Math.round(ms / 100);
  const seconds = Math.floor(tenths / 10) % 60;
  const minutes = Math.floor(tenths / 600) % 60;
  const hours = Math.floor(tenths / 36_000);
  const s = `${String(seconds).padStart(2, "0")}.${tenths % 10}`;
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${s}` : `${minutes}:${s}`;
}

/**
 * Whole milliseconds from "m:ss.s", "h:mm:ss.s" or plain seconds, or null if it is not a time.
 * Minutes and seconds after the first part must be below 60.
 */
export function parseEditTime(text: string): number | null {
  const parts = text.trim().split(":");
  if (parts.length > 3) return null;
  const last = parts.pop()!;
  if (!/^\d+(\.\d+)?$/.test(last) || !parts.every((p) => /^\d+$/.test(p))) return null;
  const seconds = Number(last);
  if (parts.length && seconds >= 60) return null;
  if (parts.length === 2 && Number(parts[1]) >= 60) return null;
  const whole = parts.reduce((sum, p) => sum * 60 + Number(p), 0) * 60 + seconds;
  return Math.round(whole * 1000);
}
