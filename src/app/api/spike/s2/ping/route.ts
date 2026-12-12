import { spikeGuard } from "../../guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return spikeGuard() ?? Response.json({ ok: true, at: Date.now() });
}
