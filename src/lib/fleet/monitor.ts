import { setTimeout as delay } from "node:timers/promises";
import { ApiError, dataDir } from "../control";
import { hosts, type Host } from "./config";
import { History } from "./history";
import {
  ranges,
  type Device,
  type Fleet,
  type FleetEvent,
  type Range,
  type Service,
} from "./model";
import { collectMachine } from "./process";
import { collectNas, nasProcesses } from "./synology";

type Slot = {
  config: string;
  device: Device;
  running?: Promise<void>;
  writeFailed?: boolean;
  lastProcesses?: { at: number; rows: Service[] };
};

export class Monitor {
  private cache = new Map<string, Slot>();
  private history?: History;
  private historyError = false;
  private interval?: NodeJS.Timeout;
  private lastPurge = 0;

  constructor(readonly directory: string) {}
  private store<T>(operation: (db: History) => T, fallback: T): T {
    try {
      this.history ??= new History(this.directory);
      return operation(this.history);
    } catch {
      this.historyError = true;
      return fallback;
    }
  }
  audit(event: FleetEvent) {
    this.store((db) => db.add(event), undefined);
  }
  private slot(host: Host) {
    const config = JSON.stringify(host);
    const cached = this.cache.get(host.id);
    if (cached?.config === config) return cached;
    const slot: Slot = {
      config,
      device: {
        id: host.id,
        name: host.name,
        kind: host.kind,
        address:
          host.address ?? ((host.kind !== "synology" && host.ssh) || "Locale"),
        docker: host.docker,
        local: host.kind !== "synology" && !host.ssh,
        games: host.kind !== "synology" && !!host.gamesPort,
        status: "pending",
        error: null,
        updated: null,
        seen: this.store((db) => db.lastSeen(host.id), null),
        data: null,
        history: [],
      },
    };
    this.cache.set(host.id, slot);
    return slot;
  }
  private async sample(host: Host, slot: Slot) {
    const before = slot.device;
    const next = { ...before };
    try {
      const reading =
        host.kind === "synology"
          ? await collectNas(host)
          : { data: await collectMachine(host), error: null };
      next.data = reading.data;
      next.error = reading.error;
      next.status = reading.error ? "partial" : "online";
      next.seen = Date.now();
    } catch (e) {
      next.status = "offline";
      next.data = null;
      next.error =
        e instanceof ApiError ? e.message : "Il dispositivo non risponde.";
    }
    if (this.cache.get(host.id) !== slot) return;
    next.updated = Date.now();
    slot.device = next;
    if (next.status !== "online") slot.lastProcesses = undefined;
    slot.writeFailed = !this.store((db) => {
      db.record(next);
      return true;
    }, false);
  }

  refresh(host: Host, force = false) {
    const slot = this.slot(host);
    if (slot.running) return slot.running;
    const cooldown = host.kind === "synology" ? 25000 : 8000;
    if (
      !force &&
      slot.device.updated &&
      Date.now() - slot.device.updated < cooldown
    )
      return Promise.resolve();
    slot.running = this.sample(host, slot).finally(() => {
      slot.running = undefined;
    });
    return slot.running;
  }

  async afterCommand(host: Host) {
    // A previous sample may have started before Docker accepted the change.
    await this.cache.get(host.id)?.running;
    await this.refresh(host, true);
    return this.slot(host).device;
  }

  private async cycle() {
    const list = await hosts();
    const ids = new Set(list.map((h) => h.id));
    if (Date.now() > this.lastPurge + 60000) {
      this.lastPurge = Date.now();
      for (const id of this.cache.keys())
        if (!ids.has(id)) this.cache.delete(id);
    }
    await Promise.all(list.map((h) => this.refresh(h)));
  }
  start() {
    if (this.interval) return;
    const run = () =>
      void this.cycle().catch(() => {
        // Show configuration errors on the authenticated endpoint. Keep retrying
        // so fixing a typo does not require restarting the service.
      });
    run();
    this.interval = setInterval(run, 30000);
    this.interval.unref();
  }
  close() {
    clearInterval(this.interval);
    this.interval = undefined;
    this.history?.close();
    this.history = undefined;
    this.cache.clear();
  }

  async read(
    rangeText: string | null,
    processesFor: string | null = null,
  ): Promise<Fleet> {
    const range = rangeText ?? "1h";
    if (!Object.hasOwn(ranges, range))
      throw new ApiError("Intervallo non valido.");
    const list = await hosts();
    const processes = new Map<string, Service[] | null>();
    const requested = (h: Host) =>
      h.kind === "synology" && (processesFor === "*" || processesFor === h.id);
    const samples = Promise.all(
      list.map(async (host) => {
        await this.refresh(host);
        const slot = this.cache.get(host.id);
        if (
          host.kind === "synology" &&
          requested(host) &&
          slot?.device.status === "online"
        ) {
          const sample = slot.device;
          const rows = await nasProcesses(host);
          if (slot.device !== sample) return;
          processes.set(host.id, rows);
          slot.lastProcesses = rows ? { at: Date.now(), rows } : undefined;
        }
      }),
    );
    // A host timing out must not delay the rest of the overview.
    await Promise.race([samples, delay(800)]);
    const at = Date.now();
    const devices = list.map((host) => {
      const { device: current, lastProcesses } = this.slot(host);
      const history = this.store(
        (db) => db.samples(host.id, range as Range, at),
        [],
      );
      if (requested(host) && current.data && current.status === "online") {
        const rows = processes.get(host.id);
        // A slow refresh should not empty or reorder the table between samples.
        const previous =
          rows === undefined && lastProcesses && at - lastProcesses.at < 45000
            ? lastProcesses.rows
            : [];
        const processStatus =
          rows === undefined
            ? "loading"
            : rows === null
              ? "unavailable"
              : "ready";
        return {
          ...current,
          history,
          data: {
            ...current.data,
            processStatus,
            services: [...current.data.services, ...(rows ?? previous)],
          },
        } satisfies Device;
      }
      return { ...current, history };
    });
    const events = this.store(
      (db) =>
        db.listEvents(
          list.map((h) => h.id),
          at,
        ),
      [],
    );
    const historyError =
      this.historyError ||
      list.some((host) => this.cache.get(host.id)?.writeFailed === true);
    this.historyError = false;
    return { devices, events, at, historyError };
  }
}
const scope = globalThis as typeof globalThis & {
  serverspaceMonitor?: Monitor;
};
export function monitor() {
  const directory = dataDir();
  if (scope.serverspaceMonitor?.directory !== directory) {
    scope.serverspaceMonitor?.close();
    scope.serverspaceMonitor = new Monitor(directory);
  }
  return scope.serverspaceMonitor;
}
