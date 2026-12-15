import type { Capacity } from "../types";

export type DeviceKind = "linux" | "android" | "synology";
export type DockerAccess = "off" | "inventory" | "read" | "manage";
export const dockerChecks = [
  "off",
  "missing",
  "no-client",
  "denied",
  "unreachable",
  "ready",
  "restricted",
  "invalid",
] as const;
export type DockerCheck = (typeof dockerChecks)[number];
export type ContainerAction =
  "start" | "stop" | "restart" | "pause" | "unpause";
export type ContainerState =
  | "running"
  | "paused"
  | "restarting"
  | "created"
  | "exited"
  | "dead"
  | "removing"
  | "unknown";

export const containerActions: Record<ContainerAction, string> = {
  start: "Avvia",
  stop: "Arresta",
  restart: "Riavvia",
  pause: "Sospendi",
  unpause: "Riprendi",
};
export function allowedActions(state: ContainerState): ContainerAction[] {
  switch (state) {
    case "created":
    case "exited":
      return ["start"];
    case "running":
      return ["restart", "pause", "stop"];
    case "paused":
      return ["unpause"];
    default:
      return [];
  }
}

export type Container = {
  id: string;
  name: string;
  image: string;
  state: ContainerState;
  health: "healthy" | "unhealthy" | "starting" | null;
  status: string;
  ports: string;
  project: string;
  cpu: number | null;
  memory: number | null;
  memoryLimit: number | null;
  rx: number | null;
  tx: number | null;
};
export type Service = {
  name: string;
  description: string;
  scope: "system" | "user" | "termux" | "dsm" | "dsm-process" | "tcp";
  state: "running" | "active" | "inactive" | "failed" | "pending" | "unknown";
  cpu?: number | null;
  memory?: number | null;
};
export type Volume = Capacity & { path: string; status: string | null };
export type Measurements = {
  os: string;
  cpuModel: string;
  cpuCount: number | null;
  cpu: number | null;
  cpuScope: "system" | "termux";
  freqMHz: number | null;
  load: number[];
  memory: Capacity | null;
  swap: Capacity | null;
  volumes: Volume[];
  drives: {
    name: string;
    model: string;
    temp: number | null;
    size: number | null;
    status: string;
    smart: string;
  }[];
  uptime: number | null;
  temp: number | null;
  network: { rx: number; tx: number } | null;
  services: Service[];
  processStatus?: "loading" | "ready" | "unavailable";
  containers: Container[];
  dockerCheck?: DockerCheck;
  dockerError: boolean;
  notes: string[];
};
export type Sample = {
  at: number;
  cpuScope?: Measurements["cpuScope"] | null;
  cpu: number | null;
  ram: number | null;
  disk: number | null;
  rx: number | null;
  tx: number | null;
};
export type Device = {
  id: string;
  name: string;
  kind: DeviceKind;
  address: string;
  docker: DockerAccess;
  local: boolean;
  games: boolean;
  status: "online" | "offline" | "partial" | "pending";
  error: string | null;
  updated: number | null;
  seen: number | null;
  data: Measurements | null;
  history: Sample[];
};
export type EventKind = "connection" | "docker" | "service" | "resource";
export type FleetEvent = {
  at: number;
  device: string;
  kind: EventKind;
  text: string;
  warning: boolean;
};
export type Fleet = {
  at: number;
  devices: Device[];
  events: FleetEvent[];
  historyError: boolean;
};

export const ranges = {
  "15m": 900,
  "1h": 3600,
  "6h": 21600,
  "24h": 86400,
  "7g": 604800,
};
export type Range = keyof typeof ranges;

export function percent(value?: Capacity | null) {
  return value && value.total > 0
    ? Math.min(100, Math.round((1000 * value.used) / value.total) / 10)
    : null;
}
export function emptyMeasurements(): Measurements {
  return {
    os: "",
    cpuModel: "",
    cpuCount: null,
    cpu: null,
    cpuScope: "system",
    freqMHz: null,
    load: [],
    memory: null,
    swap: null,
    volumes: [],
    drives: [],
    uptime: null,
    temp: null,
    network: null,
    services: [],
    containers: [],
    dockerError: false,
    notes: [],
  };
}
