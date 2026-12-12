import { spikeGuard } from "../../guard";
import { handleStats } from "../stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const blocked = spikeGuard();
  if (blocked) return blocked;
  const s = handleStats();
  return Response.json({ ...s, open: s.opened - s.closed });
}
