import {
  emptyMeasurements,
  type Container,
  type Device,
  type Fleet,
  type Measurements,
  type Service,
} from "../src/lib/fleet/model";

export function container(settings: Partial<Container> = {}): Container {
  return {
    id: "a".repeat(64),
    name: "media-api",
    image: "example/media:2",
    state: "running",
    status: "Up 2 hours",
    ports: "8443:443/tcp",
    project: "media",
    health: "healthy",
    cpu: 123.4,
    memory: 67_108_864,
    memoryLimit: 268_435_456,
    rx: 512,
    tx: 768,
    ...settings,
  };
}

export function device(
  at: number,
  settings: Partial<Device> = {},
  readings: Partial<Measurements> = {},
): Device {
  const data = {
    ...emptyMeasurements(),
    os: "Ubuntu",
    cpuModel: "CPU",
    cpuCount: 8,
    cpu: 25,
    memory: { used: 8 * 2 ** 30, total: 32 * 2 ** 30 },
    volumes: [
      { path: "/", used: 100 * 2 ** 30, total: 500 * 2 ** 30, status: null },
    ],
    temp: 43,
    uptime: 90000,
    network: { rx: 2048, tx: 1024 },
    ...readings,
  };
  return {
    id: "tower",
    name: "Tower",
    address: "192.168.1.20",
    kind: "linux",
    docker: "manage",
    local: false,
    games: false,
    status: "online",
    error: null,
    updated: at,
    seen: at,
    data,
    history: Array.from({ length: 16 }, (_, i) => ({
      at: at - (15 - i) * 60000,
      cpu: i % 3 === 0 ? 25 : 5 + i,
      ram: 25,
      disk: 20,
      rx: 2048,
      tx: 1024,
      cpuScope: data.cpuScope,
    })),
    ...settings,
  };
}

export function fleet(at = Date.now()): Fleet {
  const services: Service[] = [
    {
      name: "Worker",
      description: "Background worker",
      state: "failed",
      scope: "system",
    },
    { name: "SSH", description: "TCP · 22", state: "running", scope: "tcp" },
    {
      name: "mediastore.service",
      description: "Libreria multimediale",
      state: "running",
      scope: "user",
    },
    {
      name: "initialize.service",
      description: "Startup",
      state: "active",
      scope: "system",
    },
    ...Array.from({ length: 29 }, (_, i) => ({
      name: "job-" + String(i).padStart(2, "0") + ".service",
      description: "scheduled job",
      scope: "system" as const,
      state: "inactive" as const,
    })),
  ];
  return {
    at,
    historyError: false,
    events: [
      {
        at,
        device: "tower",
        kind: "service",
        warning: true,
        text: "Worker · In errore",
      },
      {
        at: at - 10000,
        device: "archive",
        kind: "connection",
        warning: false,
        text: "Connessione ripristinata",
      },
    ],
    devices: [
      device(
        at,
        {},
        {
          services,
          containers: [
            container(),
            container({
              id: "b".repeat(64),
              name: "batch",
              health: null,
              state: "exited",
              status: "Exited",
              memory: null,
              cpu: null,
            }),
          ],
        },
      ),
      device(
        at,
        {
          id: "phone",
          name: "Telefono",
          address: "192.168.1.21",
          kind: "android",
          docker: "off",
        },
        {
          cpuScope: "termux",
          os: "Android",
          network: null,
          notes: ["CPU limitata ai processi Termux."],
          services: [
            {
              name: "Gateway USB",
              description: "Stato del gateway",
              scope: "termux",
              state: "running",
            },
          ],
        },
      ),
      device(
        at,
        {
          id: "archive",
          name: "Archivio",
          address: "192.168.1.22",
          kind: "synology",
          docker: "off",
        },
        {
          os: "DSM",
          drives: [
            {
              name: "HDD 1",
              model: "Sample drive",
              temp: 35,
              status: "normal",
              smart: "normal",
              size: 2 ** 40,
            },
          ],
          services: [
            {
              name: "Drive",
              description: "Pacchetto DSM",
              scope: "dsm",
              state: "running",
            },
          ],
        },
      ),
      device(
        at,
        { id: "node", name: "Mini", address: "192.168.1.23", docker: "read" },
        {
          containers: [
            container({
              id: "c".repeat(64),
              name: "read-only",
              image: "local/readonly",
              ports: "",
              health: "unhealthy",
              cpu: 0.1,
            }),
          ],
        },
      ),
    ],
  };
}
