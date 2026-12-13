"use client";

// Loads one preview (spec 9.5): 202 means "still being made", so ask again with growing pauses.
import { useEffect, useRef, useState } from "react";
import type { MediaItem } from "@/shared/api";
import { isOutdated } from "./openRoot";

const BACKOFF_MS = [200, 400, 800, 1600, 3000];
/** A card that flies past during a fast scroll never gets to ask for its preview. */
const SCROLLING_DELAY_MS = 80;
/** Broken connections, not slow previews: those may take as long as they need. */
const MAX_ERRORS = 5;

export type Thumbnail = {
  state: "pending" | "ready" | "failed" | "unavailable" | "online_only";
  url: string | null;
  durationMs: number | null;
  /** For the image element: its address did not give a picture. */
  onError: (() => void) | undefined;
};

type Loaded = {
  id: string;
  state: "ready" | "failed";
  url: string | null;
  durationMs: number | null;
};

export type ThumbnailPriority = "active" | "neighbour" | "visible";

/** What a running poll reads: the priority may rise while it waits. */
type Poll = { priority: ThumbnailPriority; askNow: () => void };

const sleep = (ms: number, signal: AbortSignal, poll: Poll) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
    poll.askNow = done;
  });

async function load(
  id: string,
  signal: AbortSignal,
  poll: Poll,
): Promise<{ blob: Blob; durationMs: number | null } | null> {
  let errors = 0;
  for (let attempt = 0; !signal.aborted; attempt++) {
    try {
      const res = await fetch(`/api/media/${id}/thumbnail?priority=${poll.priority}`, {
        signal,
        cache: "no-store",
        credentials: "same-origin",
      });
      if (res.status === 200) {
        const duration = res.headers.get("X-Duration-Ms");
        return { blob: await res.blob(), durationMs: duration === null ? null : Number(duration) };
      }
      // Another tab has replaced this root: say nothing about the file (spec 9.8).
      if (res.status === 404 && (await isOutdated())) return new Promise(() => {});
      // 4xx is a final answer: there is no preview for this file.
      if (res.status !== 202 && res.status < 500) return null;
      if (res.status !== 202 && ++errors >= MAX_ERRORS) return null;
    } catch {
      if (!signal.aborted && ++errors >= MAX_ERRORS) return null;
    }
    await sleep(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]!, signal, poll);
  }
  return null;
}

/** `scrolling`: whether the list was moving when the card appeared. */
export function useThumbnail(
  item: MediaItem,
  scrolling: boolean,
  priority: ThumbnailPriority = "visible",
): Thumbnail {
  const polling = useRef<Poll>({ priority, askNow: () => {} });
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [waiting, setWaiting] = useState(scrolling);
  const [directFailed, setDirectFailed] = useState(false);
  const { id } = item;
  const wanted =
    item.availability === "local" &&
    item.thumbnailState !== "failed" &&
    item.thumbnailState !== "unavailable";
  // A preview that exists goes straight into <img>. Fetching 40 blobs at once kept the page busy
  // for about 100 ms, just when the first row should appear (target P2).
  const direct = wanted && item.thumbnailState === "ready" && !directFailed;
  const poll = wanted && !direct && !waiting;

  // A neighbour that becomes the active slide asks again at once instead of after its pause.
  useEffect(() => {
    if (polling.current.priority === priority) return;
    polling.current.priority = priority;
    polling.current.askNow();
  }, [priority]);

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setWaiting(false), SCROLLING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  useEffect(() => {
    if (!poll) return;
    const abort = new AbortController();
    let url: string | null = null;
    void load(id, abort.signal, polling.current).then((result) => {
      if (abort.signal.aborted) return;
      if (result) url = URL.createObjectURL(result.blob);
      setLoaded({
        id,
        state: result ? "ready" : "failed",
        url,
        durationMs: result?.durationMs ?? null,
      });
    });
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, poll]);

  const none = { url: null, durationMs: item.durationMs, onError: undefined };
  if (item.availability === "online_only") return { ...none, state: "online_only" };
  if (!wanted)
    return { ...none, state: item.thumbnailState === "unavailable" ? "unavailable" : "failed" };
  if (direct)
    return {
      state: waiting ? "pending" : "ready",
      url: waiting ? null : `/api/media/${id}/thumbnail`,
      durationMs: item.durationMs,
      // Removed from the cache since the list was read: ask the slow way, which makes it again.
      onError: () => setDirectFailed(true),
    };
  const current = loaded?.id === id ? loaded : null;
  return {
    state: current?.state ?? "pending",
    url: current?.url ?? null,
    durationMs: current?.durationMs ?? item.durationMs,
    onError: undefined,
  };
}
