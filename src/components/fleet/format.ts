import type { Capacity } from "@/lib/types";
import type {
  Device,
  Service,
  Container,
  ContainerState,
} from "@/lib/fleet/model";

const decimal = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 });
const precise = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 });
const clock = new Intl.DateTimeFormat("it-IT", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const day = new Intl.DateTimeFormat("it-IT", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
export const time = (at: number) => clock.format(at);
export const dateTime = (at: number) => day.format(at);
export const number = (n: number) => decimal.format(n);
export const percentText = (n: number | null | undefined) =>
  n == null ? "N/D" : number(n) + "%";
const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
export function bytes(n: number | null | undefined) {
  if (n == null) return "N/D";
  const exponent = Math.min(
    units.length - 1,
    Math.max(0, Math.floor(Math.log(n || 1) / Math.log(1024))),
  );
  return number(n / 1024 ** exponent) + " " + units[exponent];
}
export function capacity(value: Capacity | null | undefined) {
  if (!value) return "N/D";
  const i = Math.min(
    5,
    Math.max(0, Math.floor(Math.log(value.total) / Math.log(1024))),
  );
  const formatted = (n: number) =>
    (n / 1024 ** i < 1 ? precise : decimal).format(n / 1024 ** i);
  return (
    formatted(value.used) + " / " + formatted(value.total) + " " + units[i]
  );
}
export function duration(seconds: number | null | undefined) {
  if (seconds == null) return "N/D";
  const days = Math.floor(seconds / 86400),
    hours = Math.floor((seconds % 86400) / 3600),
    mins = Math.floor((seconds % 3600) / 60);
  return days
    ? days + " g " + hours + " h"
    : hours
      ? hours + " h " + mins + " min"
      : mins
        ? mins + " min"
        : "< 1 min";
}
export const isCheck = (s: Service) =>
  s.scope === "tcp" ||
  (s.scope === "termux" &&
    (s.description === "Stato del gateway" ||
      s.description === "Stato non disponibile"));
export const isActive = (s: Service) =>
  s.state === "running" || s.state === "active";
export const isRunning = (c: Container) => c.state === "running";
export const serviceState: Record<Service["state"], string> = {
  running: "In esecuzione",
  active: "Attivo",
  inactive: "Inattivo",
  failed: "In errore",
  unknown: "N/D",
  pending: "In transizione",
};
export const serviceScope: Record<Service["scope"], string> = {
  system: "Sistema",
  user: "Utente",
  termux: "Termux",
  tcp: "Porta TCP",
  dsm: "DSM",
  "dsm-process": "Processi DSM",
};
export const dockerState: Record<ContainerState, string> = {
  running: "In esecuzione",
  paused: "Sospeso",
  created: "Creato",
  exited: "Arrestato",
  dead: "In errore",
  restarting: "In riavvio",
  removing: "In rimozione",
  unknown: "N/D",
};
export const deviceStatus: Record<Device["status"], string> = {
  online: "Online",
  offline: "Offline",
  partial: "Parziale",
  pending: "In attesa",
};
export const deviceUrl = (d: Device) => "/?device=" + encodeURIComponent(d.id);
export const dockerUrl = (d: Device, c: Container) =>
  "/?view=docker&host=" + encodeURIComponent(d.id) + "&container=" + c.id;
export function allContainers(devices: Device[]) {
  return devices.flatMap((device) =>
    (device.data?.containers ?? []).map((item) => ({ device, item })),
  );
}
export function allServices(devices: Device[]) {
  return devices.flatMap((device) =>
    (device.data?.services ?? []).map((item) => ({ device, item })),
  );
}
export function matches(query: string, ...values: string[]) {
  const text = values.join(" ").toLowerCase();
  return query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((word) => text.includes(word));
}
