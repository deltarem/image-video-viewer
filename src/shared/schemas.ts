// Request validation (spec 8.1). Invalid input returns 400 invalid_request.
import { z } from "zod";

const idOf = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9_-]{16}$`));

export const RootId = idOf("r");
export const FolderId = idOf("f");
export const MediaId = idOf("m");

const flag = z.enum(["true", "false"]).transform((v) => v === "true");
const wholeNumber = z
  .string()
  .regex(/^\d{1,9}$/)
  .transform(Number);

export const DEFAULT_PAGE_SIZE = 100;
export const MAX_PAGE_SIZE = 250;

/** Query string of GET /api/folders/{id}/media (spec 8.4). */
export const MediaQuery = z
  .object({
    recursive: flag,
    order: z.enum(["discovery", "natural", "date"]),
    cursor: z.string().min(1).max(1000).optional(),
    anchorId: MediaId.optional(),
    position: wholeNumber.pipe(z.number().min(1)).optional(),
    limit: wholeNumber.pipe(z.number().min(1).max(MAX_PAGE_SIZE)).default(DEFAULT_PAGE_SIZE),
  })
  .strict()
  .refine((q) => [q.cursor, q.anchorId, q.position].filter((v) => v !== undefined).length <= 1)
  .refine((q) => q.position === undefined || (q.position - 1) % q.limit === 0);

/** Query string of GET /api/folders/{id}/timeline (spec 8.5). */
export const TimelineQuery = z.object({ recursive: flag }).strict();

/** Query string of GET /api/media/{id}/thumbnail (spec 8.2). */
export const ThumbnailQuery = z
  .object({ priority: z.enum(["active", "neighbour", "visible"]).default("visible") })
  .strict();

/** Query string of GET /api/media/{id}/frame: full seconds from the start (spec 12.4). */
export const FrameQuery = z
  .object({ at: wholeNumber.pipe(z.number().min(0).max(999_999)) })
  .strict();

/** Last part of GET /api/media/{id}/stream/...: the playlist or the number of a segment. */
export const StreamPart = z.union([
  z.literal("index.m3u8"),
  z
    .string()
    .regex(/^\d{1,6}\.ts$/)
    .transform((part) => parseInt(part, 10)),
]);

export const ViewerBody = z.object({ open: z.boolean() }).strict();

export const RefreshBody = z.object({ selectedFolderId: FolderId.optional() }).strict();

/** For routes that take no input. */
export const EmptyBody = z.object({}).strict();

export const PickBody = z.object({ startAt: z.literal("lastFailed").optional() }).strict();
