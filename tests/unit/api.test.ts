// API routes (plan T1.4, T1.8, T1.13): session, pick, status, folders. Handlers are called
// directly with Request objects and the stub picker.
import { spawnSync } from "node:child_process";
import { writeFile, readFile, rm, mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as childrenRoute } from "@/app/api/folders/[folderId]/children/route";
import { GET as folderRoute } from "@/app/api/folders/[folderId]/route";
import { POST as pickRoute } from "@/app/api/roots/pick/route";
import { GET as statusRoute } from "@/app/api/roots/[rootId]/status/route";
import { GET as sessionRoute } from "@/app/api/session/route";
import { acquirePickerLock, releasePickerLock } from "@/server/catalogue/roots";
import { serverDb, setServiceValue } from "@/server/db/open";
import type {
  ChildrenResponse,
  FolderResponse,
  PickResponse,
  SessionResponse,
  StatusResponse,
} from "@/shared/api";
import { makeBasicFixture, type BasicFixture } from "../fixtures/make-basic";
import { makeEdgeFixture, removeEdgeFixture, type EdgeManifest } from "../fixtures/make-edge";
import { scanAndRank, tempCatalogue, type TempCatalogue } from "../support/catalogue";

const ORIGIN = "http://127.0.0.1:3210";

let basic: BasicFixture;
let edgeBase: string;
let edge: EdgeManifest;
let cat: TempCatalogue;
let stubFile: string;

beforeAll(async () => {
  basic = await makeBasicFixture();
  edgeBase = await mkdtemp(path.join(os.tmpdir(), "lmv-api-edge-"));
  edge = await makeEdgeFixture(edgeBase);
});

afterAll(async () => {
  await basic.remove();
  await removeEdgeFixture(edgeBase);
  await rm(edgeBase, { recursive: true, force: true });
});

beforeEach(async () => {
  cat = await tempCatalogue();
  stubFile = path.join(cat.dataDir, "picker-stub.json");
  process.env.MEDIA_VIEWER_PICKER = "stub";
  process.env.MEDIA_VIEWER_PICKER_STUB_FILE = stubFile;
  delete process.env.MEDIA_VIEWER_PORT;
});

afterEach(async () => {
  await cat.cleanup();
});

type Init = {
  method?: string;
  cookie?: string | null;
  csrf?: string | null;
  origin?: string | null;
  body?: unknown;
  host?: string;
};

function request(urlPath: string, init: Init = {}): Request {
  const headers = new Headers();
  if (init.cookie) headers.set("cookie", `lmv_session=${init.cookie}`);
  if (init.csrf) headers.set("x-csrf-token", init.csrf);
  if (init.origin !== null) headers.set("origin", init.origin ?? ORIGIN);
  return new Request(`http://${init.host ?? "127.0.0.1:3210"}${urlPath}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function newSession(): Promise<{ cookie: string; csrf: string; body: SessionResponse }> {
  const res = await sessionRoute(request("/api/session"));
  const setCookie = res.headers.get("set-cookie") ?? "";
  const cookie = /lmv_session=([^;]+)/.exec(setCookie)?.[1] ?? "";
  const body = (await res.json()) as SessionResponse;
  return { cookie, csrf: body.csrfToken, body };
}

async function stub(answer: object): Promise<void> {
  await writeFile(stubFile, JSON.stringify(answer));
}

async function pick(s: { cookie: string; csrf: string }, body: unknown = {}): Promise<Response> {
  return pickRoute(
    request("/api/roots/pick", { method: "POST", cookie: s.cookie, csrf: s.csrf, body }),
  );
}

const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });

async function errorCode(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code;
}

describe("GET /api/session", () => {
  it("creates a session with a strict, HttpOnly cookie and reuses it", async () => {
    const s = await newSession();
    expect(s.cookie).toMatch(/^s_/);
    expect(s.body.activeRoot).toBeNull();
    const res = await sessionRoute(request("/api/session"));
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Strict; Path=\//);

    const again = await sessionRoute(request("/api/session", { cookie: s.cookie }));
    expect(again.headers.get("set-cookie")).toBeNull();
    expect(((await again.json()) as SessionResponse).csrfToken).toBe(s.csrf);
  });

  it("sends the security headers", async () => {
    const res = await sessionRoute(request("/api/session"));
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("rejects an unexpected Host", async () => {
    const res = await sessionRoute(request("/api/session", { host: "evil.example:3210" }));
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("bad_host");
  });
});

describe("request guard on POST /api/roots/pick (T1.4)", () => {
  it("needs a session, the right Origin and the CSRF token", async () => {
    const s = await newSession();
    await stub({ status: "cancelled" });
    const noSession = await pickRoute(request("/api/roots/pick", { method: "POST", csrf: s.csrf }));
    expect(noSession.status).toBe(401);
    const noToken = await pickRoute(
      request("/api/roots/pick", { method: "POST", cookie: s.cookie }),
    );
    expect(await errorCode(noToken)).toBe("csrf_failed");
    const wrongToken = await pickRoute(
      request("/api/roots/pick", { method: "POST", cookie: s.cookie, csrf: "x" }),
    );
    expect(wrongToken.status).toBe(403);
    const wrongOrigin = await pickRoute(
      request("/api/roots/pick", {
        method: "POST",
        cookie: s.cookie,
        csrf: s.csrf,
        origin: "http://evil.example",
      }),
    );
    expect(await errorCode(wrongOrigin)).toBe("csrf_failed");
    const noOrigin = await pickRoute(
      request("/api/roots/pick", { method: "POST", cookie: s.cookie, csrf: s.csrf, origin: null }),
    );
    expect(noOrigin.status).toBe(403);
    expect((await pick(s)).status).toBe(204);
  });

  it("rejects an invalid body", async () => {
    const s = await newSession();
    expect((await pick(s, { startAt: "C:\\Windows" })).status).toBe(400);
    expect((await pick(s, { extra: 1 })).status).toBe(400);
  });
});

describe("POST /api/roots/pick (T1.8)", () => {
  it("returns 204 on cancel and changes nothing", async () => {
    const s = await newSession();
    await stub({ status: "cancelled" });
    expect((await pick(s)).status).toBe(204);
    const session = (await (
      await sessionRoute(request("/api/session", { cookie: s.cookie }))
    ).json()) as SessionResponse;
    expect(session.activeRoot).toBeNull();
  });

  it("switches to a valid folder in one transaction", async () => {
    const s = await newSession();
    await stub({ status: "selected", path: basic.root, driveType: "Fixed" });
    const res = await pick(s);
    expect(res.status).toBe(201);
    const root = (await res.json()) as PickResponse;
    expect(root).toMatchObject({ generation: 1, displayName: path.basename(basic.root) });

    const db = serverDb();
    expect(db.prepare("SELECT status FROM roots WHERE id = ?").get(root.rootId)).toEqual({
      status: "scanning",
    });
    expect(
      db.prepare("SELECT relativePath, scanState FROM folders WHERE id = ?").get(root.rootFolderId),
    ).toEqual({
      relativePath: "",
      scanState: "pending",
    });
    expect(db.prepare("SELECT type, state FROM jobs WHERE rootId = ?").all(root.rootId)).toEqual([
      { type: "scan", state: "queued" },
    ]);
    const session = (await (
      await sessionRoute(request("/api/session", { cookie: s.cookie }))
    ).json()) as SessionResponse;
    expect(session.activeRoot).toEqual(root);
  });

  it("retires the previous root when switching", async () => {
    const s = await newSession();
    await stub({ status: "selected", path: basic.root, driveType: "Fixed" });
    const first = (await (await pick(s)).json()) as PickResponse;
    await stub({ status: "selected", path: edge.root, driveType: "Fixed" });
    const second = (await (await pick(s)).json()) as PickResponse;
    const db = serverDb();
    expect(db.prepare("SELECT status FROM roots WHERE id = ?").get(first.rootId)).toEqual({
      status: "cancelled",
    });
    expect(
      db.prepare("SELECT type, state FROM jobs WHERE rootId = ? ORDER BY id").all(first.rootId),
    ).toEqual([
      { type: "scan", state: "cancelled" },
      { type: "purge", state: "queued" },
    ]);
    expect(second.rootId).not.toBe(first.rootId);
  });

  it.each([
    [
      "missing folder",
      () => ({ path: path.join(basic.root, "nope"), driveType: "Fixed" }),
      "root_not_found",
    ],
    [
      "a file",
      () => ({ path: path.join(basic.root, "cover.jpg"), driveType: "Fixed" }),
      "root_not_directory",
    ],
    ["a network drive", () => ({ path: basic.root, driveType: "Network" }), "root_not_local"],
    [
      "a UNC path",
      () => ({ path: "\\\\server\\share\\Photos", driveType: "Network" }),
      "root_not_local",
    ],
    [
      "a locked folder",
      () => ({ path: path.join(edge.root, "denied"), driveType: "Fixed" }),
      "root_unreadable",
    ],
    ["the app data folder", () => ({ path: cat.dataDir, driveType: "Fixed" }), "root_is_app_data"],
  ])("rejects %s with 422 and keeps the previous root", async (_label, answer, code) => {
    const s = await newSession();
    await stub({ status: "selected", path: basic.root, driveType: "Fixed" });
    const previous = (await (await pick(s)).json()) as PickResponse;
    await stub({ status: "selected", ...answer() });
    const res = await pick(s);
    expect(res.status).toBe(422);
    expect(await errorCode(res)).toBe(code);
    const session = (await (
      await sessionRoute(request("/api/session", { cookie: s.cookie }))
    ).json()) as SessionResponse;
    expect(session.activeRoot?.rootId).toBe(previous.rootId);
  });

  it("Retry reopens the picker at the failed folder", async () => {
    const s = await newSession();
    const failed = path.join(basic.root, "nope");
    await stub({ status: "selected", path: failed, driveType: "Fixed" });
    expect((await pick(s)).status).toBe(422);
    await stub({ status: "cancelled" });
    expect((await pick(s, { startAt: "lastFailed" })).status).toBe(204);
    const calls = (await readFile(`${stubFile}.calls`, "utf8"))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(calls).toEqual([{ startAt: null }, { startAt: failed }]);
  });

  it("returns 409 while another picker is open", async () => {
    const s = await newSession();
    await stub({ status: "cancelled" });
    expect(acquirePickerLock(serverDb(), 60_000)).toBe(true);
    const res = await pick(s);
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe("picker_busy");
    releasePickerLock(serverDb());
    expect((await pick(s)).status).toBe(204);
  });

  it("ignores a lock left by a server that has stopped", async () => {
    const s = await newSession();
    await stub({ status: "cancelled" });
    // A process that has certainly ended.
    const ended = spawnSync(process.execPath, ["--version"]).pid;
    setServiceValue(serverDb(), "pickerLock", `${ended}:${Date.now() + 60_000}`);
    expect((await pick(s)).status).toBe(204);
  });

  it("returns 500 when the picker fails", async () => {
    const s = await newSession();
    await stub({ status: "error", message: "boom" });
    const res = await pick(s);
    expect(res.status).toBe(500);
    expect(await errorCode(res)).toBe("picker_unavailable");
  });
});

describe("status and folder routes (T1.13)", () => {
  async function scannedBasic() {
    const s = await newSession();
    await stub({ status: "selected", path: basic.root, driveType: "Fixed" });
    const root = (await (await pick(s)).json()) as PickResponse;
    await scanAndRank(serverDb(), root.rootId);
    return { s, root };
  }

  it("reports scan status, and root_changed for a root that is no longer active", async () => {
    const s = await newSession();
    await stub({ status: "selected", path: basic.root, driveType: "Fixed" });
    const root = (await (await pick(s)).json()) as PickResponse;
    const url = `/api/roots/${root.rootId}/status`;
    let status = (await (
      await statusRoute(request(url, { cookie: s.cookie }), params({ rootId: root.rootId }))
    ).json()) as StatusResponse;
    expect(status).toMatchObject({
      status: "scanning",
      discoveredCount: 0,
      generation: 1,
      sessionActiveRootId: root.rootId,
    });

    await scanAndRank(serverDb(), root.rootId);
    status = (await (
      await statusRoute(request(url, { cookie: s.cookie }), params({ rootId: root.rootId }))
    ).json()) as StatusResponse;
    expect(status).toMatchObject({
      status: "complete",
      discoveredCount: 4,
      skipped: { count: 0, entries: [] },
    });

    await stub({ status: "selected", path: edge.root, driveType: "Fixed" });
    const next = (await (await pick(s)).json()) as PickResponse;
    const stale = await statusRoute(
      request(url, { cookie: s.cookie }),
      params({ rootId: root.rootId }),
    );
    expect(stale.status).toBe(409);
    const body = (await stale.json()) as { error: { code: string; sessionActiveRootId: string } };
    expect(body.error).toMatchObject({ code: "root_changed", sessionActiveRootId: next.rootId });
  });

  it("lists children in natural order and returns ancestors", async () => {
    const { s, root } = await scannedBasic();
    const kids = (await (
      await childrenRoute(
        request(`/api/folders/${root.rootFolderId}/children`, { cookie: s.cookie }),
        params({ folderId: root.rootFolderId }),
      )
    ).json()) as ChildrenResponse;
    expect(kids.folders.map((f) => f.name)).toEqual(["Family", "Trips"]);
    const trips = kids.folders[1]!;
    expect(trips).toMatchObject({ hasChildren: true, scanState: "scanned", relativePath: "Trips" });

    const tripKids = (await (
      await childrenRoute(
        request(`/api/folders/${trips.id}/children`, { cookie: s.cookie }),
        params({ folderId: trips.id }),
      )
    ).json()) as ChildrenResponse;
    const beach = tripKids.folders[0]!;
    const details = (await (
      await folderRoute(
        request(`/api/folders/${beach.id}`, { cookie: s.cookie }),
        params({ folderId: beach.id }),
      )
    ).json()) as FolderResponse;
    expect(details.ancestors.map((a) => a.name)).toEqual([path.basename(basic.root), "Trips"]);
    expect(details).toMatchObject({
      name: "Beach",
      relativePath: "Trips/Beach",
      hasChildren: false,
    });
  });

  it("returns 404 for folders of another root and 400 for malformed ids", async () => {
    const { s, root } = await scannedBasic();
    await stub({ status: "selected", path: edge.root, driveType: "Fixed" });
    await pick(s);
    const old = await folderRoute(
      request(`/api/folders/${root.rootFolderId}`, { cookie: s.cookie }),
      params({ folderId: root.rootFolderId }),
    );
    expect(old.status).toBe(404);
    const other = await newSession();
    const foreign = await childrenRoute(
      request(`/api/folders/${root.rootFolderId}/children`, { cookie: other.cookie }),
      params({ folderId: root.rootFolderId }),
    );
    expect(foreign.status).toBe(404);
    const bad = await folderRoute(
      request("/api/folders/nope", { cookie: s.cookie }),
      params({ folderId: "nope" }),
    );
    expect(bad.status).toBe(400);
  });
});
