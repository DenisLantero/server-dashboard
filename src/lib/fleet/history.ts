import { DatabaseSync } from "node:sqlite";
import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
import { observations } from "./health";
import {
  percent,
  ranges,
  type Device,
  type FleetEvent,
  type Range,
  type Sample,
} from "./model";

const week = ranges["7g"] * 1000;

type Baseline = {
  status: Device["status"];
  error: string | null;
  seen: number | null;
  issues: string[];
  containers: Record<string, string>;
};

// Persist only what is needed to recognize transitions across restarts.
// This deliberately excludes service listings, logs and other live payloads.
function changes(previous: Baseline | undefined, next: Device) {
  const events: FleetEvent[] = [];
  const baseline: Baseline = {
    status: next.status,
    error: next.error,
    seen: next.seen,
    issues: previous?.issues ?? [],
    containers: previous?.containers ?? {},
  };
  function append(text: string, warning: boolean, kind: FleetEvent["kind"]) {
    events.push({ device: next.id, at: next.updated!, kind, text, warning });
  }
  if (previous?.status !== next.status || previous.error !== next.error) {
    append(
      next.status === "online"
        ? previous
          ? "Connessione ripristinata"
          : "Primo campione ricevuto"
        : (next.error ?? "Dispositivo non raggiungibile"),
      next.status !== "online",
      "connection",
    );
  }
  if (!next.data) return { baseline, events };
  // A boot during loss of connectivity is observable when uptime is shorter
  // than the time since the last good sample. Leave tolerance for clock skew.
  if (
    previous?.seen &&
    next.data.uptime !== null &&
    next.updated! - previous.seen > next.data.uptime * 1000 + 5000
  )
    append("Riavvio del dispositivo rilevato", false, "connection");

  const oldKeys = new Set(baseline.issues);
  const observed = observations(next.data);
  for (const item of observed) {
    if (oldKeys.has(item.key) !== item.warning)
      append(item.text, item.warning, item.kind);
  }
  baseline.issues = observed
    .filter((item) => item.warning)
    .map((item) => item.key);
  if (!next.data.dockerError) {
    for (const c of next.data.containers) {
      const old = baseline.containers[c.id];
      if (old && old !== c.state)
        append(
          c.name + " · " + old + " → " + c.state,
          c.state === "dead",
          "docker",
        );
    }
    baseline.containers = Object.fromEntries(
      next.data.containers.map((item) => [item.id, item.state]),
    );
  }
  return { baseline, events: events.slice(0, 100) };
}

export class History {
  private db: DatabaseSync;
  private purgeAt = 0;

  constructor(directory: string) {
    const path = join(directory, "monitor.sqlite");
    closeSync(openSync(path, "a", 0o600));
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 1500;
      CREATE TABLE IF NOT EXISTS samples (
        device TEXT NOT NULL, at INTEGER NOT NULL, connected INTEGER NOT NULL,
        cpu REAL, ram REAL, disk REAL, rx REAL, tx REAL, cpu_scope TEXT,
        PRIMARY KEY(device,at)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS sample_expiry ON samples(at);
      CREATE TABLE IF NOT EXISTS events (
        at INTEGER NOT NULL, device TEXT NOT NULL, kind TEXT NOT NULL,
        text TEXT NOT NULL, warning INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS event_expiry ON events(at);
      CREATE TABLE IF NOT EXISTS baselines (
        device TEXT PRIMARY KEY, at INTEGER NOT NULL, state TEXT NOT NULL
      ) WITHOUT ROWID;
    `);
    if (
      !this.db
        .prepare("PRAGMA table_info(samples)")
        .all()
        .some((column) => column.name === "cpu_scope")
    )
      this.db.exec("ALTER TABLE samples ADD COLUMN cpu_scope TEXT");
  }
  close() {
    this.db.close();
  }
  lastSeen(id: string) {
    const row = this.db
      .prepare(
        "SELECT MAX(at) AS last FROM samples WHERE device=? AND connected=1",
      )
      .get(id);
    return row?.last === null ? null : Number(row?.last);
  }
  add(event: FleetEvent) {
    this.db
      .prepare("INSERT INTO events VALUES(?,?,?,?,?)")
      .run(
        event.at,
        event.device,
        event.kind,
        event.text.slice(0, 500),
        Number(event.warning),
      );
  }
  record(device: Device) {
    const data = device.data;
    const at = device.updated!;
    this.db.exec("BEGIN");
    try {
      const saved = this.db
        .prepare("SELECT state FROM baselines WHERE device=? AND at>=?")
        .get(device.id, at - week);
      const { baseline, events } = changes(
        saved ? JSON.parse(String(saved.state)) : undefined,
        device,
      );
      this.db
        .prepare("INSERT OR REPLACE INTO baselines VALUES(?,?,?)")
        .run(device.id, at, JSON.stringify(baseline));
      this.db
        .prepare("INSERT OR REPLACE INTO samples VALUES(?,?,?,?,?,?,?,?,?)")
        .run(
          device.id,
          at,
          Number(!!data),
          data?.cpu ?? null,
          percent(data?.memory),
          percent(data?.volumes[0]),
          data?.network?.rx ?? null,
          data?.network?.tx ?? null,
          data?.cpuScope ?? null,
        );
      for (const event of events) this.add(event);
      if (at >= this.purgeAt) {
        this.db.prepare("DELETE FROM samples WHERE at<?").run(at - week);
        this.db.prepare("DELETE FROM events WHERE at<?").run(at - week);
        this.db.prepare("DELETE FROM baselines WHERE at<?").run(at - week);
        this.purgeAt = at + 3600000;
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  listEvents(devices: string[], now: number): FleetEvent[] {
    if (!devices.length) return [];
    return this.db
      .prepare(
        `
      SELECT * FROM events WHERE at >= ? AND device IN (${devices.map(() => "?").join(",")})
      ORDER BY at DESC,rowid DESC LIMIT 200`,
      )
      .all(now - week, ...devices)
      .map((row) => ({
        at: Number(row.at),
        device: String(row.device),
        kind: row.kind as FleetEvent["kind"],
        text: String(row.text),
        warning: !!row.warning,
      }));
  }
  samples(id: string, range: Range, now: number) {
    const span = ranges[range] * 1000;
    // Keep at most 241 intervals per trace. An outage always breaks the line.
    const bucket = Math.max(1000, Math.ceil(span / 240));
    return this.db
      .prepare(
        `
      SELECT MAX(at) as at,
        CASE WHEN COUNT(DISTINCT cpu_scope)=1 THEN MIN(cpu_scope) END AS cpuScope,
        CASE WHEN MIN(connected)=1 AND COUNT(DISTINCT cpu_scope)<2 THEN ROUND(AVG(cpu),1) END AS cpu,
        CASE WHEN MIN(connected)=1 THEN ROUND(AVG(ram),1) END AS ram,
        CASE WHEN MIN(connected)=1 THEN ROUND(AVG(disk),1) END AS disk,
        CASE WHEN MIN(connected)=1 THEN ROUND(AVG(rx)) END AS rx,
        CASE WHEN MIN(connected)=1 THEN ROUND(AVG(tx)) END AS tx
      FROM samples WHERE device=? AND at BETWEEN ? AND ?
      GROUP BY CAST(samples.at / ? AS INTEGER) ORDER BY samples.at
    `,
      )
      .all(id, now - span, now, bucket) as Sample[];
  }
}
