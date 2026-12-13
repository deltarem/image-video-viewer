// The pictures above the seek bar (spec 10.10): one at a time, and only for the latest place.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FrameLoader, frameStep } from "@/features/viewer/frameLoader";

type Request = { at: number; signal: AbortSignal; answer: (res: Response) => void };
let requests: Request[];
let revoked: string[];
let changes: number;

beforeEach(() => {
  requests = [];
  revoked = [];
  changes = 0;
  let urls = 0;
  URL.createObjectURL = () => `blob:${++urls}`;
  URL.revokeObjectURL = (url) => void revoked.push(url);
  vi.stubGlobal(
    "fetch",
    (url: string, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((resolve, reject) => {
        requests.push({ at: Number(url.split("at=")[1]), signal, answer: resolve });
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const loader = (step = 5) => new FrameLoader("m_1", step, () => changes++);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const picture = () => new Response(new Blob(["x"]));
const refusal = (code: string) => Response.json({ error: { code } }, { status: 422 });
const asked = () => requests.map((r) => r.at);

describe("frame loader", () => {
  it("divides a video into places of at least a second", () => {
    expect([frameStep(8), frameStep(200), frameStep(1429), frameStep(7200)]).toEqual([1, 1, 7, 36]);
  });

  it("skips the places the pointer has passed", async () => {
    const frames = loader();
    frames.want(3);
    for (const at of [21, 48, 102]) frames.want(at);
    expect(asked()).toEqual([0]);
    expect(frames.at(102)).toBe("loading");
    requests[0]!.answer(picture());
    await settle();
    expect(asked()).toEqual([0, 100]);
    requests[1]!.answer(picture());
    await settle();
    expect(frames.at(104)).toBe("blob:2");
    expect(changes).toBe(2);
    frames.want(101);
    frames.want(2);
    await settle();
    expect(asked()).toEqual([0, 100]);
  });

  it("shows a near picture meanwhile, but none from far away", async () => {
    const frames = loader();
    frames.want(100);
    requests[0]!.answer(picture());
    await settle();
    expect(frames.at(120)).toBe("blob:1");
    expect(frames.at(60)).toBe("blob:1");
    expect(frames.at(400)).toBe("loading");
  });

  it("asks for nothing more once the pointer has left", async () => {
    const frames = loader();
    frames.want(0);
    frames.want(50);
    frames.want(null);
    requests[0]!.answer(picture());
    await settle();
    expect(asked()).toEqual([0]);
    frames.want(50);
    expect(asked()).toEqual([0, 50]);
  });

  it("goes on after a place without a picture, and stops without FFmpeg", async () => {
    const frames = loader();
    frames.want(0);
    requests[0]!.answer(refusal("thumbnail_failed"));
    await settle();
    expect(frames.at(0)).toBeNull();
    frames.want(50);
    requests[1]!.answer(refusal("video_tools_unavailable"));
    await settle();
    frames.want(400);
    expect(asked()).toEqual([0, 50]);
    expect(frames.at(400)).toBeNull();
  });

  it("lets go of everything when the video is left", async () => {
    const frames = loader();
    frames.want(0);
    requests[0]!.answer(picture());
    await settle();
    frames.want(50);
    frames.close();
    expect(requests[1]!.signal.aborted).toBe(true);
    expect(revoked).toEqual(["blob:1"]);
    await settle();
    expect(asked()).toEqual([0, 50]);
  });
});
