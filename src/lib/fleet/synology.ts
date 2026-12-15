import { X509Certificate, createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { request } from "node:https";
import { connect } from "node:net";
import { join } from "node:path";
import { z } from "zod";
import { ApiError, dataDir } from "../control";
import { dsmCredentials, startupSecrets } from "../startup-secrets.mjs";
import type { Nas } from "./config";
import { emptyMeasurements, type Measurements, type Service } from "./model";

type Fields = Record<string, unknown>;
const fields = (x: unknown): Fields =>
  x && typeof x === "object" && !Array.isArray(x) ? (x as Fields) : {};
const rows = (x: unknown) =>
  Array.isArray(x) ? x.slice(0, 512).map(fields) : [];
const str = (x: unknown) => (typeof x === "string" ? x.slice(0, 160) : "");
function num(x: unknown) {
  if (typeof x !== "number" && (typeof x !== "string" || !x.trim()))
    return null;
  const n = Number(x);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function capacity(total: unknown, available: unknown, usage?: unknown) {
  const size = num(total),
    free = num(available),
    pct = num(usage);
  if (!size) return null;
  if (pct !== null && pct <= 100)
    return { total: size * 1024, used: Math.round((size * 1024 * pct) / 100) };
  if (free !== null && free <= size)
    return { total: size * 1024, used: (size - free) * 1024 };
  return null;
}

export function parseDsm(
  util: Fields,
  info: Fields,
  hardware: Fields,
  storage: Fields,
  packages: Fields,
): Measurements {
  const output = emptyMeasurements();
  const cpu = fields(util.cpu),
    mem = fields(util.memory);
  const user = num(cpu.user_load),
    system = num(cpu.system_load);
  if (user !== null && system !== null)
    output.cpu = Math.min(100, user + system + (num(cpu.other_load) ?? 0));
  const loads = [
    num(cpu["1min_load"]),
    num(cpu["5min_load"]),
    num(cpu["15min_load"]),
  ];
  if (loads.every((n) => n !== null)) output.load = loads.map((n) => n / 100);
  output.memory = capacity(
    mem.total_real ?? mem.memory_size,
    mem.avail_real,
    mem.real_usage,
  );
  output.swap = capacity(mem.total_swap, mem.avail_swap);
  output.os = str(info.version_string) || "Synology DSM";
  output.cpuModel = [str(hardware.cpu_family), str(hardware.cpu_series)]
    .filter(Boolean)
    .join(" ");
  output.cpuCount = num(hardware.cpu_cores);
  output.freqMHz = num(hardware.cpu_clock_speed);
  output.uptime = num(info.uptime);
  output.temp = num(info.temperature ?? hardware.sys_temp);
  const network = rows(util.network).find((n) => n.device === "total");
  const rx = num(network?.rx),
    tx = num(network?.tx);
  if (rx !== null && tx !== null) output.network = { rx, tx };
  for (const volume of rows(storage.volumes)) {
    const size = fields(volume.size),
      total = num(size.total),
      used = num(size.used);
    if (total && used !== null && used <= total)
      output.volumes.push({
        total,
        used,
        path: str(volume.id) || str(volume.name) || "Volume",
        status: str(volume.status) || null,
      });
  }
  for (const disk of rows(storage.disks)) {
    const name = str(disk.name) || str(disk.id);
    const status = str(disk.status);
    if (!name) continue;
    output.drives.push({
      name,
      model: str(disk.model),
      temp: num(disk.temp),
      size: num(disk.size_total),
      status,
      smart: str(disk.smart_status),
    });
  }
  for (const pkg of rows(packages.packages)) {
    const name = str(pkg.name) || str(pkg.id);
    if (!name) continue;
    const status =
      str(fields(pkg.additional).status) || str(pkg.status) || str(pkg.state);
    output.services.push({
      name,
      description: ["Pacchetto DSM", str(pkg.version)]
        .filter(Boolean)
        .join(" · "),
      scope: "dsm",
      state:
        status === "running" || pkg.running === true
          ? "running"
          : status === "stopped" || pkg.running === false
            ? "inactive"
            : status === "error"
              ? "failed"
              : "unknown",
    });
  }
  if (!output.volumes.length)
    output.notes.push(
      "Volumi non disponibili. Verifica i permessi di archiviazione DSM.",
    );
  if (!Array.isArray(packages.packages))
    output.notes.push("Elenco pacchetti non disponibile per questo account.");
  return output;
}

async function checkPort(
  host: Nas,
  port: number,
  name: string,
): Promise<Service> {
  const open = await new Promise<boolean>((resolve) => {
    const socket = connect({ host: host.address, port });
    const finish = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1800, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
  return {
    name,
    description: "TCP · " + port,
    scope: "tcp",
    state: open ? "running" : "failed",
  };
}

const reply = z.object({
  success: z.boolean(),
  data: z.unknown().optional(),
  error: z.object({ code: z.number() }).optional(),
});
type DsmSession = {
  key: string;
  sid?: string;
  denied?: boolean;
  slow?: { at: number; hardware: Fields; storage: Fields; packages: Fields };
  readProcesses?: () => Promise<Service[] | null>;
  processes?: { at: number; result: Promise<Service[] | null> };
};
const sessions = new Map<string, DsmSession>();

// DSM's Processes page uses tenths of a percent for CPU and KiB for
// memory. Like Resource Monitor, subtract shared pages for private RAM.
export function parseDsmProcesses(data: Fields): Service[] | null {
  if (!Array.isArray(data.process)) return null;
  const grouped = new Map<
    string,
    { cpu: number | null; memory: number | null; count: number }
  >();
  for (const entry of rows(data.process)) {
    const name = entry.command;
    // Accept short executable names only. Never return command lines or PIDs.
    if (
      typeof name !== "string" ||
      !/^[a-zA-Z0-9_][a-zA-Z0-9_+.:@-]{0,62}$/.test(name)
    )
      continue;
    const cpu = num(entry.cpu);
    const resident = num(entry.mem);
    const shared = num(entry.mem_shared);
    const memory =
      resident !== null && shared !== null && resident >= shared
        ? (resident - shared) * 1024
        : null;
    if (entry.status === "Z" || entry.status === "X" || (!resident && !cpu))
      continue;
    const group = grouped.get(name) ?? { cpu: 0, memory: 0, count: 0 };
    group.cpu = cpu === null || group.cpu === null ? null : group.cpu + cpu;
    group.memory =
      memory === null || group.memory === null ? null : group.memory + memory;
    group.count++;
    grouped.set(name, group);
  }
  return Array.from(grouped, ([name, group]) => ({
    name,
    description: "Processi DSM: " + group.count,
    scope: "dsm-process",
    state: "running",
    cpu: group.cpu !== null && group.cpu <= 1000 ? group.cpu / 10 : null,
    memory: Number.isSafeInteger(group.memory) ? group.memory : null,
  }));
}

// Keep the expensive process query out of unattended history collection.
// Reuse the active pinned session and share the same request across viewers.
export function nasProcesses(host: Nas): Promise<Service[] | null> {
  const session = sessions.get(host.id);
  if (!session?.readProcesses) return Promise.resolve(null);
  if (!session.processes || Date.now() - session.processes.at > 30000) {
    session.processes = {
      at: Date.now(),
      result: session.readProcesses().catch(() => null),
    };
  }
  return session.processes.result;
}

// Trust only the installed NAS leaf certificate, including on self-signed LANs.
// Node validates the chain and dates before the leaf check or any HTTP writes.
function transport(host: Nas, ca: Buffer) {
  const fingerprint = new X509Certificate(ca).fingerprint256;
  return (params: Record<string, string>) =>
    new Promise<z.infer<typeof reply>>((resolve, reject) => {
      const body = new URLSearchParams(params).toString();
      const req = request(
        {
          host: host.address,
          port: host.port,
          method: "POST",
          path: "/webapi/entry.cgi",
          agent: false,
          ca,
          allowPartialTrustChain: true,
          minVersion: "TLSv1.2",
          checkServerIdentity: (_name, cert) =>
            cert.fingerprint256 === fingerprint
              ? undefined
              : new Error("DSM TLS"),
          signal: AbortSignal.timeout(8500),
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "content-length": Buffer.byteLength(body),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("error", reject);
          res.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > 2 * 1024 * 1024)
              return res.destroy(new Error("DSM size"));
            chunks.push(chunk);
          });
          res.on("end", () => {
            try {
              if (res.statusCode !== 200) throw new Error("DSM HTTP");
              resolve(
                reply.parse(JSON.parse(Buffer.concat(chunks).toString("utf8"))),
              );
            } catch (e) {
              reject(e);
            }
          });
        },
      );
      req.on("error", reject);
      req.end(body);
    });
}

async function credentials(host: Nas) {
  const injected = startupSecrets();
  if (injected) {
    const entry = injected.dsm.get(host.id);
    if (!entry)
      throw new ApiError("Accesso DSM da configurare per leggere le risorse.");
    return entry;
  }
  const path = join(dataDir(), host.id + ".dsm.json");
  const meta = await stat(path).catch(() => null);
  if (!meta)
    throw new ApiError("Accesso DSM da configurare per leggere le risorse.");
  if (meta.mode & 0o077)
    throw new ApiError("Limita i permessi del file di accesso DSM a 600.");
  return dsmCredentials.parse(JSON.parse(await readFile(path, "utf8")));
}

async function metrics(host: Nas): Promise<Measurements> {
  const secret = await credentials(host);
  const ca = await readFile(join(dataDir(), host.id + ".pem")).catch(
    () => null,
  );
  if (!ca) throw new ApiError("Certificato DSM mancante.");
  const key = createHash("sha256")
    .update(ca)
    .update(JSON.stringify([host.address, host.port, secret]))
    .digest("hex");
  let session = sessions.get(host.id);
  if (!session || session.key !== key) {
    session = { key };
    sessions.set(host.id, session);
  }
  const send = transport(host, ca);
  if (!session.sid && !session.denied) {
    const login = await send({
      api: "SYNO.API.Auth",
      version: "6",
      method: "login",
      format: "sid",
      session: "Serverspace",
      account: secret.account,
      passwd: secret.password,
    });
    session.sid = str(fields(login.data).sid);
    if (!login.success || !session.sid) session.denied = true;
  }
  if (session.denied || !session.sid)
    throw new ApiError(
      "Accesso DSM rifiutato. Verifica account e autenticazione. Tentativi sospesi.",
    );
  const sid = session.sid;
  async function get(
    api: string,
    method: string,
    version = "1",
    extra: Record<string, string> = {},
  ) {
    const value = await send({ api, version, method, _sid: sid, ...extra });
    if (!value.success && [106, 107, 119].includes(value.error?.code ?? 0)) {
      if (sessions.get(host.id)?.sid === sid) sessions.delete(host.id);
      throw new ApiError(
        "Sessione DSM scaduta. Riconnessione al prossimo campione.",
      );
    }
    return value.success ? fields(value.data) : {};
  }
  // The small ARM NAS takes seconds to enumerate packages and disks. Refresh
  // those separately from utilization, which can change on every sample.
  const slow = session.slow;
  const [usage, info, parts] = await Promise.all([
    get("SYNO.Core.System.Utilization", "get"),
    get("SYNO.DSM.Info", "getinfo", "2"),
    slow && Date.now() - slow.at < 180000
      ? slow
      : Promise.all([
          get("SYNO.Core.System", "info", "3"),
          get("SYNO.Storage.CGI.Storage", "load_info"),
          get("SYNO.Core.Package", "list", "2", { additional: '["status"]' }),
        ]).then(([hardware, storage, packages]) => ({
          at: Date.now(),
          hardware,
          storage,
          packages,
        })),
  ]);
  session.slow = parts;
  session.readProcesses = async () =>
    parseDsmProcesses(await get("SYNO.Core.System.Process", "list"));
  return parseDsm(usage, info, parts.hardware, parts.storage, parts.packages);
}

export async function collectNas(host: Nas) {
  const [dsm, ...checks] = await Promise.all([
    checkPort(host, host.port, "DSM"),
    ...host.checks.map((check) => checkPort(host, check.port, check.name)),
  ]);
  if (
    dsm.state === "failed" &&
    !checks.some((item) => item.state === "running")
  )
    throw new ApiError("Il NAS non risponde sulle porte configurate.", 503);
  let data = emptyMeasurements();
  let error: string | null = null;
  try {
    if (dsm.state === "failed")
      throw new ApiError("La porta di DSM non risponde.");
    data = await metrics(host);
    if (data.cpu === null || !data.memory)
      error =
        "Metriche parziali. Verifica i permessi di Monitoraggio risorse in DSM.";
  } catch (e) {
    error =
      e instanceof ApiError
        ? e.message
        : "Verifica il certificato, i permessi e la connessione HTTPS a DSM.";
  }
  data.os ||= "Synology DSM";
  data.services.unshift(dsm, ...checks);
  return { data, error };
}
