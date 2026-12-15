// @vitest-environment jsdom
// C2, C3 and the month headings of C8 (spec 15.2), and the grid's handling of folder changes (spec 6.6, 9.5, 9.7).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/features/browser/App";
import { MediaCard } from "@/features/browser/MediaCard";
import type {
  ChildrenResponse,
  FolderResponse,
  MediaItem,
  MediaPageResponse,
  SessionResponse,
  StatusResponse,
} from "@/shared/api";
import { fakeLayout, urls } from "../support/jsdomLayout";

const ids: Record<string, string> = { f_root: "", f_trips: "Trips", f_empty: "Empty" };
const folderName = (id: string) => ids[id] || "Photos";

const item = (over: Partial<MediaItem> = {}): MediaItem => ({
  id: "m_1",
  folderId: "f_trips",
  name: "001.MOV",
  relativeFolder: "Trips",
  kind: "video",
  durationMs: null,
  availability: "local",
  thumbnailState: "pending",
  ...over,
});

const library: Record<string, { direct: MediaItem[]; all: MediaItem[] }> = {
  f_root: {
    direct: [item({ id: "m_cover", name: "cover.jpg", relativeFolder: "", kind: "image" })],
    all: [
      item({ id: "m_cover", name: "cover.jpg", relativeFolder: "", kind: "image" }),
      item({ id: "m_trip", name: "beach.jpg", relativeFolder: "Trips/Beach", kind: "image" }),
    ],
  },
  f_trips: {
    direct: [],
    all: [item({ id: "m_trip", name: "beach.jpg", relativeFolder: "Trips/Beach", kind: "image" })],
  },
  f_empty: { direct: [], all: [] },
};

type Reply = Response | Promise<Response>;
let mediaReply: (folderId: string, recursive: boolean) => Reply;
let thumbnailReplies: (() => Reply)[];
let thumbnailRequests: string[];
let timelineReply: () => Reply;

function mediaPage(folderId: string, recursive: boolean): MediaPageResponse {
  const { direct, all } = library[folderId]!;
  const items = recursive ? all : direct;
  return {
    items,
    firstPosition: 1,
    totalFound: items.length,
    totalInSubtree: all.length,
    nextCursor: null,
    previousCursor: null,
    order: "natural",
    scanState: "complete",
    anchorPosition: null,
    rootId: "r",
    generation: 1,
  };
}

const picture = (headers: Record<string, string> = {}) =>
  new Response(new Blob(["x"]), { headers: { "Content-Type": "image/webp", ...headers } });

beforeAll(() => {
  fakeLayout(1000, 700);
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    const [, , kind, id, sub] = url.pathname.split("/");
    if (kind === "session")
      return Response.json({
        csrfToken: "t",
        activeRoot: {
          rootId: "r",
          generation: 1,
          displayName: "Photos",
          rootFolderId: "f_root",
        },
        tools: { ffmpeg: true, ffprobe: true },
        thumbnailCacheBytes: 0,
      } satisfies SessionResponse);
    if (kind === "roots")
      return Response.json({
        rootId: "r",
        generation: 1,
        sessionActiveRootId: "r",
        sessionActiveGeneration: 1,
        status: "complete",
        failureCode: null,
        discoveredCount: 2,
        onlineOnlyCount: 0,
        ranksReady: true,
        datesState: "ready",
        datedCount: 2,
        restoreFolderId: null,
        workerAvailable: true,
        skipped: { count: 0, entries: [] },
      } satisfies StatusResponse);
    if (kind === "media") {
      thumbnailRequests.push(id!);
      return (thumbnailReplies.shift() ?? picture)();
    }
    if (sub === "timeline") return timelineReply();
    if (sub === "media") return mediaReply(id!, url.searchParams.get("recursive") === "true");
    const summary = (folderId: string) => ({
      id: folderId,
      name: folderName(folderId),
      relativePath: ids[folderId]!,
      hasChildren: folderId === "f_root",
      scanState: "scanned" as const,
      skipReason: null,
    });
    if (sub === "children")
      return Response.json({
        rootId: "r",
        generation: 1,
        folders: id === "f_root" ? [summary("f_empty"), summary("f_trips")] : [],
      } satisfies ChildrenResponse);
    return Response.json({
      ...summary(id!),
      rootId: "r",
      generation: 1,
      ancestors: id === "f_root" ? [] : [{ id: "f_root", name: "Photos" }],
    } satisfies FolderResponse);
  }) as typeof fetch;
});

beforeEach(() => {
  mediaReply = (folderId, recursive) => Response.json(mediaPage(folderId, recursive));
  thumbnailReplies = [];
  thumbnailRequests = [];
  timelineReply = () =>
    Response.json({
      rootId: "r",
      generation: 1,
      months: [
        { month: "2005-02", firstPosition: 1 },
        { month: "2004-12", firstPosition: 2 },
      ],
    });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const selectFolder = (name: string) =>
  fireEvent.click(within(screen.getByRole("tree")).getByRole("button", { name }));
const cards = () => screen.queryAllByRole("gridcell").map((c) => c.getAttribute("aria-label"));

describe("Include subfolders (C2)", () => {
  it("keeps its value when the folder changes, and offers itself when that helps", async () => {
    render(<App />);
    const toggle = await screen.findByRole("switch", { name: "Include subfolders" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(cards()).toEqual(["cover.jpg", "beach.jpg, in Trips/Beach"]));

    fireEvent.click(toggle);
    await waitFor(() => expect(cards()).toEqual(["cover.jpg"]));
    selectFolder("Trips");
    expect(await screen.findByText("No media found in this folder")).toBeTruthy();
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    const main = screen.getByRole("main");
    fireEvent.click(within(main).getByRole("button", { name: "Include subfolders" }));
    await waitFor(() => expect(cards()).toEqual(["beach.jpg, in Trips/Beach"]));
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    selectFolder("Empty");
    expect(await screen.findByText("No media found")).toBeTruthy();
    expect(within(main).queryByRole("button")).toBeNull();
  });
});

describe("month headings (C8)", () => {
  /** Each row as text: the month, or the names of its cards. */
  const rows = () =>
    screen.queryAllByRole("row").map((row) =>
      within(row)
        .getAllByRole("gridcell")
        .map((c) => c.getAttribute("aria-label") ?? c.textContent)
        .join(" | "),
    );

  it("start each month on a row of its own in date order", async () => {
    render(<App />);
    await waitFor(() => expect(rows()).toEqual(["cover.jpg | beach.jpg, in Trips/Beach"]));
    fireEvent.click(screen.getByRole("switch", { name: "Sort by date" }));
    await waitFor(() =>
      expect(rows()).toEqual([
        "February 2005",
        "cover.jpg",
        "December 2004",
        "beach.jpg, in Trips/Beach",
      ]),
    );
    const grid = screen.getByRole("grid");
    expect(grid.getAttribute("aria-rowcount")).toBe("4");
    expect(within(grid).getByText("February 2005").getAttribute("aria-colspan")).toBe("5");
    // The arrow keys go from card to card, over the heading.
    const first = screen.getByRole("gridcell", { name: "cover.jpg" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe("beach.jpg, in Trips/Beach"),
    );
  });

  it("are left out when the months cannot be loaded", async () => {
    timelineReply = () => Response.json({ error: { code: "internal" } }, { status: 500 });
    render(<App />);
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(screen.getByRole("switch", { name: "Sort by date" }));
    await waitFor(() =>
      expect(screen.getByRole("main").querySelector("[data-order=date]")).toBeTruthy(),
    );
    await waitFor(() => expect(rows()).toEqual(["cover.jpg | beach.jpg, in Trips/Beach"]));
  });
});

describe("changing folders quickly (T2.12)", () => {
  it("never shows an answer that belongs to an earlier folder", async () => {
    let releaseTrips = () => {};
    mediaReply = (folderId, recursive) =>
      folderId === "f_trips"
        ? new Promise((resolve) => {
            releaseTrips = () => resolve(Response.json(mediaPage(folderId, recursive)));
          })
        : Response.json(mediaPage(folderId, recursive));
    render(<App />);
    await waitFor(() => expect(cards()).toHaveLength(2));
    selectFolder("Trips");
    selectFolder("Empty");
    await screen.findByText("No media found");
    await act(async () => releaseTrips());
    expect(cards()).toEqual([]);
    expect(screen.getByText("No media found")).toBeTruthy();
  });

  it("shows a message and Retry when a list cannot be loaded", async () => {
    mediaReply = () => Response.json({ error: { code: "not_found" } }, { status: 404 });
    render(<App />);
    await screen.findByText("This item is no longer available.");
    mediaReply = (folderId, recursive) => Response.json(mediaPage(folderId, recursive));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(cards()).toHaveLength(2));
  });
});

describe("MediaCard (C3)", () => {
  const show = (over: Partial<MediaItem>, showFolder = true) =>
    render(<MediaCard item={item(over)} index={0} showFolder={showFolder} scrolling={false} />);

  it("shows name, folder and the badge, with the duration once it is known", async () => {
    thumbnailReplies = [() => picture({ "X-Duration-Ms": "18400" })];
    const { container, unmount } = show({});
    expect(container.textContent).toBe("Video001.MOVTrips");
    await waitFor(() => expect(container.textContent).toBe("0:18001.MOVTrips"));
    const url = container.querySelector("img")!.src;
    expect(url).toMatch(/^blob:/);
    const before = urls.revoked;
    unmount();
    expect(urls.revoked).toBe(before + 1);
  });

  it("leaves the folder out when subfolders are off", () => {
    const { container } = show({ durationMs: 3_723_000 }, false);
    expect(container.textContent).toBe("1:02:03001.MOV");
  });

  it("gives a long name a title", () => {
    show({ name: "IMG_20230412_0412.jpg", kind: "image" });
    expect(screen.getByTitle("IMG_20230412_0412.jpg").textContent).toBe("IMG_20230412_0412.jpg");
  });

  it.each([
    [{ availability: "online_only" as const }, "Online only"],
    [{ thumbnailState: "failed" as const }, "Preview unavailable"],
    [{ thumbnailState: "unavailable" as const }, "Video"],
  ])("never asks for a preview for %o", async (over, text) => {
    const { container } = show(over);
    expect(container.textContent).toContain(text);
    await act(async () => {});
    expect(thumbnailRequests).toEqual([]);
  });

  it("asks again with growing pauses while the preview is being made", async () => {
    vi.useFakeTimers();
    const queued = () => new Response(null, { status: 202 });
    thumbnailReplies = Array.from({ length: 7 }, () => queued);
    const { container } = show({});
    const counts: number[] = [];
    for (const ms of [0, 200, 400, 800, 1600, 3000, 3000]) {
      await act(() => vi.advanceTimersByTimeAsync(ms));
      counts.push(thumbnailRequests.length);
    }
    expect(counts).toEqual([1, 2, 3, 4, 5, 6, 7]);
    await act(() => vi.advanceTimersByTimeAsync(2999));
    expect(thumbnailRequests).toHaveLength(7);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(container.querySelector("img")).not.toBeNull();
  });

  it("loads a finished preview directly, and falls back when it is gone", async () => {
    const { container } = show({ thumbnailState: "ready", durationMs: 2000 });
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("/api/media/m_1/thumbnail");
    await act(async () => {});
    expect(thumbnailRequests).toEqual([]);

    fireEvent.error(img);
    await waitFor(() => expect(container.querySelector("img")?.src).toMatch(/^blob:/));
    expect(thumbnailRequests).toEqual(["m_1"]);
  });

  it("stops at a final error", async () => {
    thumbnailReplies = [
      () => Response.json({ error: { code: "thumbnail_failed" } }, { status: 422 }),
    ];
    show({});
    expect(await screen.findByText("Preview unavailable")).toBeTruthy();
    expect(thumbnailRequests).toHaveLength(1);
  });
});
