// Keeps the PC from going into standby while a long test or measurement runs. Standby slows
// processes down or stops them, which looks like a timeout or a bad timing. The request belongs to
// this process: Windows drops it when the process ends, and no power setting changes.
import koffi from "koffi";

const ES_CONTINUOUS = 0x80000000;
const ES_SYSTEM_REQUIRED = 0x1;
const ES_DISPLAY_REQUIRED = 0x2;

export function keepAwake(): void {
  if (process.platform !== "win32") return;
  const setState = koffi
    .load("kernel32.dll")
    .func("uint32_t __stdcall SetThreadExecutionState(uint32_t)");
  if (!setState(ES_CONTINUOUS + ES_SYSTEM_REQUIRED + ES_DISPLAY_REQUIRED))
    console.warn("could not ask Windows to stay awake");
}
