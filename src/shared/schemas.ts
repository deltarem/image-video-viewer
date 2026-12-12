// Request validation (spec 8.1). Invalid input returns 400 invalid_request.
import { z } from "zod";

const idOf = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9_-]{16}$`));

export const RootId = idOf("r");
export const FolderId = idOf("f");
export const MediaId = idOf("m");

export const PickBody = z.object({ startAt: z.literal("lastFailed").optional() }).strict();
