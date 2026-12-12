// Spike S2: route module B reads through the worker_threads read pool.
import { getReadPool } from "@/server/readPool/pool";
import { spikeGuard } from "../../guard";
import { S2_DB, writeDb } from "../db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const blocked = spikeGuard();
  if (blocked) return blocked;
  writeDb(); // make sure the file and table exist
  const delayMs = Number(new URL(request.url).searchParams.get("delayMs") ?? 0) || undefined;
  const started = Date.now();
  const res = await getReadPool().query(
    S2_DB,
    "SELECT k, v, at FROM kv WHERE k = 'probe'",
    [],
    delayMs,
  );
  return Response.json({ ...res, ms: Date.now() - started });
}
