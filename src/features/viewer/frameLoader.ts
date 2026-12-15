// The pictures above the seek bar (spec 10.10). They are made one at a time, because each one
// starts FFmpeg. While the pointer moves on, only the latest place counts.
import { ClientApiError } from "../browser/api";
import { isErrorCode } from "@/shared/errors";

/** A long video is divided into this many places, and a short one into seconds. */
const PLACES = 200;
/** A picture from this many places away may stand in for one that is still being made. */
const MAX_DISTANCE = 10;

export const frameStep = (duration: number) => Math.max(1, Math.round(duration / PLACES));

async function fetchFrame(url: string, signal: AbortSignal): Promise<Blob> {
  const res = await fetch(url, { signal, cache: "no-store", credentials: "same-origin" });
  if (res.ok) return res.blob();
  const body = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null;
  const code = body?.error?.code;
  throw new ClientApiError(res.status, isErrorCode(code) ? code : "internal_error");
}

export class FrameLoader {
  /** Addresses by second; null where no picture could be made. */
  private readonly frames = new Map<number, string | null>();
  private readonly abort = new AbortController();
  private wanted: number | null = null;
  private busy = false;
  /** No FFmpeg: there will never be a picture. */
  private off = false;

  constructor(
    private readonly mediaId: string,
    private readonly step: number,
    private readonly onChange: () => void,
  ) {}

  /** Null when the pointer has left the bar. */
  want(seconds: number | null): void {
    this.wanted = seconds === null ? null : this.place(seconds);
    if (!this.busy) void this.run();
  }

  /** The address of a picture, "loading" while one is on its way, or null if there is none. */
  at(seconds: number): string | null {
    const place = this.place(seconds);
    for (let i = 0; i <= MAX_DISTANCE; i++)
      for (const near of [place - i * this.step, place + i * this.step]) {
        const url = this.frames.get(near);
        if (url) return url;
      }
    return this.off || this.frames.has(place) ? null : "loading";
  }

  /** As `at`, but only the picture of that place: no stand-in from nearby (the edit timeline). */
  exactly(seconds: number): string | null {
    const url = this.frames.get(this.place(seconds));
    if (url !== undefined) return url;
    return this.off ? null : "loading";
  }

  close(): void {
    this.abort.abort();
    for (const url of this.frames.values()) if (url) URL.revokeObjectURL(url);
    this.frames.clear();
  }

  private place(seconds: number): number {
    return Math.floor(seconds / this.step) * this.step;
  }

  private async run(): Promise<void> {
    this.busy = true;
    const { signal } = this.abort;
    while (this.wanted !== null && !this.off && !this.frames.has(this.wanted)) {
      const at = this.wanted;
      let url: string | null = null;
      try {
        const blob = await fetchFrame(`/api/media/${this.mediaId}/frame?at=${at}`, signal);
        if (!signal.aborted) url = URL.createObjectURL(blob);
      } catch (err) {
        this.off = err instanceof ClientApiError && err.code === "video_tools_unavailable";
      }
      if (signal.aborted) return;
      this.frames.set(at, url);
      this.onChange();
    }
    this.busy = false;
  }
}
