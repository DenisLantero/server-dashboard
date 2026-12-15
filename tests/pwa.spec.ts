import { test, expect } from "@playwright/test";
import { createServer, request } from "node:http";
import { once } from "node:events";

test("the public recovery screen is the only cached page and private requests stay network-only", async ({
  page,
  baseURL,
}) => {
  // WebKit's offline emulation can abort before a worker receives the request.
  // Disconnect an isolated loopback origin instead, with no shared server outage.
  const endpoint = new URL(baseURL!);
  let unreachable = false;
  const gateway = createServer((req, res) => {
    if (unreachable || req.method !== "GET") return req.socket.destroy();
    const upstream = request(
      {
        hostname: endpoint.hostname,
        port: endpoint.port,
        path: req.url,
        method: "GET",
      },
      (response) => {
        res.writeHead(response.statusCode!, response.headers);
        response.pipe(res);
      },
    );
    upstream.on("error", () => res.destroy());
    upstream.end();
  });
  gateway.listen(0, "127.0.0.1");
  await once(gateway, "listening");
  try {
    const address = gateway.address();
    if (!address || typeof address === "string")
      throw new Error("Missing test listener");
    const origin = "http://127.0.0.1:" + address.port;
    await page.goto(origin + "/");
    await page
      .getByRole("button", { name: "Installa app", exact: true })
      .waitFor();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller)
        await new Promise((resolve) =>
          navigator.serviceWorker.addEventListener(
            "controllerchange",
            resolve,
            { once: true },
          ),
        );
    });
    const result = await page.evaluate(async () => {
      const worker = await fetch("/sw.js");
      const api = await fetch("/api/fleet");
      const names = await caches.keys();
      const urls = await Promise.all(
        names.map(async (name) =>
          (await (await caches.open(name)).keys()).map(
            (r) => new URL(r.url).pathname,
          ),
        ),
      );
      return {
        content: worker.headers.get("content-type"),
        cache: worker.headers.get("cache-control"),
        api: api.status,
        urls: urls.flat(),
      };
    });
    expect(result.content).toContain("javascript");
    expect(result.cache).toContain("no-store");
    expect(result.api).toBe(401);
    expect(result.urls).toEqual(["/offline.html"]);
    unreachable = true;
    try {
      await page.goto(origin + "/?view=services");
      await expect(
        page.getByRole("heading", { name: "Dashboard non raggiungibile" }),
      ).toBeVisible();
      await expect(page.getByRole("textbox")).toHaveCount(0);
      expect(
        await page.evaluate(async () => {
          try {
            await fetch("/api/fleet");
            return false;
          } catch {
            return true;
          }
        }),
      ).toBe(true);
    } finally {
      unreachable = false;
    }
    await page.getByRole("link", { name: "Riprova" }).click();
    await expect(
      page.getByLabel("Password della dashboard", { exact: true }),
    ).toBeVisible();
  } finally {
    gateway.close();
    gateway.closeAllConnections();
  }
});

test("installed app hides install entry points and the launch link opens browser-specific instructions", async ({
  page,
}) => {
  await page.goto("/?install=1");
  await expect(
    page.getByRole("heading", { name: "Installa Serverspace" }),
  ).toBeVisible();
  await page.addInitScript(() => {
    const match = window.matchMedia.bind(window);
    window.matchMedia = (query) =>
      query === "(display-mode: standalone)"
        ? match("(min-width: 1px)")
        : match(query);
  });
  await page.reload();
  await expect(
    page.getByLabel("Password della dashboard", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Installa app", exact: true }),
  ).toHaveCount(0);
});
