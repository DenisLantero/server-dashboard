import { readFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { ApiError, dataDir } from "../control";

const label = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{C}]+$/u);
const port = z.int().min(1).max(65535);
const common = {
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/),
  name: label,
  checks: z
    .array(z.strictObject({ name: label, port }))
    .max(16)
    .default([]),
};
const ssh = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/)
  .optional();
const machine = z.strictObject({
  ...common,
  kind: z.enum(["linux", "android"]),
  ssh,
  address: label.optional(),
  docker: z.enum(["off", "inventory", "read", "manage"]).default("off"),
  gateway: z.boolean().default(false),
  gamesPort: port.optional(),
  restricted: z.boolean().default(false),
});
const nas = z.strictObject({
  ...common,
  kind: z.literal("synology"),
  address: z.ipv4().refine((ip) => {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    );
  }),
  port: port.default(5001),
  docker: z.literal("off").default("off"),
});
const schema = z
  .array(z.discriminatedUnion("kind", [machine, nas]))
  .min(1)
  .max(24);
export type Host = z.infer<typeof schema>[number];
export type Machine = Exclude<Host, { kind: "synology" }>;
export type Nas = Extract<Host, { kind: "synology" }>;

export function parseHosts(input: unknown): Host[] {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new ApiError("Controlla i campi e gli indirizzi in hosts.json.", 500);
  const ids = new Set<string>();
  const targets = new Set<string>();
  for (const host of result.data) {
    const target =
      host.kind === "synology"
        ? host.address + ":" + host.port
        : (host.ssh?.toLowerCase() ?? "");
    if (ids.has(host.id) || targets.has(target))
      throw new ApiError(
        "Identificativo o dispositivo duplicato in hosts.json.",
        500,
      );
    if (host.kind !== "synology" && host.gamesPort && !host.ssh)
      throw new ApiError(
        "Indica un alias SSH per il server di gioco remoto.",
        500,
      );
    if (
      host.kind !== "synology" &&
      host.restricted &&
      (!host.ssh ||
        host.kind !== "linux" ||
        (host.docker !== "off" && host.docker !== "inventory") ||
        host.gateway)
    )
      throw new ApiError(
        "Il profilo SSH limitato richiede Linux. Per Docker usa off o inventory.",
        500,
      );
    ids.add(host.id);
    targets.add(target);
    if (
      (host.kind === "synology" &&
        host.checks.some((c) => c.port === host.port)) ||
      new Set(host.checks.map((check) => check.port)).size !==
        host.checks.length
    )
      throw new ApiError("Porta duplicata in hosts.json.", 500);
  }
  return result.data;
}

export async function hosts(): Promise<Host[]> {
  let text: string;
  try {
    text = await readFile(join(dataDir(), "hosts.json"), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT")
      return parseHosts([
        { id: "local", name: hostname(), kind: "linux", docker: "off" },
      ]);
    throw new ApiError("Impossibile leggere hosts.json.", 500);
  }
  try {
    return parseHosts(JSON.parse(text));
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError("JSON non valido in hosts.json.", 500);
  }
}

export async function configuredHost(id: unknown) {
  const host = (await hosts()).find((item) => item.id === id);
  if (!host) throw new ApiError("Dispositivo non configurato.", 404);
  return host;
}
