// Spike routes (plan 4.2) are only reachable with MEDIA_VIEWER_SPIKES=1. Removed in phase 1.
import path from "node:path";

export function spikesEnabled(): boolean {
  return process.env.MEDIA_VIEWER_SPIKES === "1";
}

export function spikeGuard(): Response | null {
  return spikesEnabled() ? null : new Response("Not found", { status: 404 });
}

export const SPIKE_DATA = path.join(process.cwd(), ".spike-data");
