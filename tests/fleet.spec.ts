import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import type { ContainerAction } from "../src/lib/fleet/model";
import { fleet } from "./fleet-fixtures";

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
  await page.getByRole("link", { name: "3 servizi attivi" }).click();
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
    start_url: "/",
  });
  for (const path of ["/app-192.png", "/app-512.png", "/apple-icon.png"]) {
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
