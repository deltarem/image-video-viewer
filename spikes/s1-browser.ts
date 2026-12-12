// Spike S1 (browser part): does the picker dialog appear in front of Edge and Chrome when the
// user triggers it from the page? Uses real OS keyboard input so the browser is the foreground app,
// as it would be for a user clicking the button.
// Usage: npx tsx spikes/s1-browser.ts [baseUrl]   (server started with MEDIA_VIEWER_SPIKES=1)
// Note: browser windows and dialogs appear on screen. Do not type or click while it runs.
import { chromium } from "@playwright/test";
import koffi from "koffi";

const base = process.argv[2] ?? "http://127.0.0.1:3210";

const user32 = koffi.load("user32.dll");
const FindWindowExW = user32.func(
  "void* __stdcall FindWindowExW(void* parent, void* after, str16 cls, str16 title)",
);
const GetWindowTextW = user32.func(
  "int __stdcall GetWindowTextW(void* hwnd, _Out_ uint8_t* buf, int max)",
);
const GetForegroundWindow = user32.func("void* __stdcall GetForegroundWindow()");
const SetForegroundWindow = user32.func("int __stdcall SetForegroundWindow(void* hwnd)");
const IsWindowVisible = user32.func("int __stdcall IsWindowVisible(void* hwnd)");
const GetWindow = user32.func("void* __stdcall GetWindow(void* hwnd, uint32 cmd)");
const PostMessageW = user32.func(
  "int __stdcall PostMessageW(void* hwnd, uint32 msg, uintptr wParam, intptr lParam)",
);
const SetCursorPos = user32.func("int __stdcall SetCursorPos(int x, int y)");
const mouse_event = user32.func(
  "void __stdcall mouse_event(uint32 flags, uint32 dx, uint32 dy, uint32 data, uintptr extra)",
);
const SetProcessDPIAware = user32.func("int __stdcall SetProcessDPIAware()");
SetProcessDPIAware();

const GW_HWNDNEXT = 2;
const WM_COMMAND = 0x0111;
const IDCANCEL = 2;
const MOUSEEVENTF_LEFTDOWN = 0x2;
const MOUSEEVENTF_LEFTUP = 0x4;
const TITLES = ["Choose a folder to browse", "Browse For Folder"];

const addr = (p: unknown) => (p ? koffi.address(p) : 0n);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function title(hwnd: unknown): string {
  const buf = Buffer.alloc(1024);
  const n = GetWindowTextW(hwnd, buf, 512);
  return buf.subarray(0, n * 2).toString("utf16le");
}

function findTopLevel(
  cls: string | null,
  match: (t: string) => boolean,
  mustBeVisible = true,
): unknown {
  let hwnd: unknown = null;
  while ((hwnd = FindWindowExW(null, hwnd, cls, null))) {
    if ((!mustBeVisible || IsWindowVisible(hwnd)) && match(title(hwnd))) return hwnd;
  }
  return null;
}

function isAbove(top: unknown, below: unknown): boolean {
  let h: unknown = top;
  const target = addr(below);
  for (let i = 0; i < 5000 && h; i++) {
    h = GetWindow(h, GW_HWNDNEXT);
    if (addr(h) === target) return true;
  }
  return false;
}

/** A real OS mouse click at physical screen coordinates, as a user would make. */
function osClick(x: number, y: number): void {
  SetCursorPos(Math.round(x), Math.round(y));
  mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0);
  mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
}

async function runOnce(channel: "msedge" | "chrome", exe: "pwsh" | "powershell") {
  const browser = await chromium.launch({ channel, headless: false });
  const page = await browser.newPage();
  const marker = `S1-${channel}-${exe}-${Date.now()}`;
  try {
    await page.goto(`${base}/spike/s1`);
    await page.evaluate((t) => (document.title = t), marker);
    let browserHwnd: unknown = null;
    for (let i = 0; i < 50 && !browserHwnd; i++) {
      browserHwnd = findTopLevel("Chrome_WidgetWin_1", (t) => t.includes(marker), false);
      if (!browserHwnd) await sleep(100);
    }
    if (!browserHwnd) return { channel, exe, error: "browser window not found" };
    SetForegroundWindow(browserHwnd);
    await sleep(300);

    // Screen position of the button centre in physical pixels.
    const pos = await page.evaluate((id) => {
      const r = document.querySelector(id)!.getBoundingClientRect();
      const dpr = window.devicePixelRatio;
      const chromeTop = window.outerHeight - window.innerHeight;
      const chromeLeft = (window.outerWidth - window.innerWidth) / 2;
      return {
        x: (window.screenX + chromeLeft + r.left + r.width / 2) * dpr,
        y: (window.screenY + chromeTop + r.top + r.height / 2) * dpr,
      };
    }, `#pick-${exe}`);
    osClick(pos.x, pos.y);
    await sleep(200);
    const browserForeground = addr(GetForegroundWindow()) === addr(browserHwnd);
    const clicked = (await page.textContent("#result"))?.includes("waiting") ?? false;
    if (!clicked)
      return { channel, exe, browserForeground, error: "click did not reach the button" };

    const start = Date.now();
    let dialog: unknown = null;
    while (!dialog && Date.now() - start < 20000) {
      dialog = findTopLevel("#32770", (t) => TITLES.includes(t));
      if (!dialog) await sleep(50);
    }
    if (!dialog) return { channel, exe, browserForeground, error: "dialog not found" };
    const msToAppear = Date.now() - start;
    await sleep(500);
    const dialogForeground = addr(GetForegroundWindow()) === addr(dialog);
    const aboveBrowser = isAbove(dialog, browserHwnd);
    PostMessageW(dialog, WM_COMMAND, IDCANCEL, 0);
    await page.waitForFunction(
      () => document.querySelector("#result")?.textContent?.includes("cancelled"),
      null,
      { timeout: 15000 },
    );
    const result = await page.textContent("#result");
    return { channel, exe, browserForeground, msToAppear, dialogForeground, aboveBrowser, result };
  } finally {
    await browser.close();
  }
}

async function main() {
  const rows = [];
  for (const channel of ["msedge", "chrome"] as const) {
    for (const exe of ["pwsh", "powershell"] as const) {
      for (let i = 0; i < 2; i++) {
        const r = await runOnce(channel, exe);
        rows.push(r);
        console.log(JSON.stringify(r));
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
