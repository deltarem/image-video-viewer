"use client";

// Several tabs share one session and one root (spec 9.8). This module compares the root and
// generation this tab shows with the ones that are open now, as far as the tab has heard: from the
// status polls, from the other tabs, or by asking when a request finds nothing.
import { useEffect, useSyncExternalStore } from "react";
import type { ActiveRoot, SessionResponse } from "@/shared/api";

type RootVersion = Pick<ActiveRoot, "rootId" | "generation">;
type RootMessage = RootVersion & { type: "root-changed" };

/** How the root differs from what this tab shows, or null when the tab is up to date. */
export type Outdated = "changed" | "refreshed" | null;

let shown: RootVersion | null = null;
let outdated: Outdated = null;
let channel: BroadcastChannel | null = null;
let asking: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: Outdated): void {
  if (next === outdated) return;
  outdated = next;
  for (const listener of listeners) listener();
}

/** Takes note of the root that is open now. */
export function heardOfRoot(rootId: string | null, generation: number | null): void {
  if (!shown || !rootId || generation === null) return;
  if (rootId !== shown.rootId) set("changed");
  // A lower number is an old message that arrives late.
  else set(generation > shown.generation ? "refreshed" : null);
}

/**
 * Asks whether this tab is out of date. Call it when a request finds nothing, before reporting an
 * error: the list may simply belong to a root that another tab has replaced.
 */
export async function isOutdated(): Promise<boolean> {
  asking ??= fetch("/api/session", { cache: "no-store", credentials: "same-origin" })
    .then(async (res) => {
      if (!res.ok) return;
      const { activeRoot } = (await res.json()) as SessionResponse;
      if (activeRoot) heardOfRoot(activeRoot.rootId, activeRoot.generation);
    })
    .catch(() => {}) // The request that failed first has the better error.
    .finally(() => {
      asking = null;
    });
  await asking;
  return outdated !== null;
}

/** Tells the other tabs about a root this tab has just opened or refreshed. */
export function announceRoot({ rootId, generation }: RootVersion): void {
  channel?.postMessage({ type: "root-changed", rootId, generation } satisfies RootMessage);
}

/** For the component that shows the root. */
export function useOutdated(root: RootVersion | null): Outdated {
  const rootId = root?.rootId;
  const generation = root?.generation;
  useEffect(() => {
    shown = rootId && generation !== undefined ? { rootId, generation } : null;
    set(null);
  }, [rootId, generation]);

  useEffect(() => {
    const own = new BroadcastChannel("local-media-viewer");
    own.onmessage = ({ data }: MessageEvent<RootMessage>) => {
      if (data.type === "root-changed") heardOfRoot(data.rootId, data.generation);
    };
    channel = own;
    return () => {
      own.close();
      channel = null;
      shown = null;
      set(null);
    };
  }, []);

  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => outdated,
    () => null,
  );
}
