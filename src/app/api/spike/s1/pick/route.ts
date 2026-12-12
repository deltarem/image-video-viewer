// Spike S1: launches the folder picker from a Route Handler (spec 5.2).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { spikeGuard } from "../../guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function powershellExe(prefer: string | null): string {
  const pwsh = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
  const winps = path.join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  if (prefer === "powershell") return winps;
  return existsSync(pwsh) ? pwsh : winps;
}

export async function POST(request: Request): Promise<Response> {
  const blocked = spikeGuard();
  if (blocked) return blocked;
  const prefer = new URL(request.url).searchParams.get("exe");
  const exe = powershellExe(prefer);
  const script = path.join(process.cwd(), "scripts", "pick-folder.ps1");
  const started = Date.now();
  // turbopackIgnore: the script path is runtime data, not a module to trace (spike S2 finding).
  const child = spawn(
    /*turbopackIgnore: true*/ exe,
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", script],
    {
      shell: false,
      windowsHide: true,
    },
  );
  let stdout = "";
  child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
  const code = await new Promise<number | null>((resolve) => child.on("exit", resolve));
  const line = stdout.trim().split(/\r?\n/).pop() ?? "";
  let result: unknown;
  try {
    result = JSON.parse(line);
  } catch {
    result = { status: "error", message: "unparseable picker output" };
  }
  return Response.json({
    exe: path.basename(exe),
    pid: child.pid,
    code,
    ms: Date.now() - started,
    result,
  });
}
