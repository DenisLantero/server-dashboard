import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { device, container } from "./fleet-fixtures";
import { History } from "../src/lib/fleet/history";
import { deviceIssues } from "../src/lib/fleet/health";
import { ranges } from "../src/lib/fleet/model";

const epoch = Date.UTC(2026, 8, 24, 12);
async function folder(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "serverspace-history-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("alerts cover thresholds, drives, Docker, missing data and service failures", () => {
  const d = device(
    epoch,
    {},
    {
      cpu: 90,
      memory: { used: 900, total: 1000 },
      volumes: [{ path: "/data", used: 91, total: 100, status: "degraded" }],
      drives: [
        {
          name: "HDD",
          model: "",
          temp: null,
          size: null,
          smart: "ABNORMAL",
          status: "normal",
        },
      ],
      dockerError: true,
      containers: [container({ health: "unhealthy" })],
      services: [
        { name: "ssh", scope: "tcp", description: "TCP · 22", state: "failed" },
      ],
    },
  );
  const issues = deviceIssues(d);
  assert.equal(issues.filter((i) => i.kind === "resource").length, 5);
  assert.equal(issues.filter((i) => i.kind === "docker").length, 2);
  assert.equal(issues.filter((i) => i.kind === "service").length, 1);
  assert.equal(
    deviceIssues(device(epoch, {}, { cpu: null, memory: null, volumes: [] }))
      .length,
    0,
  );
  assert.equal(
    deviceIssues(
      device(epoch, { error: "Accesso negato", status: "partial" }),
    )[0].kind,
    "connection",
  );
});

test("reopening history does not duplicate alerts, outages leave gaps, and recovery is recorded once", async (t) => {
  const dir = await folder(t);
  let db = new History(dir);
  t.after(() => db.close());
  assert.equal((await stat(join(dir, "monitor.sqlite"))).mode & 0o777, 0o600);
  assert.equal(db.lastSeen("tower"), null);
  const congested = {
    cpu: 94,
    cpuScope: "termux" as const,
    containers: [container()],
  };
  db.record(device(epoch, {}, congested));
  assert.equal(db.listEvents(["tower"], epoch).length, 2);
  db.close();
  db = new History(dir);
  db.record(device(epoch + 30000, {}, congested));
  assert.equal(db.listEvents(["tower"], epoch + 30000).length, 2);
  const offline = {
    data: null,
    seen: epoch + 30000,
    status: "offline" as const,
    error: "Non raggiungibile",
  };
  db.record(device(epoch + 60000, offline));
  db.record(device(epoch + 90000, offline));
  assert.equal(db.lastSeen("tower"), epoch + 30000);
  const back = epoch + 120000;
  db.record(
    device(
      back,
      {},
      {
        uptime: 20,
        cpu: 15,
        cpuScope: "termux",
        containers: [container({ state: "exited" })],
      },
    ),
  );
  const events = db.listEvents(["tower"], back);
  assert.equal(events.filter((e) => e.text === "Non raggiungibile").length, 1);
  assert.ok(events.some((e) => e.text === "Connessione ripristinata"));
  assert.ok(events.some((e) => e.text.includes("Riavvio del dispositivo")));
  assert.ok(events.some((e) => e.text.includes("running → exited")));
  assert.ok(
    events.some((e) => e.text.includes("Termux sotto il 90%") && !e.warning),
  );
  assert.deepEqual(db.listEvents(["different"], back), []);
  assert.deepEqual(db.listEvents([], back), []);
  const samples = db.samples("tower", "15m", back);
  assert.deepEqual(
    samples.map((s) => s.cpu),
    [94, 94, null, null, 15],
  );
  assert.equal(samples[0].cpuScope, "termux");
  assert.equal(samples[0].ram, 25);
  assert.equal(samples[0].disk, 20);
  assert.equal(samples[0].rx, 2048);
  assert.equal(samples[2].ram, null);
  assert.equal(samples[2].disk, null);
});

test("the seven-day chart is bounded, separates CPU scopes and outages, and expires old readings", async (t) => {
  const db = new History(await folder(t));
  t.after(() => db.close());
  const week = ranges["7g"] * 1000;
  const now = epoch + week;
  for (let i = 0; i < 1000; i++) {
    const at = epoch + (i * week) / 1000;
    db.record(
      device(at, { id: "phone" }, { cpu: 10 + (i % 6), cpuScope: "termux" }),
    );
  }
  const compact = db.samples("phone", "7g", now);
  assert.ok(compact.length >= 239 && compact.length <= 241);
  assert.ok(
    compact.every(
      (s, i) =>
        s.cpu !== null &&
        s.cpu >= 10 &&
        s.cpu <= 15 &&
        (!i || s.at > compact[i - 1].at),
    ),
  );
  assert.equal(db.samples("phone", "15m", now).length, 1);
  db.record(device(now));
  db.record(device(now + 100, {}, { cpuScope: "termux" }));
  assert.equal(db.samples("tower", "1h", now + 100)[0].cpu, null);
  db.record(device(now + 200, { data: null, status: "offline" }));
  assert.equal(db.samples("tower", "1h", now + 200)[0].ram, null);
  for (let i = 0; i < 220; i++)
    db.add({
      device: "tower",
      at: now + i,
      warning: false,
      kind: "docker",
      text: "Action " + i,
    });
  const events = db.listEvents(["tower"], now + 220);
  assert.equal(events.length, 200);
  assert.equal(events[0].text, "Action 219");
  db.record(device(now + week + 1));
  assert.equal(db.lastSeen("phone"), null);
  assert.equal(db.listEvents(["phone"], now + week + 1).length, 0);
});

test("a database created without CPU scope keeps existing samples", async (t) => {
  const dir = await folder(t);
  const old = new DatabaseSync(join(dir, "monitor.sqlite"));
  old.exec(
    "CREATE TABLE samples (device TEXT, at INTEGER, connected INTEGER, cpu REAL, ram REAL, disk REAL, rx REAL, tx REAL, PRIMARY KEY(device,at))",
  );
  old
    .prepare("INSERT INTO samples VALUES(?,?,?,?,?,?,?,?)")
    .run("tower", epoch, 1, 29, 25, 30, null, null);
  old.close();
  const db = new History(dir);
  t.after(() => db.close());
  db.record(device(epoch + 30000));
  const samples = db.samples("tower", "15m", epoch + 30000);
  assert.deepEqual(
    samples.map((s) => s.cpu),
    [29, 25],
  );
  assert.deepEqual(
    samples.map((s) => s.cpuScope),
    [null, "system"],
  );
});
