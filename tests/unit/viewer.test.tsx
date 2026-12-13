// @vitest-environment jsdom
// The viewer (spec 10): C4 edges and wording, C5 late answers, C6 arrow keys, messages and release.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MediaCarouselDialog,
  type MediaCarouselDialogProps,
} from "@/features/viewer/MediaCarouselDialog";
import type { MediaItem, MediaPageResponse } from "@/shared/api";
import { fakeLayout, fakeViewerElements, media } from "../support/jsdomLayout";

let total: number;
let kinds: Record<number, Partial<MediaItem>>;
/** Replaces the answer for one page; returns undefined for the normal one. */
let pageReply: (page: number) => Promise<void> | undefined;
let contentStatus: number;
let requests: string[];

/** The item at a one-based position, which is also its number. */
const itemAt = (position: number): MediaItem => ({
  id: `m_${position}`,
  folderId: "f",
  name: `${position}.jpg`,
  relativeFolder: "Trips",
  kind: "image",
  durationMs: null,
  availability: "local",
  thumbnailState: "ready",
  ...kinds[position],
});

function page(first: number): MediaPageResponse {
  const count = Math.max(0, Math.min(100, total - first + 1));
  return {
    items: Array.from({ length: count }, (_, i) => itemAt(first + i)),
    firstPosition: first,
    totalFound: total,
    totalInSubtree: total,
    nextCursor: null,
    previousCursor: null,
    order: "natural",
    scanState: "complete",
    anchorPosition: null,
    rootId: "r",
    generation: 1,
  };
}

beforeAll(() => {
  fakeLayout(1000, 700);
  fakeViewerElements({ width: 4000, height: 3000 });
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    requests.push(`${init?.method ?? "GET"} ${url.pathname}`);
    if (url.pathname.endsWith("/content")) return new Response(null, { status: contentStatus });
    if (url.pathname === "/api/session/viewer") return new Response(null, { status: 204 });
    const first = Number(url.searchParams.get("position"));
    await pageReply(Math.floor(first / 100));
    return Response.json(page(first));
  }) as typeof fetch;
});
beforeEach(() => {
  total = 250;
  kinds = {};
  pageReply = () => undefined;
  contentStatus = 200;
  requests = [];
  media.calls = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function open(position: number, over: Partial<MediaCarouselDialogProps> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["session"], { csrfToken: "t" });
  const onClose = vi.fn();
  const ui = (more: Partial<MediaCarouselDialogProps> = {}) => (
    <QueryClientProvider client={client}>
      <MediaCarouselDialog
        selection={{ rootId: "r", generation: 1, folderId: "f", recursive: true }}
        order="natural"
        opener={{ index: position - 1, item: itemAt(position) }}
        gridTotal={total}
        scanning={false}
        discoveredCount={total}
        onClose={onClose}
        onRefresh={() => {}}
        onChangeRoot={() => {}}
        {...over}
        {...more}
      />
    </QueryClientProvider>
  );
  const view = render(ui());
  return { onClose, update: (more: Partial<MediaCarouselDialogProps>) => view.rerender(ui(more)) };
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const enabled = () => [!button("Previous").disabled, !button("Next").disabled];
const heading = () => screen.getByRole("heading").textContent;
const press = (key: string, target: Element = document.activeElement!) =>
  fireEvent.keyDown(target, { key });
const previews = () =>
  [...document.querySelectorAll("[data-active] img[alt='']")].map((i) => i.getAttribute("src"));

describe("position and edges (C4)", () => {
  it("disables Previous at the first item and Next at the last", async () => {
    total = 3;
    open(1);
    expect(screen.getByText("1 of 3")).toBeTruthy();
    expect(heading()).toBe("1.jpg");
    expect(screen.getByText("Trips")).toBeTruthy();
    expect(document.activeElement).toBe(button("Close"));
    expect(enabled()).toEqual([false, true]);
    fireEvent.click(button("Next"));
    await waitFor(() => expect(heading()).toBe("2.jpg"));
    expect(enabled()).toEqual([true, true]);
    button("Next").focus();
    fireEvent.click(button("Next"));
    expect(enabled()).toEqual([true, false]);
    // The disabled button gives its focus to the viewer, so keys still work.
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    press("ArrowRight");
    expect(heading()).toBe("3.jpg");
    press("ArrowLeft");
    expect(heading()).toBe("2.jpg");
  });

  it("disables both for a single item", () => {
    total = 1;
    open(1);
    expect(screen.getByText("1 of 1")).toBeTruthy();
    expect(enabled()).toEqual([false, false]);
  });

  it("says 'found so far' while scanning, and lets Next continue when more is found", async () => {
    total = 145;
    const { update } = open(145, { scanning: true, order: "discovery" });
    expect(screen.getByText("145 of 145 found so far")).toBeTruthy();
    expect(enabled()).toEqual([true, false]);
    total = 12_450;
    update({ scanning: true, discoveredCount: total });
    await screen.findByText(/^145 of 12,450 found so far$/);
    expect(enabled()).toEqual([true, true]);
    fireEvent.click(button("Next"));
    await waitFor(() => expect(heading()).toBe("146.jpg"));
    update({ scanning: false, discoveredCount: total });
    expect(screen.getByText(/^146 of 12,450$/)).toBeTruthy();
  });
});

describe("fast navigation (C5)", () => {
  it("shows the place asked for last, whatever order the answers come in", async () => {
    const release: Record<number, () => void> = {};
    pageReply = (p) =>
      p === 0 ? undefined : new Promise((resolve) => (release[p] = () => resolve()));
    open(95);
    for (let i = 0; i < 110; i++) press("ArrowRight");
    // Page 1 and 2 are on their way. The position moved at once and no old picture is left.
    expect(screen.getByText("205 of 250")).toBeTruthy();
    expect(heading()).toBe("Loading");
    expect(previews()).toEqual([]);
    await waitFor(() => expect(Object.keys(release)).toEqual(["1", "2"]));
    await act(async () => release[2]!());
    await waitFor(() => expect(heading()).toBe("205.jpg"));
    expect(previews()).toEqual(["/api/media/m_205/thumbnail"]);
    await act(async () => release[1]!());
    expect(heading()).toBe("205.jpg");
    expect(previews()).toEqual(["/api/media/m_205/thumbnail"]);
  });

  it("opens no original on the way, and announces only where it stops", async () => {
    open(10);
    await waitFor(() => expect(requests).toContain("GET /api/folders/f/media"));
    for (let i = 0; i < 20; i++) press("ArrowRight");
    const originals = () =>
      [...document.querySelectorAll("img")]
        .map((i) => i.getAttribute("src"))
        .filter((src) => src?.endsWith("/content"));
    expect(originals()).toEqual([]);
    await waitFor(() => expect(originals()).toEqual(["/api/media/m_30/content"]));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("30.jpg, 30 of 250"));
  });
});

describe("arrow keys (C6)", () => {
  it("pan an enlarged picture, and change slides at fit", async () => {
    open(5);
    await screen.findByText("100%");
    for (const el of document.querySelectorAll("img")) fireEvent.load(el);
    press("+");
    expect(screen.getByText("150%")).toBeTruthy();
    press("ArrowRight");
    expect(heading()).toBe("5.jpg");
    press("0");
    expect(screen.getByText("100%")).toBeTruthy();
    press("ArrowRight");
    await waitFor(() => expect(heading()).toBe("6.jpg"));
  });

  it("start every slide at fit", async () => {
    open(5);
    await screen.findByText("100%");
    for (const el of document.querySelectorAll("img")) fireEvent.load(el);
    fireEvent.click(button("Zoom in"));
    expect(screen.getByText("150%")).toBeTruthy();
    fireEvent.click(button("Next"));
    fireEvent.click(button("Previous"));
    expect(screen.getByText("100%")).toBeTruthy();
  });

  it("belong to the video when the focus is in it", async () => {
    kinds[5] = { name: "5.mp4", kind: "video" };
    open(5);
    await waitFor(() => expect(document.querySelector("video")).not.toBeNull());
    const video = document.querySelector("video")!;
    expect(video.autoplay).toBe(false);
    expect(video.getAttribute("preload")).toBe("metadata");
    press("ArrowRight", video);
    expect(heading()).toBe("5.mp4");
    press("ArrowRight", button("Close"));
    await waitFor(() => expect(heading()).toBe("6.jpg"));
    expect(document.querySelector("video")).toBeNull();
    expect(media.calls).toEqual(["pause", "load"]);
    expect(video.hasAttribute("src")).toBe(false);
  });
});

describe("files that cannot be shown (spec 10.8)", () => {
  it.each([
    [415, "This browser cannot play this video"],
    [404, "This file is unavailable. It may have been moved or the drive disconnected."],
  ])("explains a video error with status %i", async (status, text) => {
    kinds[5] = { kind: "video" };
    contentStatus = status;
    open(5);
    await waitFor(() => expect(document.querySelector("video")).not.toBeNull());
    fireEvent.error(document.querySelector("video")!);
    expect((await screen.findByRole("alert")).textContent).toContain(text);
    expect(document.querySelector("video")).toBeNull();
    expect(screen.queryByRole("button", { name: "Change root" }) !== null).toBe(status === 404);
    expect(enabled()).toEqual([true, true]);
  });

  it("does not leave the sound of a video without a picture playing", async () => {
    kinds[5] = { kind: "video" };
    open(5);
    await waitFor(() => expect(document.querySelector("video")).not.toBeNull());
    fireEvent.loadedMetadata(document.querySelector("video")!); // videoWidth is 0 in jsdom
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This browser cannot play this video",
    );
    expect(media.calls[0]).toBe("pause");
  });

  it("never asks for the original of an online-only file", async () => {
    kinds[5] = { availability: "online_only", thumbnailState: "pending" };
    open(5);
    expect(screen.getByRole("alert").textContent).toContain("stored online only");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(requests.filter((r) => r.includes("m_5"))).toEqual([]);
  });
});

describe("opening and closing", () => {
  it("holds the lease while open, and reports the last item seen", async () => {
    const { onClose } = open(5);
    await waitFor(() => expect(requests).toContain("PUT /api/session/viewer"));
    press("ArrowRight");
    await waitFor(() => expect(heading()).toBe("6.jpg"));
    const before = requests.filter((r) => r.startsWith("PUT")).length;
    fireEvent.click(button("Close"));
    expect(onClose).toHaveBeenCalledWith({ index: 5, item: itemAt(6) });
    cleanup();
    expect(requests.filter((r) => r.startsWith("PUT"))).toHaveLength(before + 1);
  });
});
