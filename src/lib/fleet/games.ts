import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { ApiError, definitions, inspect } from "../control";
import type { GameCatalog, ServerInfo } from "../types";
import { configuredHost, hosts, type Machine } from "./config";
import { execute } from "./process";

const sessions = new Map<string, string>();
const gameId = z.string().regex(/^[a-z0-9_-]+$/);
const server = z.object({
  id: gameId,
  name: z.string(),
  description: z.string(),
  unit: z.string(),
  scope: z.enum(["system", "user"]),
  configs: z.array(z.string()),
  state: z.string(),
  subState: z.string(),
  enabled: z.boolean(),
  canEnable: z.boolean(),
  loaded: z.boolean(),
});
const reply = z.object({
  session: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  status: z.number(),
  value: z.unknown(),
});
type Request = {
  route: "servers" | "config" | "logs" | "action";
  params?: Record<string, string>;
  body?: Record<string, unknown>;
};

async function relay(host: Machine, req: Request) {
  if (!host.ssh || !host.gamesPort)
    throw new ApiError("Dashboard di gioco non configurata.", 404);
  const key = JSON.stringify([host.ssh, host.gamesPort]);
  const script = host.restricted
    ? ""
    : await readFile(join(process.cwd(), "scripts/games.py"), "utf8");
  const { stdout } = await execute(
    host,
    host.restricted ? "serverspace-games" : "python3",
    host.restricted ? [] : ["-IB", "-c", script],
    22000,
    JSON.stringify({
      ...req,
      port: host.gamesPort,
      session: sessions.get(key),
    }),
  );
  const result = reply.parse(JSON.parse(stdout));
  if (result.session && !host.restricted) sessions.set(key, result.session);
  if (result.status !== 200) {
    const error = z
      .object({ error: z.string().max(400) })
      .safeParse(result.value);
    throw new ApiError(
      error.success ? error.data.error : "Errore del server di gioco.",
      [400, 403, 404, 409, 413, 429].includes(result.status)
        ? result.status
        : 503,
    );
  }
  return result.value;
}

export async function listGames(localOnly = false): Promise<GameCatalog> {
  const sources = localOnly
    ? []
    : (await hosts()).filter(
        (h): h is Machine => h.kind !== "synology" && !!h.gamesPort,
      );
  const unavailable: string[] = [];
  const warnings: string[] = [];
  const local = definitions()
    .then((defs) => Promise.all(defs.map(inspect)))
    .catch((error) => {
      if (!sources.length) throw error;
      unavailable.push("");
      warnings.push(
        "Giochi locali non disponibili. Verifica servers.json e le unità systemd.",
      );
      return [];
    });
  const remote = sources.map(async (host) => {
    try {
      const items = server
        .array()
        .parse(await relay(host, { route: "servers" }));
      return items.map((item) => ({
        ...item,
        id: host.id + "~" + item.id,
        device: host.name,
      }));
    } catch {
      unavailable.push(host.id);
      warnings.push(
        host.name +
          " · Dashboard di gioco non raggiungibile. Verifica SSH e il servizio Serverspace.",
      );
      return [];
    }
  });
  const groups = await Promise.all([local, ...remote]);
  const servers: ServerInfo[] = groups.flat();
  return { servers, warnings, unavailable };
}

export function remoteGame(value: unknown) {
  return typeof value === "string" && value.includes("~");
}

export async function gameRequest(
  route: "config" | "logs" | "action",
  id: unknown,
  options: { body?: Record<string, unknown>; file?: string } = {},
) {
  if (typeof id !== "string") throw new ApiError("Server non valido.");
  const parts = id.split("~");
  if (parts.length !== 2 || !gameId.safeParse(parts[1]).success)
    throw new ApiError("Server non valido.");
  const host = await configuredHost(parts[0]);
  if (host.kind === "synology" || !host.gamesPort)
    throw new ApiError("Server non configurato.", 404);
  const params: Record<string, string> = { id: parts[1] };
  if (options.file !== undefined) params.file = options.file;
  const body = options.body ? { ...options.body, id: parts[1] } : undefined;
  const result = await relay(host, { route, params, body });
  if (body) return z.object({ ok: z.literal(true) }).parse(result);
  if (route === "logs")
    return z.object({ text: z.string(), limit: z.number() }).parse(result);
  return z
    .object({ text: z.string(), revision: z.string(), editable: z.boolean() })
    .parse(result);
}
