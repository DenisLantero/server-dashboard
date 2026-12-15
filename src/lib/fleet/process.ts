import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { ApiError, dataDir } from "../control";
import { readHostResources } from "../host-resources";
import type { Machine } from "./config";
import { dockerChecks, emptyMeasurements, type Measurements } from "./model";

const amount = z.number().nonnegative();
const capacity = z
  .object({ used: amount, total: amount.positive() })
  .refine((value) => value.used <= value.total);
const text = z.string().max(800);
export const fullId = z.string().regex(/^[a-f0-9]{64}$/);
export const state = z
  .enum([
    "running",
    "paused",
    "restarting",
    "created",
    "exited",
    "dead",
    "removing",
    "unknown",
  ])
  .catch("unknown");
const response = z.object({
  os: text,
  cpuModel: text,
  cpuCount: amount.nullable(),
  cpu: amount.max(100).nullable(),
  cpuScope: z.enum(["system", "termux"]),
  freqMHz: amount.nullable(),
  load: z.array(amount).max(3),
  memory: capacity.nullable(),
  swap: capacity.nullable(),
  volumes: z
    .array(
      z
        .object({
          path: text,
          used: amount,
          total: amount.positive(),
          status: text.nullable(),
        })
        .refine((v) => v.used <= v.total),
    )
    .max(64),
  uptime: amount.nullable(),
  temp: z.number().nullable(),
  network: z.object({ rx: amount, tx: amount }).nullable(),
  services: z
    .array(
      z.object({
        name: text,
        description: text,
        scope: z.enum(["user", "system", "termux"]),
        cpu: amount.max(100).nullish().catch(null),
        memory: z.number().int().nonnegative().nullish().catch(null),
        state: z.enum([
          "running",
          "active",
          "inactive",
          "pending",
          "failed",
          "unknown",
        ]),
      }),
    )
    .max(3000),
  containers: z
    .array(
      z.object({
        id: fullId,
        name: text,
        image: text,
        state,
        health: z.enum(["healthy", "unhealthy", "starting"]).nullable(),
        status: text,
        ports: text,
        project: text,
        cpu: amount.nullable(),
        memory: amount.nullable(),
        memoryLimit: amount.nullable(),
        rx: amount.nullable(),
        tx: amount.nullable(),
      }),
    )
    .max(500),
  dockerError: z.boolean(),
  dockerCheck: z.enum(dockerChecks).optional(),
  notes: z.array(text).max(12),
  portNumbers: z.array(z.int()).max(16),
  ports: z.array(z.boolean()).max(16),
});

// SSH concatenates remote arguments into one command. Quote each argument for
// the remote shell, even though executables and arguments are server-defined.
function quote(arg: string) {
  return "'" + arg.replaceAll("'", "'\\''") + "'";
}

export function execute(
  host: Machine,
  program: "python3" | "docker" | "serverspace-sample" | "serverspace-games",
  args: string[],
  timeout: number,
  input = "",
) {
  const fixed =
    program === "serverspace-sample" || program === "serverspace-games";
  if (host.restricted !== fixed || (fixed && (!host.ssh || args.length > 0)))
    throw new ApiError("Profilo SSH non valido.", 403);
  const cmd = host.ssh ? "ssh" : program;
  const config = join(dataDir(), "ssh_config");
  const argv = host.ssh
    ? [
        ...(existsSync(config) ? ["-F", config] : []),
        ...(host.restricted
          ? ["-oControlMaster=no", "-oControlPath=none", "-oIdentitiesOnly=yes"]
          : []),
        "-T",
        "-oLogLevel=ERROR",
        "-oBatchMode=yes",
        "-oStrictHostKeyChecking=yes",
        "-oConnectTimeout=4",
        "-oConnectionAttempts=1",
        "-oClearAllForwardings=yes",
        "-oForwardAgent=no",
        "-oForwardX11=no",
        "-oUpdateHostKeys=no",
        "-oRequestTTY=no",
        "--",
        host.ssh,
        fixed ? program : [program, ...args].map(quote).join(" "),
      ]
    : args;
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = execFile(
      cmd,
      argv,
      {
        timeout,
        maxBuffer: 1024 * 1024,
        encoding: "utf8",
        env: {
          ...process.env,
          LC_ALL: "C",
          SYSTEMD_COLORS: "0",
          SYSTEMD_URLIFY: "0",
          ...(host.kind === "android" && !host.ssh
            ? { SERVERSPACE_PARENT_PID: String(process.pid) }
            : {}),
        },
      },
      (err, stdout, stderr) => {
        if (!err) return resolve({ stdout, stderr });
        // Never pass subprocess output, arguments or authentication details to clients.
        if (host.ssh && err.code === 255) {
          const problem =
            /host key verification failed|identification has changed|no .* host key is known/i.test(
              stderr,
            )
              ? "Chiave SSH da verificare sul computer della dashboard."
              : /permission denied/i.test(stderr)
                ? "Accesso SSH negato. Verifica la chiave e l’utente."
                : "Connessione SSH non riuscita. Verifica alimentazione, rete e indirizzo.";
          reject(new ApiError(problem, 503));
        } else if (
          program === "python3" &&
          (err.code === 127 || err.code === "ENOENT")
        ) {
          reject(
            new ApiError("Python 3 non disponibile sul dispositivo.", 503),
          );
        } else {
          reject(
            new ApiError(
              "Lettura non riuscita o oltre il limite di tempo o dimensione.",
              503,
            ),
          );
        }
      },
    );
    child.stdin?.on("error", () => {
      /* execFile reports a premature exit */
    });
    child.stdin?.end(input);
  });
}

export async function collectMachine(host: Machine): Promise<Measurements> {
  try {
    const script = host.restricted
      ? ""
      : await readFile(join(process.cwd(), "scripts/probe.py"), "utf8");
    const { stdout } = host.restricted
      ? await execute(host, "serverspace-sample", [], 12000)
      : await execute(
          host,
          "python3",
          [
            "-IB",
            "-",
            host.kind,
            host.docker === "off"
              ? "none"
              : host.docker === "inventory"
                ? "inventory"
                : "docker",
            host.gateway ? "gateway" : "none",
            ...host.checks.map((check) => String(check.port)),
          ],
          12000,
          script,
        );
    const {
      ports: results,
      portNumbers,
      ...data
    } = response.parse(JSON.parse(stdout));
    const ports = Object.fromEntries(
      portNumbers.map((p, i) => [p, results[i]]),
    );
    if (host.docker === "off") {
      data.containers = [];
      data.dockerCheck = "off";
      data.dockerError = false;
    } else {
      // Older forced commands return an empty list even when the probe was
      // never authorized. Only a positive engine response means zero containers.
      if (!data.dockerCheck || data.dockerCheck === "off")
        data.dockerCheck = host.restricted ? "restricted" : "invalid";
      if (data.dockerCheck !== "ready") data.containers = [];
      data.dockerError =
        data.dockerCheck !== "ready" &&
        !(host.docker === "inventory" && data.dockerCheck === "missing");
    }
    if (host.checks.some((c) => !Object.hasOwn(ports, c.port)))
      data.notes.push(
        "Controlli TCP mancanti. Verifica policy.json sul dispositivo.",
      );
    const services: Measurements["services"] = host.checks.map(
      ({ name, port }) => ({
        name,
        description: "TCP · " + port,
        scope: "tcp",
        state:
          ports[port] === undefined
            ? "unknown"
            : ports[port]
              ? "running"
              : "failed",
      }),
    );
    return { ...data, drives: [], services: [...services, ...data.services] };
  } catch (e) {
    if (host.ssh || host.kind === "android") {
      if (e instanceof ApiError) throw e;
      throw new ApiError(
        "Campione non valido. Controlla Python 3 e il profilo SSH.",
        503,
      );
    }
    const basic = await readHostResources();
    return {
      ...emptyMeasurements(),
      cpu: basic.cpuPercent,
      cpuCount: basic.cpuCount,
      memory: basic.memory,
      uptime: basic.uptimeSeconds,
      volumes: basic.disk ? [{ ...basic.disk, path: "/", status: null }] : [],
      dockerError: host.docker !== "off",
      notes: [
        "Solo metriche locali di base. Verifica Python 3 e scripts/probe.py.",
      ],
    };
  }
}
