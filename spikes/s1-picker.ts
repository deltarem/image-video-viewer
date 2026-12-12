// Spike S1: folder picker (plan 4.2, spec 5.2).
// Opens the real dialog with pwsh.exe and powershell.exe, checks it is visible and in front,
// then closes it by posting Cancel or OK, and checks the JSON result.
// Usage: npx tsx spikes/s1-picker.ts
// Note: dialogs appear on screen for a second or two each. Do not click them.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import koffi from "koffi";

const user32 = koffi.load("user32.dll");
const FindWindowExW = user32.func(
  "void* __stdcall FindWindowExW(void* parent, void* after, str16 cls, str16 title)",
);
const GetWindowThreadProcessId = user32.func(
  "uint32 __stdcall GetWindowThreadProcessId(void* hwnd, _Out_ uint32* pid)",
);
const GetDlgCtrlID = user32.func("int __stdcall GetDlgCtrlID(void* hwnd)");
const GetForegroundWindow = user32.func("void* __stdcall GetForegroundWindow()");
const IsWindowVisible = user32.func("int __stdcall IsWindowVisible(void* hwnd)");
const GetWindow = user32.func("void* __stdcall GetWindow(void* hwnd, uint32 cmd)");
const GetWindowLongPtrW = user32.func("intptr __stdcall GetWindowLongPtrW(void* hwnd, int index)");
const PostMessageW = user32.func(
  "int __stdcall PostMessageW(void* hwnd, uint32 msg, uintptr wParam, intptr lParam)",
);

const WM_COMMAND = 0x0111;
const BM_CLICK = 0x00f5;
const IDOK = 1;
const IDCANCEL = 2;
const GW_OWNER = 4;
const GWL_EXSTYLE = -20;
const WS_EX_TOPMOST = 0x8;
const TITLES = ["Choose a folder to browse", "Browse For Folder"];
const SCRIPT = path.resolve("scripts/pick-folder.ps1");

const addr = (p: unknown) => (p ? koffi.address(p) : 0n);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Observation = {
  exe: string;
  action: "cancel" | "ok";
  found: boolean;
  title?: string;
  msToAppear?: number;
  visible?: boolean;
  foreground?: boolean;
  ownerTopMost?: boolean;
  result?: unknown;
  stderr?: string;
};

function windowPid(hwnd: unknown): number {
  const out = [0];
  GetWindowThreadProcessId(hwnd, out);
  return out[0]!;
}

/** Finds a visible picker dialog owned by the given process. */
async function findDialog(
  pid: number,
  timeoutMs: number,
): Promise<{ hwnd: unknown; title: string; ms: number } | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    for (const title of TITLES) {
      let hwnd: unknown = null;
      while ((hwnd = FindWindowExW(null, hwnd, "#32770", title))) {
        if (windowPid(hwnd) === pid && IsWindowVisible(hwnd))
          return { hwnd, title, ms: Date.now() - start };
      }
    }
    await sleep(50);
  }
  return null;
}

/** Clicks the dialog's button with control ID 1 (OK / Select Folder). */
function clickOk(dialog: unknown): boolean {
  let child: unknown = null;
  while ((child = FindWindowExW(dialog, child, "Button", null))) {
    if (GetDlgCtrlID(child) === IDOK) {
      PostMessageW(child, BM_CLICK, 0, 0);
      return true;
    }
  }
  return false;
}

async function run(exe: string, startAt: string, action: "cancel" | "ok"): Promise<Observation> {
  const child = spawn(
    exe,
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-STA",
      "-File",
      SCRIPT,
      "-StartAt",
      startAt,
    ],
    {
      shell: false,
      windowsHide: true,
      env: { ...process.env, LMV_PICKER_TRACE: "1" },
    },
  );
  const spawnedAt = Date.now();
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
  child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
  const exited = new Promise<void>((r) => child.on("exit", () => r()));

  const obs: Observation = { exe: path.basename(exe), action, found: false };
  const dlg = await findDialog(child.pid!, 20000);
  if (dlg) {
    obs.found = true;
    obs.title = dlg.title;
    obs.msToAppear = dlg.ms;
    await sleep(500);
    obs.visible = !!IsWindowVisible(dlg.hwnd);
    obs.foreground = addr(GetForegroundWindow()) === addr(dlg.hwnd);
    const owner = GetWindow(dlg.hwnd, GW_OWNER);
    obs.ownerTopMost = owner
      ? (Number(GetWindowLongPtrW(owner, GWL_EXSTYLE)) & WS_EX_TOPMOST) !== 0
      : false;
    if (action === "ok") {
      if (!clickOk(dlg.hwnd)) PostMessageW(dlg.hwnd, WM_COMMAND, IDOK, 0);
    } else {
      PostMessageW(dlg.hwnd, WM_COMMAND, IDCANCEL, 0);
    }
  }
  const finished = await Promise.race([exited.then(() => true), sleep(8000).then(() => false)]);
  if (!finished) {
    child.kill();
    await exited;
    obs.stderr = `${obs.stderr ?? ""}did not exit after the dialog action; killed`;
  }
  const line = stdout.trim().split(/\r?\n/).pop() ?? "";
  try {
    obs.result = JSON.parse(line);
  } catch {
    obs.result = { raw: line };
  }
  const traces = stderr.split(/\r?\n/).filter((l) => l.startsWith("trace"));
  const other = stderr
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.startsWith("trace"))
    .join(" ");
  if (traces.length)
    console.log(
      `  [${path.basename(exe)}] spawn->found ${dlg ? Date.now() - spawnedAt : "-"} ms (approx)\n  ` +
        traces.join("\n  "),
    );
  if (other) obs.stderr = `${other.slice(0, 500)} ${obs.stderr ?? ""}`.trim();
  return obs;
}

async function main() {
  const base = path.join(os.tmpdir(), "lmv-s1");
  const unicodeDir = path.join(base, "Ünïcödé фото 写真");
  await mkdir(unicodeDir, { recursive: true });

  const exes = [
    "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
    path.join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    ),
  ].filter((p) => existsSync(p));

  const observations: Observation[] = [];
  const rounds = Number(process.env.S1_ROUNDS ?? 2);
  for (const exe of exes) {
    for (let i = 0; i < rounds; i++) {
      observations.push(await run(exe, unicodeDir, "cancel"));
      observations.push(await run(exe, unicodeDir, "ok"));
    }
  }

  for (const o of observations) {
    const r = o.result as { status?: string; path?: string; driveType?: string };
    const pathOk = o.action === "ok" ? r?.path === unicodeDir : r?.status === "cancelled";
    console.log(
      `${o.exe.padEnd(15)} ${o.action.padEnd(6)} found=${o.found} ${o.msToAppear ?? "-"}ms title="${o.title ?? ""}" ` +
        `foreground=${o.foreground} ownerTopMost=${o.ownerTopMost} status=${r?.status} driveType=${r?.driveType ?? "-"} expected=${pathOk}` +
        (o.stderr ? ` stderr="${o.stderr}"` : ""),
    );
  }
  await mkdir(".spike-data", { recursive: true });
  await writeFile(".spike-data/s1.json", JSON.stringify({ unicodeDir, observations }, null, 2));
  await rm(base, { recursive: true, force: true });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
