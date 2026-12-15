import { stripVTControlCharacters } from "node:util";
import { z } from "zod";
import { ApiError } from "../control";
import { configuredHost, type Machine } from "./config";
import {
  allowedActions,
  containerActions,
  type ContainerAction,
} from "./model";
import { monitor } from "./monitor";
import { execute, fullId, state } from "./process";

const actions = z.enum(["start", "stop", "restart", "pause", "unpause"]);
const pending = new Set<string>();

async function target(device: unknown, container: unknown, manage: boolean) {
  const host = await configuredHost(device);
  if (
    host.kind === "synology" ||
    host.docker === "off" ||
    host.docker === "inventory" ||
    (manage && host.docker !== "manage")
  )
    throw new ApiError(
      "Operazione Docker non autorizzata per questo dispositivo.",
      403,
    );
  const id = fullId.safeParse(container);
  if (!id.success)
    throw new ApiError("Identificativo del container non valido.");
  return { host, id: id.data };
}

async function inspect(host: Machine, id: string) {
  const { stdout } = await execute(
    host,
    "docker",
    [
      "container",
      "inspect",
      "--format",
      "{{.Id}}|{{.Name}}|{{.State.Status}}",
      id,
    ],
    7000,
  ).catch(() => {
    throw new ApiError("Container non disponibile. Aggiorna l’elenco.", 409);
  });
  const [current, name, status] = stdout.trim().split("|");
  if (current !== id || !name || !status)
    throw new ApiError("Identità del container non confermata.", 409);
  return {
    name: name.replace(/^\//, "").slice(0, 200),
    status: state.parse(status),
  };
}

export async function dockerLogs(device: unknown, container: unknown) {
  const { host, id } = await target(device, container, false);
  await inspect(host, id);
  const { stdout, stderr } = await execute(
    host,
    "docker",
    ["container", "logs", "--timestamps", "--tail", "200", id],
    10000,
  );
  // The Docker CLI separates streams. Recombine timestamped records chronologically.
  const text = stripVTControlCharacters(
    [stdout, stderr]
      .flatMap((stream) => stream.trimEnd().split("\n").filter(Boolean))
      .sort((a, b) => a.slice(0, 30).localeCompare(b.slice(0, 30)))
      .slice(-200)
      .join("\n"),
  );
  if (Buffer.byteLength(text) > 1024 * 1024)
    throw new ApiError("I log superano il limite di 1 MiB.", 413);
  return { text, limit: 200 };
}

export function expectedState(action: ContainerAction) {
  return action === "pause"
    ? "paused"
    : action === "stop"
      ? "exited"
      : "running";
}

export async function dockerAction(data: Record<string, unknown>) {
  const action = actions.safeParse(data.action);
  if (!action.success) throw new ApiError("Azione Docker non valida.");
  const { host, id } = await target(data.device, data.container, true);
  const key = host.id + ":" + id;
  if (pending.has(key)) throw new ApiError("Comando già in corso.", 409);
  pending.add(key);
  let name = id.slice(0, 12);
  const record = (message: string, warning: boolean) =>
    monitor().audit({
      device: host.id,
      at: Date.now(),
      kind: "docker",
      text: name + " · " + message,
      warning,
    });
  const verb = action.data;
  try {
    const current = await inspect(host, id);
    name = current.name;
    if (
      current.status !== data.state ||
      !allowedActions(current.status).includes(verb)
    )
      throw new ApiError(
        "Lo stato del container è cambiato. Aggiorna l’elenco.",
        409,
      );
    await execute(host, "docker", ["container", verb, id], 30000).catch(() => {
      throw new ApiError(
        "Comando Docker non confermato. Controlla lo stato prima di riprovare.",
        503,
      );
    });
    const updated = await monitor().afterCommand(host);
    const item = updated.data?.containers.find((c) => c.id === id);
    if (!item || item.state !== expectedState(verb))
      throw new ApiError(
        "Docker ha ricevuto il comando. Stato finale non confermato. Controlla i log.",
        409,
      );
    record(containerActions[verb] + " · Stato confermato", false);
    return { ok: true, state: item.state };
  } catch (e) {
    record(containerActions[verb] + " · Esito non confermato", true);
    throw e;
  } finally {
    pending.delete(key);
  }
}
