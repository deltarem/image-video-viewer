// Headers, content security policy and foreign pages (plan T4.4, T4.5): E12.
import { expect, test } from "@playwright/test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { cards, chooseRoot, fixtures } from "./app";
import { E2E_PORT } from "./env";

/** Playwright's own client follows the system; this one sends exactly the headers it is given. */
function send(url: string, options: http.RequestOptions = {}): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port: E2E_PORT, path: url, ...options },
      (res) => {
        res.resume();
        resolve(res);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

test("E12: another host name is refused, for pages and for the API", async () => {
  for (const url of ["/", "/api/session"]) {
    expect((await send(url)).statusCode).toBe(200);
    expect((await send(url, { headers: { host: `localhost:${E2E_PORT}` } })).statusCode).toBe(200);
    for (const host of ["evil.example", `evil.example:${E2E_PORT}`, "127.0.0.1", "127.0.0.1:80"])
      expect((await send(url, { headers: { host } })).statusCode, `${url} as ${host}`).toBe(403);
  }
});

test("E12: changes need the token and the app's own origin", async ({ page }) => {
  await chooseRoot(page, fixtures().basicRoot);
  const answers = await page.evaluate(async () => {
    const post = (url: string, headers: Record<string, string>) =>
      fetch(url, { method: "POST", body: "{}", headers }).then((r) => r.status);
    const { csrfToken, activeRoot } = await (await fetch("/api/session")).json();
    const urls = ["/api/roots/pick", `/api/roots/${activeRoot.rootId}/refresh`, "/api/cache/clear"];
    return {
      none: await Promise.all(urls.map((u) => post(u, {}))),
      wrong: await Promise.all(urls.map((u) => post(u, { "X-CSRF-Token": "x" }))),
      right: await post("/api/cache/clear", { "X-CSRF-Token": csrfToken }),
    };
  });
  expect(answers).toEqual({ none: [403, 403, 403], wrong: [403, 403, 403], right: 204 });
});

test("E12: a page on another site, or another port, cannot show a preview", async ({ context }) => {
  const app = await context.newPage();
  await chooseRoot(app, fixtures().basicRoot);
  await expect(app.locator("[data-state=ready]")).toHaveCount(4);
  const id = await app.locator("[data-state=ready]").first().getAttribute("data-media-id");
  const image = `http://127.0.0.1:${E2E_PORT}/api/media/${id}/thumbnail`;
  // The app itself can: the address is right.
  expect(await app.evaluate(async (u) => (await fetch(u)).status, image)).toBe(200);

  const server = http.createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(`<img src="${image}" onload="document.title='shown'" onerror="document.title='blocked'">
      <iframe src="http://127.0.0.1:${E2E_PORT}/"></iframe>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  try {
    // "localhost" is another site than 127.0.0.1, where the cookie stays behind. Another port of
    // 127.0.0.1 is the same site, so the cookie is sent and the answer has to say no.
    for (const host of ["localhost", "127.0.0.1"]) {
      const foreign = await context.newPage();
      await foreign.goto(`http://${host}:${port}/`);
      await expect(foreign).toHaveTitle("blocked");
      const readable = await foreign.evaluate(
        (u) =>
          fetch(u, { credentials: "include" }).then(
            () => true,
            () => false,
          ),
        image,
      );
      expect(readable).toBe(false);
      const framed = foreign.frames()[1];
      expect((await framed?.locator("body").textContent()) ?? "").not.toContain("Photos");
      await foreign.close();
    }
  } finally {
    server.close();
  }
});

test("the page has a strict policy with a new nonce each time", async ({ request }) => {
  const policies = [await request.get("/"), await request.get("/")].map(
    (r) => r.headers()["content-security-policy"]!,
  );
  const nonces = policies.map((p) => /script-src 'self' 'nonce-([^']{20,})'/.exec(p)?.[1]);
  expect(nonces[0]).toBeTruthy();
  expect(nonces[0]).not.toBe(nonces[1]);
  for (const part of ["default-src 'none'", "frame-ancestors 'none'", "connect-src 'self'"])
    expect(policies[0]).toContain(part);
  expect(policies[0]).not.toContain("unsafe");
  const headers = (await request.get("/")).headers();
  expect(headers).toMatchObject({
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-resource-policy": "same-origin",
  });
  expect(headers["x-powered-by"]).toBeUndefined();
  expect((await request.get("/api/session")).headers()["cache-control"]).toBe("private, no-store");
});

test("a whole visit causes no policy violation and stays on this PC", async ({ page }) => {
  const problems: string[] = [];
  const elsewhere: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || /Content.Security.Policy/i.test(m.text())) problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(String(e)));
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.protocol !== "blob:" && url.host !== `127.0.0.1:${E2E_PORT}`) elsewhere.push(r.url());
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) =>
      console.error(`Content-Security-Policy: ${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  await chooseRoot(page, fixtures().viewerRoot);
  await expect(cards(page)).toHaveCount(4);
  await cards(page).first().click();
  const viewer = page.getByRole("dialog");
  await expect
    .poll(() => viewer.locator("video").evaluate((v: HTMLVideoElement) => v.videoWidth))
    .toBeGreaterThan(0);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("ArrowRight");
    await expect(viewer.locator("img[data-visible]")).toBeVisible();
    await page.keyboard.press("+");
  }
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("banner").getByRole("button", { name: "Refresh" }).click();
  await expect(cards(page)).toHaveCount(4);
  expect(problems).toEqual([]);
  expect(elsewhere).toEqual([]);
});
