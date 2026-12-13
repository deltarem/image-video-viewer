// Decides how a video is played (spec 10.4): the original if the browser can, and otherwise a
// stream that the server converts while it is watched.
import { playsDirectly, type PlaybackResponse } from "@/shared/playback";
import { apiGet, ClientApiError } from "../browser/api";
import type { Problem } from "./problems";

export type Source = "original" | "converted";

/** The sources to try in turn, and what to say when none of them plays. */
export type Plan = { sources: Source[]; problem: Problem };

export const streamUrl = (mediaId: string) => `/api/media/${mediaId}/stream/index.m3u8`;

const nothing = (problem: Problem): Plan => ({ sources: [], problem });

export async function planPlayback(
  mediaId: string,
  video: HTMLVideoElement,
  signal: AbortSignal,
): Promise<Plan> {
  let playback: PlaybackResponse;
  try {
    playback = await apiGet<PlaybackResponse>(`/api/media/${mediaId}/playback`, signal);
  } catch (err) {
    const code = err instanceof ClientApiError ? err.code : null;
    if (code === "root_changed") return nothing("outdated");
    if (code === "online_only") return nothing("online_only");
    if (code === "unsupported_media") return nothing("damaged");
    if (code === "file_unavailable" || code === "not_found" || code === null)
      return nothing("unavailable");
    // Not knowing what is inside is no reason not to try.
    return { sources: ["original"], problem: "unplayable" };
  }
  const { info, tools } = playback;
  if (!tools) return { sources: ["original"], problem: "needs_tools" };
  if (!info) return { sources: ["original"], problem: "damaged" };
  if (info.protected) return nothing("protected");
  if (!info.videoCodec) return nothing("no_picture");

  const canPlay = (type: string) => video.canPlayType(type);
  const canConvert = info.durationMs !== null && canPlay("application/vnd.apple.mpegurl") !== "";
  const sources: Source[] = playsDirectly(info, canPlay) || !canConvert ? ["original"] : [];
  if (canConvert) sources.push("converted");
  return { sources, problem: canConvert ? "damaged" : "unplayable" };
}
