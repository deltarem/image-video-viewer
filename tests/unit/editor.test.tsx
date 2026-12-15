// @vitest-environment jsdom
// Edit mode (spec 18, brand 8.7): C10 entering and leaving, the discard question, keys, sections by
// pointer and keyboard, typed times, cut mode, compress figures and warnings, the export dialog.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaCarouselDialog } from "@/features/viewer/MediaCarouselDialog";
import { formatEditTime, parseEditTime } from "@/features/editor/timeText";
import type { MediaItem, MediaPageResponse } from "@/shared/api";
import type { EstimateResponse, ExportStatus } from "@/shared/editing/api";
import type { PlaybackResponse } from "@/shared/playback";
import { fakeLayout, fakeViewerElements, media } from "../support/jsdomLayout";

const TOTAL = 10;
const EXPORT_ID = "x_aaaaaaaaaaaaaaaa";

let items: Record<number, Partial<MediaItem>>;
let playback: PlaybackResponse;
let requests: string[];
let bodies: Record<string, unknown>;
let estimate: EstimateResponse;
/** Answers to POST /api/exports, in turn; the last one stays. */
let created: Response[];
/** Answers to GET /api/exports/{id}, in turn; the last one stays. */
let statuses: Partial<ExportStatus>[];
let keyframeAsked: number[];

const itemAt = (position: number): MediaItem => ({
  id: `m_${position}`,
  folderId: "f",
  name: `${position}.mp4`,
  relativeFolder: "Trips",
  kind: "video",
  durationMs: 100_000,
  availability: "local",
  thumbnailState: "ready",
  ...items[position],
});

function page(first: number): MediaPageResponse {
  const count = Math.max(0, Math.min(100, TOTAL - first + 1));
  return {
    items: Array.from({ length: count }, (_, i) => itemAt(first + i)),
    firstPosition: first,
    totalFound: TOTAL,
    totalInSubtree: TOTAL,
    nextCursor: null,
    previousCursor: null,
    order: "natural",
    scanState: "complete",
    anchorPosition: null,
    rootId: "r",
    generation: 1,
  };
}

const status = (over: Partial<ExportStatus> = {}): ExportStatus => ({
  state: "running",
  percent: 0,
  elapsedMs: 0,
  remainingMs: null,
  fileName: "5 (edited).mp4",
  label: "Trips",
  insideRoot: true,
  errorCode: null,
  ...over,
});

const figures = { width: 1920, height: 1080, videoBitrate: 3_800_000, audioBitrate: 192_000 };
const baseEstimate = (): EstimateResponse => ({
  original: { ...figures, bytes: 50_000_000, durationMs: 100_000 },
  result: { ...figures, bytes: 50_000_000, durationMs: 100_000 },
  compressionPercent: 0,
  warnings: [],
  smallestUsefulBytes: null,
  seconds: 180,
});

beforeAll(() => {
  HTMLMediaElement.prototype.canPlayType = () => "probably";
  // jsdom knows no pointer that is pressed, and refuses to capture it.
  Element.prototype.setPointerCapture = () => {};
  fakeLayout(1000, 700);
  fakeViewerElements({ width: 1920, height: 1080 });
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    const path = url.pathname;
    requests.push(`${method} ${path}`);
    if (init?.body) bodies[`${method} ${path}`] = JSON.parse(String(init.body));
    if (path.endsWith("/content")) return new Response(null, { status: 200 });
    if (path.endsWith("/playback")) return Response.json(playback);
    if (path.endsWith("/frame")) return new Response(new Blob(["x"]));
    if (path.endsWith("/keyframe")) {
      keyframeAsked.push(Number(url.searchParams.get("near")));
      return Response.json({ ms: 9_500 });
    }
    if (path === "/api/session/viewer") return new Response(null, { status: 204 });
    if (path === "/api/exports/estimate") return Response.json(estimate);
    if (path === "/api/exports/check")
      return Response.json({ fileName: "5 (edited).mp4", label: "Trips", insideRoot: true });
    if (path === "/api/exports/destination")
      return Response.json(
        { destinationId: "d_bbbbbbbbbbbbbbbb", label: "Videos (D:)", insideRoot: false },
        { status: 201 },
      );
    if (path === "/api/exports")
      return (created.length > 1 ? created.shift() : created[0])!.clone();
    if (path === `/api/exports/${EXPORT_ID}`) {
      if (method === "DELETE") return new Response(null, { status: 202 });
      return Response.json(status(statuses.length > 1 ? statuses.shift() : statuses[0]));
    }
    return Response.json(page(Number(url.searchParams.get("position"))));
  }) as typeof fetch;
});
beforeEach(() => {
  items = {};
  playback = {
    info: {
      container: "mov,mp4,m4a,3gp,3g2,mj2",
      videoCodec: "h264",
      audioCodec: "aac",
      width: 1920,
      height: 1080,
      durationMs: 100_000,
      protected: false,
    },
    tools: true,
  };
  requests = [];
  bodies = {};
  estimate = baseEstimate();
  created = [Response.json({ exportId: EXPORT_ID, fileName: "5 (edited).mp4" }, { status: 202 })];
  statuses = [{ state: "running" }];
  keyframeAsked = [];
  media.calls = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const slider = (name: string) => screen.getByRole<HTMLElement>("slider", { name });
const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name });
const heading = () => screen.getAllByRole("heading")[0]!.textContent;
const press = (key: string, target: Element = document.activeElement!, more = {}) =>
  fireEvent.keyDown(target, { key, ...more });
/** The removed sections as the list shows them. */
const rows = () =>
  screen.queryAllByRole("group", { name: /^Section \d+$/ }).map((row) =>
    within(row)
      .getAllByRole<HTMLInputElement>("textbox")
      .map((i) => i.value)
      .join("-"),
  );
const summary = () => screen.getByText(/^Original /).textContent;

/** Opens video 5, 100 seconds long, ready to play. `strict`: with React's development checks. */
async function openVideo(strict = false) {
  const Wrap = strict ? StrictMode : ({ children }: { children: ReactNode }) => children;
  const onClose = vi.fn();
  const onRefresh = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["session"], { csrfToken: "t" });
  render(
    <Wrap>
      <QueryClientProvider client={client}>
        <MediaCarouselDialog
          selection={{ rootId: "r", generation: 1, folderId: "f", recursive: true }}
          order="natural"
          opener={{ index: 4, item: itemAt(5) }}
          gridTotal={TOTAL}
          scanning={false}
          discoveredCount={TOTAL}
          onClose={onClose}
          onRefresh={onRefresh}
          onChangeRoot={() => {}}
        />
      </QueryClientProvider>
    </Wrap>,
  );
  await waitFor(() =>
    expect(document.querySelector("video")?.getAttribute("src")).toBe("/api/media/m_5/content"),
  );
  const video = document.querySelector("video")!;
  Object.defineProperties(video, {
    videoWidth: { get: () => 1920 },
    videoHeight: { get: () => 1080 },
    duration: { get: () => 100 },
    currentTime: { value: 0, writable: true },
    paused: { get: () => true },
  });
  fireEvent.loadedMetadata(video);
  return { video, onClose, onRefresh };
}

async function openEditor(strict = false) {
  const opened = await openVideo(strict);
  await waitFor(() => expect(button("Edit").disabled).toBe(false));
  fireEvent.click(button("Edit"));
  expect(screen.getByText("Editing")).toBeTruthy();
  return opened;
}

/** Moves the video and tells the page, as playing does. */
function playTo(video: HTMLVideoElement, seconds: number) {
  video.currentTime = seconds;
  fireEvent.timeUpdate(video);
}

function addSection(video: HTMLVideoElement, atSeconds: number) {
  playTo(video, atSeconds);
  fireEvent.click(button("Remove a section"));
}

function typeTime(name: string, text: string) {
  const input = field(name);
  input.focus();
  fireEvent.change(input, { target: { value: text } });
  press("Enter", input);
}

describe("times typed in (spec 18.4)", () => {
  it("are shown to a tenth of a second and read in each form", () => {
    expect(formatEditTime(0)).toBe("0:00.0");
    expect(formatEditTime(80_000)).toBe("1:20.0");
    expect(formatEditTime(3_723_450)).toBe("1:02:03.5");
    expect(parseEditTime("1:20.5")).toBe(80_500);
    expect(parseEditTime(" 1:02:03.5 ")).toBe(3_723_500);
    expect(parseEditTime("45")).toBe(45_000);
    expect(parseEditTime("1:75")).toBeNull();
    expect(parseEditTime("1:60:00")).toBeNull();
    expect(parseEditTime("a:10")).toBeNull();
    expect(parseEditTime("1:2:3:4")).toBeNull();
  });
});

describe("the Edit button (spec 18.1)", () => {
  it("waits until the video is ready", async () => {
    await openVideo();
    await waitFor(() => expect(button("Edit").disabled).toBe(false));
  });

  it("says when FFmpeg is missing", async () => {
    playback = { ...playback, tools: false };
    await openVideo();
    await waitFor(() => expect(button("Edit").title).toBe("Editing needs FFmpeg"));
    expect(button("Edit").disabled).toBe(true);
  });

  it("gives the reason for a copy-protected video", async () => {
    playback = { ...playback, info: { ...playback.info!, protected: true } };
    await openVideo().catch(() => {});
    await waitFor(() =>
      expect(button("Edit").title).toBe("This video is copy-protected and can't be played here."),
    );
    expect(button("Edit").disabled).toBe(true);
  });

  it("is not there for photos", async () => {
    items[5] = { name: "5.jpg", kind: "image", durationMs: null };
    const client = new QueryClient();
    client.setQueryData(["session"], { csrfToken: "t" });
    render(
      <QueryClientProvider client={client}>
        <MediaCarouselDialog
          selection={{ rootId: "r", generation: 1, folderId: "f", recursive: true }}
          order="natural"
          opener={{ index: 4, item: itemAt(5) }}
          gridTotal={TOTAL}
          scanning={false}
          discoveredCount={TOTAL}
          onClose={() => {}}
          onRefresh={() => {}}
          onChangeRoot={() => {}}
        />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });
});

describe("entering and leaving (C10)", () => {
  it("replaces the bar and the slide buttons, and keeps the video where it was", async () => {
    const { video } = await openEditor();
    expect(heading()).toBe("5.mp4");
    expect(screen.queryByText("5 of 10")).toBeNull();
    expect(button("Cancel")).toBeTruthy();
    expect(button("Save as…")).toBeTruthy();
    expect(
      screen.getByText(
        "Choose Save as… to save the result as a new video. The original stays as it is.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Previous" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Cut" }));
    // The arrow keys no longer change the video.
    press("ArrowRight", screen.getByRole("dialog"));
    expect(heading()).toBe("5.mp4");
    playTo(video, 42);
    fireEvent.click(button("Cancel"));
    // Back in View mode at once, on the same video at the same place, without loading it again.
    expect(screen.queryByText("Editing")).toBeNull();
    expect(screen.getByText("5 of 10")).toBeTruthy();
    expect(document.querySelector("video")).toBe(video);
    expect(video.currentTime).toBe(42);
    expect(media.calls).not.toContain("load");
    expect(document.activeElement).toBe(button("Edit"));
  });

  it("leaves with Escape, and the viewer stays open", async () => {
    const { onClose } = await openEditor();
    press("Escape", button("Cancel"));
    expect(screen.queryByText("Editing")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("asks before throwing changes away", async () => {
    const { video } = await openEditor();
    addSection(video, 10);
    fireEvent.click(button("Cancel"));
    const question = screen.getByRole("dialog", { name: "Discard your changes?" });
    expect(document.activeElement).toBe(
      within(question).getByRole("button", { name: "Keep editing" }),
    );
    fireEvent.click(within(question).getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("dialog", { name: "Discard your changes?" })).toBeNull();
    expect(rows()).toEqual(["0:10.0-0:15.0"]);
    // Escape asks too, and Escape in the question keeps editing.
    press("Escape", button("Cancel"));
    press("Escape", screen.getByRole("dialog", { name: "Discard your changes?" }));
    expect(screen.queryByRole("dialog", { name: "Discard your changes?" })).toBeNull();
    expect(screen.getByText("Editing")).toBeTruthy();
    press("Escape", button("Cancel"));
    fireEvent.click(button("Discard"));
    expect(screen.queryByText("Editing")).toBeNull();
    // A new session starts empty.
    fireEvent.click(button("Edit"));
    expect(rows()).toEqual([]);
  });

  it("asks before the page is left while there are changes", async () => {
    const { video } = await openEditor();
    const leave = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(leave()).toBe(false);
    addSection(video, 10);
    expect(leave()).toBe(true);
  });
});

describe("sections (C10)", () => {
  it("are added at the playhead, 5 seconds long or to the end, merged and in order", async () => {
    const { video } = await openEditor();
    expect(screen.getByText("Nothing removed yet.")).toBeTruthy();
    addSection(video, 30);
    addSection(video, 10);
    addSection(video, 97);
    expect(rows()).toEqual(["0:10.0-0:15.0", "0:30.0-0:35.0", "1:37.0-1:40.0"]);
    // Touching or overlapping sections become one.
    addSection(video, 14);
    expect(rows()).toEqual(["0:10.0-0:19.0", "0:30.0-0:35.0", "1:37.0-1:40.0"]);
    expect(summary()).toBe("Original 1:40 · Result 1:23");
    fireEvent.click(button("Restore section 2"));
    expect(rows()).toEqual(["0:10.0-0:19.0", "1:37.0-1:40.0"]);
  });

  it("take typed times, and say what is wrong with them", async () => {
    const { video } = await openEditor();
    addSection(video, 10);
    typeTime("End of section 1", "0:20.5");
    expect(rows()).toEqual(["0:10.0-0:20.5"]);
    typeTime("End of section 1", "soon");
    expect(screen.getByRole("alert").textContent).toBe("Enter a time like 1:05.5.");
    expect(field("End of section 1").getAttribute("aria-invalid")).toBe("true");
    typeTime("End of section 1", "2:00");
    expect(screen.getByRole("alert").textContent).toBe("Enter a time between 0:00.0 and 1:40.0.");
    typeTime("End of section 1", "0:05");
    expect(screen.getByRole("alert").textContent).toBe("The end must be after the start.");
    // Escape takes back what was typed, and does not leave Edit mode.
    press("Escape", field("End of section 1"));
    expect(field("End of section 1").value).toBe("0:20.5");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Editing")).toBeTruthy();
    typeTime("Start of section 1", "0:00");
    typeTime("End of section 1", "1:39.5");
    expect(screen.getByRole("alert").textContent).toBe(
      "At least one second of the video must remain.",
    );
    // The field keeps what was typed; the section stays as it was.
    expect(slider("End of section 1").getAttribute("aria-valuetext")).toBe("0:20.5");
  });

  it("move by a frame or a second with the keys", async () => {
    const { video } = await openEditor();
    addSection(video, 10);
    const end = slider("End of section 1");
    expect(end.getAttribute("aria-valuetext")).toBe("0:15.0");
    press("ArrowRight", end);
    expect(end.getAttribute("aria-valuenow")).toBe("15.033");
    press("ArrowRight", end, { shiftKey: true });
    press("ArrowRight", end, { shiftKey: true });
    expect(end.getAttribute("aria-valuetext")).toBe("0:17.0");
    press("ArrowLeft", slider("Start of section 1"), { shiftKey: true });
    expect(rows()).toEqual(["0:09.0-0:17.0"]);
    // The key belongs to the handle, not to the viewer.
    expect(heading()).toBe("5.mp4");
  });

  it("step by the video's own frame when it is known", async () => {
    playback = { ...playback, info: { ...playback.info!, frameRate: 25 } };
    const { video } = await openEditor();
    addSection(video, 10);
    press("ArrowRight", slider("End of section 1"));
    expect(slider("End of section 1").getAttribute("aria-valuenow")).toBe("15.04");
  });

  it("are made and changed with the pointer", async () => {
    await openEditor();
    // The strip is 1000 pixels wide: 10 pixels are one second.
    const strip = slider("Seek").ownerDocument.querySelector("[class*=strip]")!;
    fireEvent.pointerDown(strip, { clientX: 200 });
    fireEvent.pointerMove(strip, { clientX: 300 });
    fireEvent.pointerUp(strip, { clientX: 300 });
    expect(rows()).toEqual(["0:20.0-0:30.0"]);
    fireEvent.pointerDown(strip, { clientX: 500 });
    fireEvent.pointerMove(strip, { clientX: 600 });
    fireEvent.pointerUp(strip, { clientX: 600 });
    // Dragging the end of the first over the second joins them when it is let go.
    const end = slider("End of section 1");
    fireEvent.pointerDown(end, { clientX: 300 });
    fireEvent.pointerMove(end, { clientX: 550 });
    expect(rows()).toEqual(["0:20.0-0:55.0", "0:50.0-1:00.0"]);
    fireEvent.pointerUp(end, { clientX: 550 });
    expect(rows()).toEqual(["0:20.0-1:00.0"]);
    // A click moves the playhead and selects the section under it.
    fireEvent.pointerDown(strip, { clientX: 800 });
    fireEvent.pointerUp(strip, { clientX: 800 });
    expect(document.querySelector("video")!.currentTime).toBe(80);
    fireEvent.pointerDown(strip, { clientX: 400 });
    fireEvent.pointerUp(strip, { clientX: 400 });
    expect(screen.getByRole("group", { name: "Section 1" }).getAttribute("aria-current")).toBe(
      "true",
    );
  });

  it("show pictures along the strip, asked for one at a time", async () => {
    await openEditor();
    // 1000 pixels hold 12 pictures of 48 px at 16:9.
    await waitFor(() =>
      expect(document.querySelectorAll("[class*=pictures] img")).toHaveLength(12),
    );
    expect(requests.filter((r) => r.endsWith("/frame"))).toHaveLength(12);
  });

  it("are jumped over in the preview", async () => {
    const { video } = await openEditor();
    addSection(video, 10);
    playTo(video, 12);
    fireEvent.seeked(video);
    expect(video.currentTime).toBe(15);
    fireEvent.click(screen.getByRole("switch", { name: "Preview result" }));
    playTo(video, 12);
    expect(video.currentTime).toBe(12);
  });
});

describe("cut mode (spec 18.4)", () => {
  it("allows a copy only for trims, and shows where it starts", async () => {
    const { video } = await openEditor();
    const copy = screen.getByRole<HTMLInputElement>("radio", { name: /Keep original quality/ });
    expect(screen.getByRole<HTMLInputElement>("radio", { name: "Exact" }).checked).toBe(true);
    addSection(video, 0);
    expect(copy.disabled).toBe(false);
    fireEvent.click(copy);
    expect(copy.checked).toBe(true);
    await waitFor(() => expect(keyframeAsked).toEqual([5000]));
    await waitFor(() => expect(document.querySelector("[class*=keyframe]")).not.toBeNull());
    // A section in the middle needs Exact.
    addSection(video, 50);
    expect(copy.disabled).toBe(true);
    expect(copy.checked).toBe(false);
    expect(
      screen.getByText(
        "Only for removing the start or the end. Removing a part in the middle needs Exact.",
      ),
    ).toBeTruthy();
    expect(document.querySelector("[class*=keyframe]")).toBeNull();
  });

  it("is Exact for a file type that cannot be copied", async () => {
    items[5] = { name: "5.avi" };
    await openEditor();
    expect(
      screen.getByRole<HTMLInputElement>("radio", { name: /Keep original quality/ }).disabled,
    ).toBe(true);
    expect(screen.getByText("Not possible for this type of file.")).toBeTruthy();
  });
});

describe("compress panel (C10)", () => {
  const openCompress = async () => {
    const opened = await openEditor();
    fireEvent.click(screen.getByRole("tab", { name: "Compress" }));
    return opened;
  };
  const cell = (row: string, column: 1 | 2) =>
    within(screen.getByRole("row", { name: new RegExp(`^${row}`) })).getAllByRole("cell")[
      column - 1
    ]!.textContent;

  it("shows the figures of the original and the result", async () => {
    estimate = {
      ...baseEstimate(),
      result: {
        ...figures,
        width: 1280,
        height: 720,
        videoBitrate: 1_872_000,
        audioBitrate: 128_000,
        bytes: 25_000_000,
        durationMs: 100_000,
      },
      compressionPercent: 50,
    };
    await openCompress();
    await waitFor(() => expect(cell("File size", 2)).toBe("25 MB"));
    expect(cell("File size", 1)).toBe("50 MB");
    expect(cell("Resolution", 1)).toBe("1920 × 1080");
    expect(cell("Resolution", 2)).toBe("1280 × 720");
    expect(cell("Video bitrate", 2)).toBe("1.9 Mbps");
    expect(cell("Sound bitrate", 2)).toBe("128 kbps");
    expect(cell("Compression", 2)).toBe("50 % smaller");
  });

  it("sends the target, and shows the warnings", async () => {
    await openCompress();
    fireEvent.change(field("Target size"), { target: { value: "2.5" } });
    await waitFor(() =>
      expect(bodies["POST /api/exports/estimate"]).toMatchObject({
        project: { operations: [{ type: "compress", targetBytes: 2_500_000 }] },
        cutMode: "exact",
      }),
    );
    estimate = {
      ...baseEstimate(),
      warnings: ["too_small", "long_export"],
      smallestUsefulBytes: 7_000_000,
      seconds: 3 * 3600,
    };
    fireEvent.change(field("Target size"), { target: { value: "1" } });
    await screen.findByText(
      "This size is too small for a video of this length. The smallest useful size is about 7 MB.",
    );
    // The time is for the export dialog.
    expect(screen.queryByText(/Saving will take/)).toBeNull();
    fireEvent.change(field("Target size"), { target: { value: "lots" } });
    expect(screen.getByRole("alert").textContent).toBe("Enter a size in MB, for example 25.");
    // Without a target the figures are those asked for first, without warnings.
    fireEvent.change(field("Target size"), { target: { value: "" } });
    await waitFor(() => expect(screen.queryByText(/This size is too small/)).toBeNull());
  });

  it("rules out a copy while there is a target", async () => {
    const { video } = await openCompress();
    fireEvent.change(field("Target size"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("tab", { name: "Cut" }));
    addSection(video, 0);
    expect(
      screen.getByRole<HTMLInputElement>("radio", { name: /Keep original quality/ }).disabled,
    ).toBe(true);
    expect(screen.getByText("Not possible with a target size.")).toBeTruthy();
  });
});

describe("export dialog (C10)", () => {
  const exportDialog = () =>
    screen.getByRole("dialog", { name: /Save as|Saved|Saving|saved|Stop/ });

  async function openExport() {
    const opened = await openEditor();
    fireEvent.click(button("Save as…"));
    await waitFor(() => expect(field("Name").value).toBe("5 (edited)"));
    return opened;
  }

  it("offers format, folder and name, with the estimate", async () => {
    await openExport();
    const dialog = exportDialog();
    expect(within(dialog).getByText("Trips")).toBeTruthy();
    expect(within(dialog).getByText(".mp4")).toBeTruthy();
    await within(dialog).findByText("Result 1:40 · About 50 MB · About 3 minutes");
    const format = within(dialog).getByRole<HTMLSelectElement>("combobox", { name: "Format" });
    expect(format.value).toBe("mp4-h264");
    // "Original format" is only for Keep original quality.
    expect(
      within(format).getByRole<HTMLOptionElement>("option", {
        name: "Original format without encoding",
      }).disabled,
    ).toBe(true);
    fireEvent.change(format, { target: { value: "webm-vp9" } });
    expect(within(dialog).getByText(".webm")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change folder" }));
    await within(dialog).findByText("Videos (D:)");
    expect(bodies["POST /api/exports/destination"]).toEqual({ mediaId: "m_5" });
    // Escape closes it, and Edit mode stays.
    press("Escape", format);
    expect(screen.queryByRole("dialog", { name: "Save as" })).toBeNull();
    expect(screen.getByText("Editing")).toBeTruthy();
  });

  it("shows progress, then where it was saved; Done leaves Edit mode and Refresh follows", async () => {
    const { video, onRefresh } = await openExport();
    addSection(video, 0);
    statuses = [
      { state: "running", percent: 42.6, elapsedMs: 42_000, remainingMs: 70_000 },
      { state: "done", percent: 100, elapsedMs: 100_000 },
    ];
    fireEvent.click(within(exportDialog()).getByRole("button", { name: "Save" }));
    await screen.findByText("Saving 5 (edited).mp4");
    expect(bodies["POST /api/exports"]).toMatchObject({
      format: "mp4-h264",
      cutMode: "exact",
      name: "5 (edited)",
    });
    await screen.findByText("Elapsed 0:42 · About 1:10 left");
    expect(screen.getByText("42 %")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("42");
    await screen.findByText("Saved as 5 (edited).mp4 in Trips", {}, { timeout: 3000 });
    fireEvent.click(button("Done"));
    expect(screen.queryByText("Editing")).toBeNull();
    // The new file is inside the root: the grid is refreshed once the viewer closes.
    fireEvent.click(button("Close"));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("stays open under React's development checks", async () => {
    // `next dev` mounts each component, removes it and mounts it again. Browsers report a close
    // a moment later, when the dialog is open again; that report must not close it.
    const close = HTMLDialogElement.prototype.close;
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute("open");
      setTimeout(() => this.dispatchEvent(new Event("close")));
    };
    try {
      await openEditor(true);
      fireEvent.click(button("Save as…"));
      await waitFor(() => expect(field("Name").value).toBe("5 (edited)"));
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(screen.getByRole("dialog", { name: "Save as" })).toBeTruthy();
    } finally {
      HTMLDialogElement.prototype.close = close;
    }
  });

  it("offers the next free name when the name is taken", async () => {
    await openExport();
    created = [
      Response.json(
        { error: { code: "file_exists", fileName: "5 (edited 2).mp4" } },
        { status: 409 },
      ),
    ];
    fireEvent.click(within(exportDialog()).getByRole("button", { name: "Save" }));
    await screen.findByText("A file with this name already exists.");
    fireEvent.click(button("Use “5 (edited 2).mp4”"));
    expect(field("Name").value).toBe("5 (edited 2)");
  });

  it("says why it failed, and can try again", async () => {
    await openExport();
    statuses = [{ state: "failed", errorCode: "not_enough_space" }];
    fireEvent.click(within(exportDialog()).getByRole("button", { name: "Save" }));
    await screen.findByText("The video couldn't be saved", {}, { timeout: 3000 });
    expect(screen.getByText("There isn't enough free space on this drive.")).toBeTruthy();
    fireEvent.click(button("Try again"));
    await waitFor(() => expect(field("Name").value).toBe("5 (edited)"));
  });

  it("asks before it stops, and closes once the worker has stopped", async () => {
    await openExport();
    fireEvent.click(within(exportDialog()).getByRole("button", { name: "Save" }));
    await screen.findByText("Saving 5 (edited).mp4");
    // While it runs, leaving the page asks.
    await waitFor(() => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    });
    fireEvent.click(button("Stop saving"));
    expect(screen.getByText("The unfinished file is deleted.")).toBeTruthy();
    expect(document.activeElement).toBe(button("Keep saving"));
    fireEvent.click(button("Keep saving"));
    // Escape asks too.
    press("Escape", button("Stop saving"));
    statuses = [{ state: "cancelling" }, { state: "cancelled" }];
    await act(async () => fireEvent.click(button("Stop")));
    expect(requests).toContain(`DELETE /api/exports/${EXPORT_ID}`);
    expect(screen.getByRole("img", { name: "Stopping" })).toBeTruthy();
    await waitFor(
      () => expect(screen.queryByRole("dialog", { name: /Save as|Saving|Stop/ })).toBeNull(),
      {
        timeout: 3000,
      },
    );
    expect(screen.getByText("Editing")).toBeTruthy();
  });
});
