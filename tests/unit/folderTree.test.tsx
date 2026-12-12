// @vitest-environment jsdom
// C1: expanding never changes the selection; selecting highlights the row (spec 9.3).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { FolderTree } from "@/features/browser/FolderTree";
import type { ChildrenResponse, FolderResponse, FolderSummary } from "@/shared/api";

const summary = (id: string, name: string, hasChildren = false): FolderSummary => ({
  id,
  name,
  relativePath: name,
  hasChildren,
  scanState: "scanned",
  skipReason: null,
});

const tree: Record<string, FolderSummary[]> = {
  f_root: [summary("f_family", "Family"), summary("f_trips", "Trips", true)],
  f_trips: [summary("f_beach", "Beach")],
  f_beach: [],
  f_family: [],
};
const names: Record<string, string> = {
  f_root: "Photos",
  f_family: "Family",
  f_trips: "Trips",
  f_beach: "Beach",
};
const parents: Record<string, string[]> = {
  f_root: [],
  f_family: ["f_root"],
  f_trips: ["f_root"],
  f_beach: ["f_root", "f_trips"],
};

beforeAll(() => {
  // jsdom has no layout: every element measures 0 x 0, so the virtualiser would render no rows.
  // Give elements a panel-sized box.
  for (const prop of ["offsetHeight", "clientHeight"] as const) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => 600 });
  }
  for (const prop of ["offsetWidth", "clientWidth"] as const) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => 280 });
  }
  HTMLElement.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 280, 600);
  HTMLElement.prototype.scrollTo = () => {};
  // jsdom has no ResizeObserver either.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const children = /\/api\/folders\/([^/]+)\/children$/.exec(url);
    if (children) {
      const body: ChildrenResponse = {
        rootId: "r",
        generation: 1,
        folders: tree[children[1]!] ?? [],
      };
      return Response.json(body);
    }
    const id = /\/api\/folders\/([^/]+)$/.exec(url)![1]!;
    const body: FolderResponse = {
      ...summary(id, names[id]!, (tree[id] ?? []).length > 0),
      relativePath: id === "f_root" ? "" : names[id]!,
      rootId: "r",
      generation: 1,
      ancestors: parents[id]!.map((p) => ({ id: p, name: names[p]! })),
    };
    return Response.json(body);
  }) as typeof fetch;
});

afterEach(cleanup);

function renderTree(selectedId: string, onSelect = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (sel: string) => (
    <QueryClientProvider client={client}>
      <FolderTree
        rootId="r"
        generation={1}
        rootFolderId="f_root"
        rootName="Photos"
        scanning={false}
        selectedId={sel}
        onSelect={onSelect}
      />
    </QueryClientProvider>
  );
  const utils = render(view(selectedId));
  return { ...utils, onSelect, rerenderWith: (sel: string) => utils.rerender(view(sel)) };
}

const item = (name: string) => screen.getByText(name).closest("[role=treeitem]")!;

describe("FolderTree (C1)", () => {
  it("expands without selecting, and selects on name click", async () => {
    const { onSelect, rerenderWith } = renderTree("f_root");
    await screen.findByText("Trips");
    expect(item("Photos").getAttribute("aria-selected")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Expand Trips" }));
    await screen.findByText("Beach");
    expect(onSelect).not.toHaveBeenCalled();
    expect(item("Trips").getAttribute("aria-expanded")).toBe("true");
    expect(item("Trips").getAttribute("aria-selected")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Beach" }));
    expect(onSelect).toHaveBeenCalledWith("f_beach");
    rerenderWith("f_beach");
    expect(item("Beach").getAttribute("aria-selected")).toBe("true");
    expect(item("Photos").getAttribute("aria-selected")).toBe("false");
  });

  it("moves with the arrow keys and selects with Enter", async () => {
    const { onSelect } = renderTree("f_root");
    await screen.findByText("Trips");
    const treeEl = screen.getByRole("tree");
    act(() => treeEl.focus());
    fireEvent.keyDown(treeEl, { key: "ArrowDown" });
    fireEvent.keyDown(treeEl, { key: "ArrowDown" });
    expect(treeEl.getAttribute("aria-activedescendant")).toBe("tree-f_trips");
    fireEvent.keyDown(treeEl, { key: "ArrowRight" });
    await screen.findByText("Beach");
    fireEvent.keyDown(treeEl, { key: "ArrowRight" });
    expect(treeEl.getAttribute("aria-activedescendant")).toBe("tree-f_beach");
    fireEvent.keyDown(treeEl, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("f_beach");
    fireEvent.keyDown(treeEl, { key: "ArrowLeft" });
    expect(treeEl.getAttribute("aria-activedescendant")).toBe("tree-f_trips");
    fireEvent.keyDown(treeEl, { key: "ArrowLeft" });
    expect(screen.queryByText("Beach")).toBeNull();
  });

  it("reveals a folder selected elsewhere by expanding its ancestors", async () => {
    renderTree("f_beach");
    await screen.findByText("Beach");
    expect(item("Trips").getAttribute("aria-expanded")).toBe("true");
    expect(item("Beach").getAttribute("aria-selected")).toBe("true");
  });
});
