// Drives the Windows folder dialog in tests (from spike S1): find it, press OK or Cancel.
import koffi from "koffi";

const user32 = koffi.load("user32.dll");
const FindWindowExW = user32.func(
  "void* __stdcall FindWindowExW(void* parent, void* after, str16 cls, str16 title)",
);
const IsWindowVisible = user32.func("int __stdcall IsWindowVisible(void* hwnd)");
const GetDlgCtrlID = user32.func("int __stdcall GetDlgCtrlID(void* hwnd)");
const PostMessageW = user32.func(
  "int __stdcall PostMessageW(void* hwnd, uint32 msg, uintptr wParam, intptr lParam)",
);

const WM_COMMAND = 0x0111;
const BM_CLICK = 0x00f5;
const IDOK = 1;
const IDCANCEL = 2;
const TITLES = ["Choose a folder to browse", "Browse For Folder"];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitForPickerDialog(timeoutMs = 20_000): Promise<unknown> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    for (const title of TITLES) {
      let hwnd: unknown = null;
      while ((hwnd = FindWindowExW(null, hwnd, "#32770", title))) {
        if (IsWindowVisible(hwnd)) return hwnd;
      }
    }
    await sleep(50);
  }
  throw new Error("folder dialog did not appear");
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
