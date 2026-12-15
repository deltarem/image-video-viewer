// Drives the Windows folder dialog in tests (from spike S1): find it, press OK or Cancel.
import koffi from "koffi";

const user32 = koffi.load("user32.dll");
const FindWindowExW = user32.func(
  "void* __stdcall FindWindowExW(void* parent, void* after, str16 cls, str16 title)",
);
const IsWindowVisible = user32.func("int __stdcall IsWindowVisible(void* hwnd)");
const GetDlgCtrlID = user32.func("int __stdcall GetDlgCtrlID(void* hwnd)");
const GetWindowLongW = user32.func("long __stdcall GetWindowLongW(void* hwnd, int index)");
const PostMessageW = user32.func(
  "int __stdcall PostMessageW(void* hwnd, uint32 msg, uintptr wParam, intptr lParam)",
);

const WM_COMMAND = 0x0111;
const BM_CLICK = 0x00f5;
const GWL_EXSTYLE = -20;
const WS_EX_TOPMOST = 0x8;
const IDOK = 1;
const IDCANCEL = 2;
/** The root picker's titles; the export picker passes its own (spec 18.9). */
const TITLES = ["Choose a folder to browse", "Browse For Folder"];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitForPickerDialog(
  timeoutMs = 20_000,
  titles: readonly string[] = TITLES,
): Promise<unknown> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    for (const title of titles) {
      let hwnd: unknown = null;
      while ((hwnd = FindWindowExW(null, hwnd, "#32770", title))) {
        if (IsWindowVisible(hwnd)) return hwnd;
      }
    }
    await sleep(50);
  }
  throw new Error("folder dialog did not appear");
}

/** Always on top: otherwise the dialog can open behind the browser, where nobody sees it. */
export function isTopMost(dialog: unknown): boolean {
  return (GetWindowLongW(dialog, GWL_EXSTYLE) & WS_EX_TOPMOST) !== 0;
}

export function isOpen(dialog: unknown): boolean {
  return IsWindowVisible(dialog) !== 0;
}

export function pressOk(dialog: unknown): void {
  let child: unknown = null;
  while ((child = FindWindowExW(dialog, child, "Button", null))) {
    if (GetDlgCtrlID(child) === IDOK) {
      PostMessageW(child, BM_CLICK, 0, 0);
      return;
    }
  }
  PostMessageW(dialog, WM_COMMAND, IDOK, 0);
}

export function pressCancel(dialog: unknown): void {
  PostMessageW(dialog, WM_COMMAND, IDCANCEL, 0);
}
