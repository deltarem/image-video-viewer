// Opens the original behind a request, with the errors of the API (spec 8.2, 12.1).
import { noteIfRootLost } from "../catalogue/roots";
import { findSessionMedia, markLocal, type SessionMedia } from "../catalogue/sessionMedia";
import { FileError, openOriginal, type OpenedOriginal } from "../files/openOriginal";
import { isOnlineOnlyAsync } from "@/shared/fileAttributes";
import { MediaId } from "@/shared/schemas";
import type { ApiContext } from "./guard";
import { ApiError } from "./respond";

export type RequestedOriginal = { item: SessionMedia; opened: OpenedOriginal };

/** The caller closes the handle. */
export async function openRequested(
  { db, session }: Pick<ApiContext, "db" | "session">,
  mediaId: string,
): Promise<RequestedOriginal> {
  if (!MediaId.safeParse(mediaId).success) throw new ApiError("invalid_request");
  const item = findSessionMedia(db, session, mediaId);
  if (!item) throw new ApiError("not_found");
  let opened;
  try {
    opened = await openOriginal(item, isOnlineOnlyAsync);
  } catch (err) {
    if (!(err instanceof FileError)) throw err;
    if (err.code === "file_unavailable") await noteIfRootLost(db, item);
    throw new ApiError(err.code);
  }
  try {
    if (item.availability === "online_only") markLocal(db, item);
  } catch (err) {
    await opened.handle.close();
    throw err;
  }
  return { item, opened };
}
