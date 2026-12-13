// The probe of a video, made once and kept in the catalogue (spec 10.4).
import type { Db } from "../db/open";
import type { RequestedOriginal } from "../http/original";
import { findVideoTools, type VideoTools } from "../tools";
import { probeVideo, type VideoProbe } from "./probe";

let tools: VideoTools | null | undefined;

/** Remembered once found. Every segment of a stream asks for it. */
export const serverVideoTools = (): VideoTools | null => (tools ??= findVideoTools());

/** Null when FFprobe is missing or cannot read the file. */
export async function videoProbe(
  db: Db,
  { item, opened }: RequestedOriginal,
): Promise<VideoProbe | null> {
  if (item.probe) return JSON.parse(item.probe) as VideoProbe;
  if (opened.type.kind !== "video") return null;
  const found = serverVideoTools();
  if (!found) return null;
  const probe = await probeVideo(found.ffprobe, opened, item.sizeBytes).catch(() => null);
  if (probe)
    db.prepare("UPDATE media SET probe = ? WHERE id = ?").run(JSON.stringify(probe), item.id);
  return probe;
}
