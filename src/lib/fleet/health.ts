import {
  percent,
  type Device,
  type EventKind,
  type Measurements,
} from "./model";

export type Issue = { key: string; kind: EventKind; text: string };
type Observation = Issue & { warning: boolean };

// Only observed values can clear a warning. A missing disk or an unavailable
// service list provides no evidence that the underlying problem was fixed.
export function observations(data: Measurements) {
  const result: Observation[] = [];
  function check(
    key: string,
    kind: EventKind,
    warning: boolean,
    problem: string,
    ok: string,
  ) {
    result.push({ key, kind, warning, text: warning ? problem : ok });
  }
  function pressure(key: string, name: string, value: number | null) {
    if (value === null) return;
    check(
      key,
      "resource",
      value >= 90,
      name + " al 90% o oltre",
      name + " sotto il 90%",
    );
  }
  check(
    "docker",
    "docker",
    data.dockerError,
    "Docker non disponibile",
    "Docker di nuovo disponibile",
  );
  pressure("cpu", data.cpuScope === "termux" ? "CPU Termux" : "CPU", data.cpu);
  pressure("ram", "RAM", percent(data.memory));
  for (const volume of data.volumes) {
    pressure(
      "disk:" + volume.path,
      volume.path + " · Spazio occupato",
      percent(volume),
    );
    const status = volume.status?.toLowerCase();
    if (
      status &&
      [
        "normal",
        "healthy",
        "crashed",
        "degraded",
        "critical",
        "failed",
      ].includes(status)
    )
      check(
        "volume:" + volume.path,
        "resource",
        !["normal", "healthy"].includes(status),
        volume.path + " · " + status,
        volume.path + " · Volume sano",
      );
  }
  for (const drive of data.drives) {
    const values = [drive.smart, drive.status].map((s) => s.toLowerCase());
    const warning = values.some((s) =>
      [
        "crashed",
        "degraded",
        "critical",
        "failing",
        "failed",
        "abnormal",
      ].includes(s),
    );
    if (warning || values.every((s) => s === "normal" || s === "healthy"))
      check(
        "drive:" + drive.name,
        "resource",
        warning,
        drive.name + " · Verifica lo stato del disco",
        drive.name + " · Disco sano",
      );
  }
  for (const item of data.containers) {
    const warning =
      item.health === "unhealthy" ||
      item.state === "dead" ||
      item.state === "restarting";
    if (warning || (item.state === "running" && item.health !== "starting")) {
      const problem =
        item.health === "unhealthy"
          ? "Controllo di integrità fallito"
          : item.state === "dead"
            ? "In errore"
            : "In riavvio";
      check(
        "container:" + item.id,
        "docker",
        warning,
        item.name + " · " + problem,
        item.name + " · Di nuovo operativo",
      );
    }
  }
  for (const service of data.services) {
    if (service.scope === "dsm-process") continue;
    if (!["failed", "running", "active"].includes(service.state)) continue;
    const tcp = service.scope === "tcp";
    const key =
      service.scope +
      ":" +
      service.name +
      (tcp ? ":" + service.description : "");
    check(
      key,
      "service",
      service.state === "failed",
      service.name + " · " + (tcp ? "Porta non raggiungibile" : "In errore"),
      service.name + " · " + (tcp ? "Porta raggiungibile" : "Di nuovo attivo"),
    );
  }
  return result;
}

export function deviceIssues(device: Device) {
  const result: Issue[] = device.data
    ? observations(device.data).filter((item) => item.warning)
    : [];
  if (device.error)
    result.unshift({
      key: "connection",
      kind: "connection",
      text: device.error,
    });
  return result;
}
