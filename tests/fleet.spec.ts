import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import type { ContainerAction } from "../src/lib/fleet/model";
import { fleet } from "./fleet-fixtures";

// A service worker can bypass page.route in WebKit. Test it separately with
// the real API in pwa.spec.ts so these fixtures stay deterministic.
test.use({ serviceWorkers: "block" });

async function open(page: Page, path = "/") {
  const state = {
    fleet: fleet(),
    status: 200,
    logStatus: 200,
    actionStatus: 200,
    queries: [] as string[],
    logs: [] as string[],
    commands: [] as {
      action: ContainerAction;
      device: string;
      container: string;
      state: string;
    }[],
  };
  await page.route("**/api/**", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const reply = (json: unknown, status = 200) =>
      route.fulfill({ json, status });
    switch (url.pathname) {
      case "/api/session":
        return reply({ ok: true });
      case "/api/fleet":
        state.queries.push(url.searchParams.get("range") ?? "");
        return state.status === 200
          ? reply(state.fleet)
          : reply({ error: "Connessione interrotta." }, state.status);
      case "/api/docker/logs":
        state.logs.push(url.search);
        return state.logStatus === 200
          ? reply({ text: "media ready\n", limit: 200 })
          : reply({ error: "Sessione scaduta." }, state.logStatus);
      case "/api/docker/action": {
        expect(req.headers()["x-dashboard"]).toBe("1");
        const command = req.postDataJSON();
        state.commands.push(command);
        if (state.actionStatus !== 200)
          return reply(
            { error: "Comando non confermato." },
            state.actionStatus,
          );
        const item = state.fleet.devices[0].data!.containers[0];
        item.state =
          command.action === "stop"
            ? "exited"
            : command.action === "pause"
              ? "paused"
              : "running";
        return reply({ ok: true, state: item.state });
      }
      default:
        return reply({ error: "Unexpected API request" }, 404);
    }
  });
  await page.goto(path);
  await page.getByRole("main").getByRole("heading", { level: 1 }).waitFor();
  return state;
}
async function width(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}
async function checkAccessibility(page: Page) {
  // Axe includes the dialog's current opacity when calculating text contrast.
  for (const dialog of await page.getByRole("dialog").all()) {
    await expect(dialog).toHaveCSS("opacity", "1");
  }
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    result.violations.map((v) => [
      v.id,
      v.nodes[0].target,
      v.nodes[0].failureSummary,
    ]),
  ).toEqual([]);
}
const nav = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Sezioni" })
    .getByRole("link", { name, exact: true });
const refresh = (page: Page) =>
  page.getByRole("button", { name: "Aggiorna dati" }).click();
const row = (page: Page, name: string) =>
  page.locator("a.device-row").filter({ hasText: name });
const actionsUrl = "/?view=docker&host=tower&container=" + "a".repeat(64);

test("overview totals use the same service and check scopes as their links", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByText("4 di 4 online")).toBeVisible();
  await expect(page.getByText("2 container attivi")).toBeVisible();
  await expect(row(page, "Tower")).toContainText(["25%"]);
  await expect(row(page, "Tower")).toContainText("1 g 1 h");
  await expect(row(page, "Telefono")).toContainText("Termux");
  await expect(page.getByText("2 su 2 controlli superati")).toBeVisible();
  await page.getByRole("link", { name: "5 servizi principali" }).click();
  await expect(page.locator(".featured-service")).toHaveCount(5);
  await expect(page.getByText("Worker", { exact: true })).toBeVisible();
  await expect(page.getByText("initialize.service")).not.toBeVisible();
  await page.goto("/?view=services&state=running&source=services");
  await expect(page.locator(".service-row:not(.columns)")).toHaveCount(3);
  await expect(page.getByLabel("Origine", { exact: true })).toHaveValue(
    "services",
  );
  await expect(page.getByText("Gateway USB")).not.toBeVisible();
  await page.getByLabel("Stato", { exact: true }).selectOption("executing");
  await expect(page.locator(".service-row:not(.columns)")).toHaveCount(2);
  await nav(page, "Panoramica").click();
  await page.locator(".checks").getByRole("link", { name: "Tutti" }).click();
  await expect(page.locator(".service-row:not(.columns)")).toHaveCount(2);
  await expect(page.getByText("Gateway USB")).toBeVisible();
  await width(page);
});

test("the local phone stays usable with no Docker hosts and both remotes offline", async ({
  page,
}) => {
  const state = await open(page);
  state.fleet.devices = state.fleet.devices.slice(0, 3);
  for (const host of state.fleet.devices) {
    host.docker = "off";
    host.local = host.kind === "android";
    if (!host.local) {
      host.status = "offline";
      host.data = null;
      host.error = "Dispositivo non raggiungibile.";
    }
  }
  await refresh(page);
  await expect(page.getByText("1 di 3 online")).toBeVisible();
  await expect(page.locator(".summary")).not.toContainText("container");
  await expect(row(page, "Tower")).toContainText("Offline");
  await expect(row(page, "Archivio")).toContainText("Offline");
  await expect(row(page, "Telefono")).toContainText("Online");
  await row(page, "Telefono").click();
  await expect(page.getByText("CPU Termux", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("slider", { name: "Esplora storico CPU" }),
  ).toBeVisible();
  await width(page);
});

test("device details and global search expose storage, CPU scope and source-specific services", async ({
  page,
}) => {
  await open(page);
  await row(page, "Tower").click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Tower", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("8 / 32 GiB", { exact: true })).toBeVisible();
  await expect(page.getByText("100 / 500 GiB", { exact: true })).toBeVisible();
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Ricerca globale" });
  await search.fill("archivio");
  await search.press("Enter");
  await expect(page).toHaveURL(/device=archive/);
  await expect(page.getByText("SMART · Normale")).toBeVisible();
  await page.getByRole("button", { name: "Cerca in Serverspace" }).click();
  await search.fill("Telefono");
  await page.getByRole("option", { name: /^Telefono/ }).click();
  await expect(page.getByText("CPU Termux", { exact: true })).toBeVisible();
  await expect(
    page.getByText("CPU limitata ai processi Termux."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cerca in Serverspace" }).click();
  await search.fill("libreria");
  await search.press("Enter");
  await expect(
    page.getByRole("heading", { name: "mediastore.service" }),
  ).toBeVisible();
  await expect(page.getByLabel("Filtra dispositivo")).toHaveValue("tower");
  await width(page);
});

test("resource history supports tap, keyboard, range selection, legend and local CSV", async ({
  page,
}, info) => {
  const state = await open(page);
  const plot = page.getByRole("slider", { name: "Esplora storico CPU" });
  if (info.project.use.hasTouch) {
    await plot.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await plot.tap({ position: { x: 52, y: 78 } });
    await expect(page.locator(".chart-tip")).toBeVisible();
    const pos = Number(await plot.getAttribute("aria-valuenow"));
    expect(pos).toBeGreaterThan(0);
    expect(pos).toBeLessThan(45);
  }
  await plot.focus();
  await plot.press("Home");
  await expect(plot).toHaveAttribute("aria-valuenow", "0");
  await plot.press("ArrowRight");
  await expect(plot).not.toHaveAttribute("aria-valuenow", "0");
  await plot.press("Escape");
  await expect(page.locator(".chart-tip")).not.toBeVisible();
  const chart = page.getByRole("region", { name: "Storico delle risorse" });
  await chart.getByText("7g", { exact: true }).click();
  await expect.poll(() => state.queries.at(-1)).toBe("7g");
  await chart.getByText("Ricezione", { exact: true }).click();
  await expect(
    page.getByRole("slider", { name: "Esplora storico Ricezione" }),
  ).toBeVisible();
  await chart.getByRole("button", { name: "Archivio", exact: true }).click();
  await expect(
    chart.getByRole("button", { name: "Archivio", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Esporta campioni CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("serverspace-7g.csv");
  const csv = await readFile(await file.path(), "utf8");
  expect(csv).toContain("cpu_scope");
  expect(csv).toContain(",phone,25,termux,");
  expect(csv).not.toContain(",archive,");
  await width(page);
});

test("updates pause and recover, disconnected hosts never present metrics as live", async ({
  page,
}) => {
  await page.clock.install();
  const state = await open(page);
  await page
    .getByRole("button", { name: "Pausa aggiornamenti metriche" })
    .click();
  const start = state.queries.length;
  await page.clock.fastForward(25000);
  expect(state.queries).toHaveLength(start);
  const device = state.fleet.devices[0];
  Object.assign(device, {
    status: "offline",
    data: null,
    error: "SSH non disponibile.",
  });
  state.fleet.historyError = true;
  await page.getByRole("button", { name: "Riprendi aggiornamenti" }).click();
  await expect(row(page, "Tower")).toContainText("Ultimo contatto");
  await expect(row(page, "Tower")).not.toContainText("25%");
  await expect(row(page, "Archivio")).toContainText("Online");
  await expect(page.getByText(/Storico non disponibile/)).toBeVisible();
  state.status = 503;
  await refresh(page);
  await expect(
    page.getByText("Dati non aggiornati", { exact: false }),
  ).toBeVisible();
  state.status = 200;
  state.fleet = fleet();
  state.fleet.devices[0].data!.cpu = 44;
  await page.getByRole("button", { name: "Riprova" }).click();
  await expect(row(page, "Tower")).toContainText("44%");
  await expect(page.getByText(/Storico non disponibile/)).not.toBeVisible();
  state.status = 401;
  await refresh(page);
  await expect(
    page.getByLabel("Password della dashboard", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".devices")).not.toBeVisible();
});

test("services can be sorted, filtered and paged, and alerts lead to the right device", async ({
  page,
}) => {
  await open(page, "/?view=services");
  const rows = page.locator(".service-row:not(.columns)");
  await page.getByRole("radio", { name: "Tutti", exact: true }).click();
  await expect(rows).toHaveCount(25);
  await page.getByRole("button", { name: "Successiva" }).click();
  await expect(rows).toHaveCount(10);
  await page.getByRole("button", { name: "Ordina servizi per nome" }).click();
  await expect(rows.first()).toContainText("Drive");
  await page.getByLabel("Filtra dispositivo").selectOption("tower");
  await page.getByLabel("Cerca servizi o porte").fill("job-19");
  await expect(rows).toHaveCount(1);
  await page.getByRole("button", { name: "Cancella ricerca" }).click();
  await expect(rows).toHaveCount(25);
  await nav(page, "Attività").click();
  await expect(page.getByText("Connessione ripristinata")).toBeVisible();
  await page.getByLabel("Categoria").selectOption("service");
  await expect(page.getByText("Connessione ripristinata")).not.toBeVisible();
  await page.getByRole("link", { name: /Worker · In errore/ }).click();
  await expect(page.getByLabel("Stato", { exact: true })).toHaveValue("failed");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(["Worker"]);
  await width(page);
});

test("per-service usage ranks the device, preserves the sort and separates missing readings from zero", async ({
  page,
}) => {
  const state = await open(page);
  const [tower, phone, nas] = state.fleet.devices;
  const readings = tower.data!.services;
  const worker = readings.find((s) => s.name === "mediastore.service")!;
  Object.assign(worker, { cpu: 2.5, memory: 2 ** 30 });
  readings.push(
    {
      name: "nginx.service",
      scope: "system",
      state: "running",
      description: "Web server",
      cpu: 35,
      memory: 16 * 2 ** 20,
    },
    {
      name: "unmeasured.service",
      scope: "system",
      state: "running",
      description: "",
      cpu: null,
      memory: 112,
    },
    {
      name: "idle.service",
      scope: "system",
      state: "running",
      description: "",
      cpu: 0,
      memory: null,
    },
    {
      name: "long-".repeat(26),
      scope: "system",
      state: "running",
      description: "",
      cpu: 0.03,
      memory: 1000 * 2 ** 20,
    },
    ...Array.from({ length: 22 }, (_, i) => ({
      name: "extra-" + i,
      scope: "user" as const,
      state: "running" as const,
      description: "",
      cpu: 1,
      memory: 500 + i,
    })),
  );
  Object.assign(readings[0], { cpu: 99, memory: 4 * 2 ** 30 });
  Object.assign(readings[1], { cpu: 99, memory: 4 * 2 ** 30 });
  phone.data!.services.push({
    name: "phone-app",
    scope: "termux",
    state: "running",
    description: "Processi visibili: 2",
    cpu: 10,
    memory: 250 * 2 ** 20,
  });
  nas.data!.services.push({
    name: "postgres",
    scope: "dsm-process",
    state: "running",
    description: "Processi DSM: 3",
    cpu: 1.9,
    memory: 10 * 2 ** 20,
  });
  await refresh(page);
  await row(page, "Tower").click();
  const table = page.getByRole("table", { name: "CPU e RAM" });
  const rows = table.locator("tbody tr");
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText("mediastore.service");
  await expect(rows.first()).toContainText("1 GiB");
  await expect(rows.first()).toContainText("2,5%");
  await expect(rows.nth(1)).toContainText("<0,1%");
  await expect(page.locator("th[aria-sort=descending]")).toHaveText("RAM");
  await table.getByRole("button", { name: "Ordina per CPU" }).click();
  await expect(rows.first()).toContainText("Nginx");
  await page.getByRole("link", { name: "Vedi tutti (27)" }).click();
  await expect(page.getByLabel("Filtra dispositivo")).toHaveValue("tower");
  await expect(page.getByRole("radio", { name: "Consumi" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(rows).toHaveCount(25);
  await expect(rows.first()).toContainText("Nginx");
  await page.getByRole("button", { name: "Successiva" }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText("unmeasured");
  await expect(rows.last()).toContainText("N/D");
  await table.getByRole("button", { name: "Ordina per CPU" }).click();
  await expect(rows.first()).toContainText("idle.service");
  await expect(rows.first()).toContainText("0%");
  await expect(rows.first()).toContainText("N/D");
  const search = page.getByLabel("Cerca servizi o processi");
  await search.fill("nginx");
  await expect(rows).toHaveCount(1);
  await search.fill("");
  await expect(rows.first()).toContainText("idle.service");
  await page.getByLabel("Filtra dispositivo").selectOption("phone");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("250 MiB");
  await page.getByText("Come leggere i consumi").click();
  await expect(page.getByText(/Solo processi visibili a Termux/)).toBeVisible();
  await page.getByLabel("Filtra dispositivo").selectOption("archive");
  await expect(rows.first()).toContainText("PostgreSQL");
  await expect(page.getByText(/RAM privata/)).toBeVisible();
  await page.getByLabel("Filtra dispositivo").selectOption("");
  await table.getByRole("button", { name: "Ordina per RAM" }).click();
  await expect(rows.first()).toContainText("Tower");
  await expect(rows.nth(2)).toContainText("Telefono");
  await expect(table).not.toContainText("Gateway USB");
  await expect(table).not.toContainText("Worker");
  await checkAccessibility(page);
  for (const w of [740, 375, 320]) {
    await page.setViewportSize({ width: w, height: 740 });
    await width(page);
    expect(
      await table.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    expect(
      await page
        .locator(
          ".service-usage th, .service-usage td, .service-options .segments button",
        )
        .evaluateAll((cells) =>
          cells.every((el) => el.scrollWidth <= el.clientWidth + 1),
        ),
    ).toBe(true);
  }
  await page.getByLabel("Filtra dispositivo").selectOption("tower");
  Object.assign(worker, { cpu: 2.5, memory: 1 });
  await refresh(page);
  await expect(rows.first()).toContainText("long-");
  tower.status = "offline";
  tower.data = null;
  await refresh(page);
  await expect(table).toHaveCount(0);
  await expect(
    page.getByText(/Servizi non disponibili per Tower/),
  ).toBeVisible();
});

test("service readings are visible on favorites and an unavailable DSM process list leaves packages usable", async ({
  page,
}) => {
  const state = await open(page, "/?view=services");
  const [tower, , nas] = state.fleet.devices;
  const worker = tower.data!.services.find(
    (s) => s.name === "mediastore.service",
  )!;
  Object.assign(worker, { memory: 75 * 2 ** 20, cpu: 7.8 });
  await refresh(page);
  const card = page
    .locator(".featured-service")
    .filter({ hasText: "mediastore.service" });
  await expect(card).toContainText("75 MiB");
  await card.getByRole("button").click();
  await page.getByRole("radio", { name: "Preferiti" }).click();
  await expect(card).toContainText("7,8%");
  await page.getByRole("radio", { name: "Tutti", exact: true }).click();
  await expect(
    page.locator(".service-row").filter({ hasText: "mediastore.service" }),
  ).toContainText("75 MiB");
  await page.getByLabel("Filtra dispositivo").selectOption("archive");
  await page.getByRole("radio", { name: "Consumi" }).click();
  nas.data!.processStatus = "loading";
  await refresh(page);
  await expect(page.getByText("Lettura dei processi DSM…")).toBeVisible();
  nas.data!.processStatus = "unavailable";
  await refresh(page);
  await expect(
    page.getByText("Consumi non disponibili per Archivio."),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Principali" }).click();
  await expect(page.locator(".featured-service")).toContainText("Drive");
  await checkAccessibility(page);
});

test("Docker search opens the full host and container identity and confirms only deliberate actions", async ({
  page,
}) => {
  const state = await open(page, "/?view=docker");
  const search = page.getByLabel("Cerca container, porte o progetti");
  await search.fill("8443 media-api");
  const results = page.locator("a.container-row");
  await expect(results).toHaveCount(1);
  await results.first().click();
  await expect(page.getByRole("heading", { name: "media-api" })).toBeVisible();
  await expect(page.getByText("media ready")).toBeVisible();
  expect(state.logs[0]).toBe("?device=tower&container=" + "a".repeat(64));
  await page.getByRole("button", { name: "Arresta", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Tower");
  await page.getByRole("button", { name: "Annulla" }).click();
  expect(state.commands).toHaveLength(0);
  await page
    .getByRole("button", { name: "Pausa aggiornamenti metriche" })
    .click();
  await expect(page.getByRole("button", { name: "Sospendi" })).toBeDisabled();
  await page.getByRole("button", { name: "Riprendi aggiornamenti" }).click();
  await page.getByRole("button", { name: "Sospendi" }).click();
  await page.getByRole("button", { name: "Conferma" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Stato confermato · Sospeso",
  );
  await expect(
    page.getByRole("button", { name: "Riprendi", exact: true }),
  ).toBeVisible();
  expect(state.commands).toEqual([
    {
      device: "tower",
      container: "a".repeat(64),
      state: "running",
      action: "pause",
    },
  ]);
  state.actionStatus = 409;
  await page.getByRole("button", { name: "Riprendi", exact: true }).click();
  await page.getByRole("button", { name: "Conferma" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "Comando non confermato",
  );
  await width(page);
});

test("read-only Docker hosts have logs without mutation controls, expiration clears sensitive data", async ({
  page,
}) => {
  const state = await open(
    page,
    "/?view=docker&host=node&container=" + "c".repeat(64),
  );
  await expect(page.getByText(/Docker in sola lettura/)).toBeVisible();
  await expect(page.getByText("media ready")).toBeVisible();
  await expect(page.getByRole("button", { name: "Arresta" })).toHaveCount(0);
  state.logStatus = 401;
  await page.getByRole("button", { name: "Aggiorna log" }).click();
  await expect(
    page.getByLabel("Password della dashboard", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("media ready")).not.toBeVisible();
  expect(state.commands).toHaveLength(0);
});

test("a stale Docker confirmation cannot send a command", async ({ page }) => {
  await page.clock.install();
  const state = await open(page, actionsUrl);
  await page.getByRole("button", { name: "Riavvia", exact: true }).click();
  state.fleet.devices[0].data!.containers[0].state = "exited";
  await page.clock.fastForward(11000);
  await expect(page.getByRole("alertdialog")).toContainText("Stato cambiato");
  await expect(page.getByRole("button", { name: "Conferma" })).toBeDisabled();
  await page.getByRole("button", { name: "Annulla" }).click();
  expect(state.commands).toHaveLength(0);
});

test("home screen metadata, accessible rows and narrow phone layouts", async ({
  page,
}, info) => {
  test.setTimeout(50000);
  const state = await open(page);
  const manifest = await page.request.get("/manifest.webmanifest");
  expect(manifest.status()).toBe(200);
  expect(await manifest.json()).toMatchObject({
    display: "standalone",
    id: "/",
    scope: "/",
    icons: expect.arrayContaining([
      expect.objectContaining({ sizes: "512x512", purpose: "maskable" }),
    ]),
    start_url: "/",
  });
  for (const path of [
    "/app-192.png",
    "/app-512.png",
    "/apple-icon.png",
    "/app-maskable.png",
  ]) {
    const res = await page.request.get(path);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("image/png");
  }
  await checkAccessibility(page);
  await page.getByRole("button", { name: "Apri sul telefono" }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "indirizzo della rete locale",
  );
  await page.getByRole("button", { name: "Chiudi", exact: true }).click();
  state.fleet.devices[0].name = "Long-device-name-".repeat(4);
  state.fleet.devices[0].data!.containers[0].name = "long-container-".repeat(8);
  await refresh(page);
  await expect(page.locator(".devices")).toContainText("Long-device");
  for (const name of ["Panoramica", "Docker", "Servizi", "Attività"]) {
    if (name !== "Panoramica") await nav(page, name).click();
    await expect(
      page.getByRole("heading", { level: 1, name, exact: true }),
    ).toBeVisible();
    if (name === "Docker") await checkAccessibility(page);
    for (const w of info.project.use.hasTouch
      ? [430, 375, 320]
      : [1440, 1121, 951, 768, 741]) {
      await page.setViewportSize({ width: w, height: 820 });
      await width(page);
    }
  }
});

test("everyday services explain checks, preserve failures and let users find and star background jobs", async ({
  page,
}) => {
  const state = await open(page, "/?view=services");
  const featured = page.locator(".featured-service");
  await expect(featured).toHaveCount(5);
  await expect(featured.first()).toContainText("Worker");
  await expect(page.getByText("Accesso SSH", { exact: true })).toBeVisible();
  await expect(page.getByText("job-19.service")).not.toBeVisible();
  const search = page.getByLabel("Cerca servizi o porte");
  await search.fill("job-19");
  await expect(page.getByText("job-19.service", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: /Aggiungi ai preferiti · job-19/ })
    .click();
  await page.getByRole("radio", { name: "Preferiti" }).click();
  await expect(featured).toHaveCount(1);
  await expect(featured).toContainText(["job-19.service"]);
  await page.reload();
  await page.getByRole("radio", { name: "Preferiti" }).click();
  await expect(featured).toContainText(["job-19.service"]);
  await page
    .getByRole("button", { name: /Rimuovi dai preferiti · job-19/ })
    .click();
  await expect(page.getByText("Nessun preferito")).toBeVisible();
  await page.getByRole("radio", { name: "Principali" }).click();
  state.fleet.devices[0].data!.services.find(
    (s) => s.name === "job-19.service",
  )!.state = "failed";
  await refresh(page);
  await expect(featured.filter({ hasText: "job-19" })).toContainText(
    "In errore",
  );
  await checkAccessibility(page);
  await search.fill("remoto");
  await expect(page.getByText("Accesso SSH", { exact: true })).toBeVisible();
  await width(page);
});

test("Docker separates missing engines, restricted hosts, offline devices, empty engines and inventory-only containers", async ({
  page,
}) => {
  const state = await open(page, "/?view=docker");
  state.fleet.devices = state.fleet.devices.slice(0, 2);
  const [linux, phone] = state.fleet.devices;
  const items = linux.data!.containers;
  for (const d of [linux, phone]) {
    d.docker = "inventory";
    d.data!.containers = [];
    d.data!.dockerCheck = "missing";
  }
  await refresh(page);
  await expect(page.getByText("Nessun motore Docker rilevato")).toBeVisible();
  await expect(page.getByText(/visibile in Termux/)).toBeVisible();
  await expect(page.getByText("Docker non configurato")).not.toBeVisible();
  await checkAccessibility(page);
  linux.data!.dockerCheck = "denied";
  phone.status = "offline";
  phone.data = null;
  await refresh(page);
  await expect(page.getByText("Accesso negato")).toBeVisible();
  await expect(page.getByText("Dispositivo offline")).toBeVisible();
  linux.data!.dockerCheck = "ready";
  await refresh(page);
  await expect(page.getByText("Nessun container rilevato")).toBeVisible();
  linux.data!.containers = items;
  await refresh(page);
  await page.getByRole("link", { name: /media-api/ }).click();
  await expect(page.getByText(/Solo inventario e risorse/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Arresta" })).toHaveCount(0);
  await expect(page.getByText("Log del container")).toHaveCount(0);
  expect(state.logs).toHaveLength(0);
  expect(state.commands).toHaveLength(0);
});

test("the Android client avoids nested installs and supports WebViews without AbortSignal.any", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", {
      value: navigator.userAgent + " ServerspaceAndroid/1",
    });
    Object.defineProperty(AbortSignal, "any", { value: undefined });
  });
  await open(page, "/?install=1");
  await expect(page.locator("a.device-row").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Installa app", exact: true }),
  ).toHaveCount(0);
  await nav(page, "Servizi").click();
  await expect(
    page.getByRole("heading", { name: "Servizi", exact: true }),
  ).toBeVisible();
});

test("Android offers the APK when Chrome only offers shortcuts and the package exists", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    });
  });
  const digest = "f1".repeat(32);
  await page.route("**/serverspace.apk", (route) => {
    expect(route.request().method()).toBe("HEAD");
    return route.fulfill({
      status: 200,
      headers: {
        "X-APK-SHA256": digest,
        "Content-Type": "application/vnd.android.package-archive",
      },
    });
  });
  await page.goto("/?install=1");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const link = dialog.getByRole("link", { name: "Scarica l’app Android" });
  if (info.project.name === "mobile") {
    await expect(link).toHaveAttribute("href", "/serverspace.apk");
    await expect(link).toHaveAttribute("download", "serverspace.apk");
    await expect(dialog).toContainText("scorciatoia");
    await dialog.getByText("Verifica il file APK").click();
    await expect(dialog.locator("code")).toHaveText(digest);
    await width(page);
    await checkAccessibility(page);
    await page.unroute("**/serverspace.apk");
    await page.route("**/serverspace.apk", (route) =>
      route.fulfill({ status: 404 }),
    );
    await page.reload();
    await expect(dialog).toContainText("Da Chrome");
  }
  await expect(link).toHaveCount(0);
});

test("blocked installation offers a verified-file reminder and a local CA only on Android", async ({
  page,
}, info) => {
  const digest = Array(32).fill("DE").join(":");
  await page.addInitScript(() => {
    Object.defineProperty(window, "isSecureContext", { value: false });
    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    });
  });
  await page.route("**/serverspace-ca.crt", (route) => {
    expect(route.request().method()).toBe("HEAD");
    return route.fulfill({
      status: 200,
      headers: { "X-Certificate-SHA256": digest },
    });
  });
  await page.goto("/?install=1");
  const warning = page.getByRole("dialog").getByRole("status");
  await expect(warning).toContainText("Verifica la connessione HTTPS");
  const link = warning.getByRole("link", { name: "Scarica certificato CA" });
  if (info.project.name === "mobile") {
    await expect(link).toHaveAttribute("href", "/serverspace-ca.crt");
    await expect(warning).toContainText(digest);
    await expect(warning).toContainText("separatamente");
    await page.unroute("**/serverspace-ca.crt");
    await page.route("**/serverspace-ca.crt", (route) =>
      route.fulfill({ status: 404 }),
    );
    await page.reload();
    await expect(warning).toBeVisible();
    await expect(link).toHaveCount(0);
  } else {
    await expect(link).toHaveCount(0);
  }
  await width(page);
  await checkAccessibility(page);
});

test("app installation handles browser help, dismissal, re-prompt and completed installation", async ({
  page,
}, info) => {
  await open(page);
  const install = page.getByRole("button", {
    name: "Installa app",
    exact: true,
  });
  await expect(install).toBeVisible();
  await page.evaluate(() => {
    // Simulate a dismissed offer before testing the browser-specific fallback.
    const action = Object.assign(
      new Event("beforeinstallprompt", { cancelable: true }),
      {
        prompt: async () => {
          document.body.dataset.prompt = "dismissed";
        },
        userChoice: Promise.resolve({ outcome: "dismissed" }),
      },
    );
    window.dispatchEvent(action);
  });
  await install.click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-prompt",
    "dismissed",
  );
  await install.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    info.project.name === "ios"
      ? "Condividi"
      : info.project.name === "mobile"
        ? "Aggiungi a schermata Home"
        : "Chrome o Edge",
  );
  await checkAccessibility(page);
  await page.evaluate(() => {
    const action = Object.assign(
      new Event("beforeinstallprompt", { cancelable: true }),
      {
        prompt: async () => {
          document.body.dataset.prompt = "accepted";
          window.dispatchEvent(new Event("appinstalled"));
        },
        userChoice: Promise.resolve({ outcome: "accepted" }),
      },
    );
    window.dispatchEvent(action);
  });
  await dialog.getByRole("button", { name: "Installa app web" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-prompt", "accepted");
  await expect(install).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
});
