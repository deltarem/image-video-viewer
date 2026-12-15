// FolderPicker interface (spec 5.2). Windows is the only shipped implementation;
// the stub serves browser tests.

export type PickResult =
  | { status: "selected"; path: string; driveType: string }
  | { status: "cancelled" }
  | { status: "error"; message: string };

/** "root" chooses a folder to browse (5.2), "export" where to save a video (18.6). */
export type PickPurpose = "root" | "export";

export interface FolderPicker {
  /** Aborting `signal` closes the dialog; the result is then "cancelled". */
  pick(startAt?: string, signal?: AbortSignal, purpose?: PickPurpose): Promise<PickResult>;
}

export function parsePickerOutput(stdout: string): PickResult {
  const line = stdout.trim().split(/\r?\n/).pop() ?? "";
  try {
    const value = JSON.parse(line) as Partial<
      PickResult & { path: string; driveType: string; message: string }
    >;
    if (value.status === "selected" && typeof value.path === "string") {
      return {
        status: "selected",
        path: value.path,
        driveType: String(value.driveType ?? "Unknown"),
      };
    }
    if (value.status === "cancelled") return { status: "cancelled" };
    if (value.status === "error") return { status: "error", message: String(value.message ?? "") };
  } catch {
    // fall through
  }
  return { status: "error", message: "unreadable picker output" };
}
