// Opaque paging cursors (spec 7.3): base64url JSON that names the selection it belongs to.
import { z } from "zod";
import type { MediaOrder } from "@/shared/api";

export type Selection = {
  rootId: string;
  generation: number;
  folderId: string;
  recursive: boolean;
  order: MediaOrder;
};

/** `key` is the last seq (discovery) or rank (natural, date) seen in direction `dir`. */
export type Cursor = Selection & { key: number; dir: "next" | "prev" };

const CursorSchema = z
  .object({
    rootId: z.string(),
    generation: z.number().int(),
    folderId: z.string(),
    recursive: z.boolean(),
    order: z.enum(["discovery", "natural", "date"]),
    key: z.number().int(),
    dir: z.enum(["next", "prev"]),
  })
  .strict();

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

/** Null when the text is not a cursor this app made. */
export function decodeCursor(text: string): Cursor | null {
  try {
    const parsed = CursorSchema.safeParse(
      JSON.parse(Buffer.from(text, "base64url").toString("utf8")),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** A cursor only fits the exact selection it was made for, on the active root and generation. */
export function isStale(cursor: Cursor, current: Selection): boolean {
  return (
    cursor.rootId !== current.rootId ||
    cursor.generation !== current.generation ||
    cursor.folderId !== current.folderId ||
    cursor.recursive !== current.recursive ||
    cursor.order !== current.order
  );
}
