// Spike S2: route module A writes to SQLite.
import { spikeGuard } from "../../guard";
import { writeDb } from "../db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const blocked = spikeGuard();
  if (blocked) return blocked;
  const value = new URL(request.url).searchParams.get("value") ?? "";
  writeDb()
    .prepare(
      "INSERT INTO kv (k, v, at) VALUES ('probe', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, at = excluded.at",
    )
    .run(value, Date.now());
  return Response.json({ ok: true, value });
}
