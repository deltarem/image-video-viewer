import { spikeGuard } from "../../guard";
import { handleStats } from "../stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const blocked = spikeGuard();
  if (blocked) return blocked;
  const s = handleStats();
  const live = [...s.live.values()];
  return Response.json({
    opened: s.opened,
    closed: s.closed,
    aborts: s.aborts,
    preAborted: s.preAborted,
    open: s.opened - s.closed,
    liveStreams: live.length,
    livePreAborted: live.filter((l) => l.preAborted).length,
    liveAbortFired: live.filter((l) => l.abortFired).length,
  });
}
