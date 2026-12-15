// Windows folder picker: runs scripts/pick-folder.ps1 (spec 5.2, spike S1).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { PICKER_TIMEOUT_MS } from "../config";
import { parsePickerOutput, type FolderPicker, type PickPurpose, type PickResult } from "./types";

export function powershellExecutable(): string {
  const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
  const pwsh = path.join(programFiles, "PowerShell", "7", "pwsh.exe");
  if (existsSync(pwsh)) return pwsh;
  return path.join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
}

export function pickerScriptPath(): string {
  return path.join(process.cwd(), "scripts", "pick-folder.ps1");
}

export class WindowsFolderPicker implements FolderPicker {
  constructor(
    private readonly exe = powershellExecutable(),
    private readonly script = pickerScriptPath(),
    private readonly timeoutMs = PICKER_TIMEOUT_MS,
  ) {}

  pick(startAt?: string, signal?: AbortSignal, purpose: PickPurpose = "root"): Promise<PickResult> {
    if (signal?.aborted) return Promise.resolve({ status: "cancelled" });
    // Fixed argument array, no shell. The only variable argument is a server-held start folder.
    const args = [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-STA",
      "-File",
      this.script,
    ];
    if (startAt) args.push("-StartAt", startAt);
    if (purpose === "export") args.push("-Purpose", "export");
    return new Promise((resolve) => {
      let child;
      try {
        child = spawn(/*turbopackIgnore: true*/ this.exe, args, {
          shell: false,
          windowsHide: true,
        });
      } catch (err) {
        resolve({ status: "error", message: (err as Error).message });
        return;
      }
      let stdout = "";
      let settled = false;
      const finish = (result: PickResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", close);
        resolve(result);
      };
      const close = () => {
        child.kill();
        finish({ status: "cancelled" });
      };
      // Spec 5.2: a picker left open for 10 minutes is killed and treated as cancelled.
      const timer = setTimeout(close, this.timeoutMs);
      signal?.addEventListener("abort", close);
      child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
      child.on("error", (err) => finish({ status: "error", message: err.message }));
      child.on("exit", () => finish(parsePickerOutput(stdout)));
    });
  }
}
