import Link from "next/link";
import {
  ArrowRight,
  ChevronRight,
  CircleCheck,
  Clock3,
  Cpu,
  HardDrive,
  MemoryStick,
  TriangleAlert,
} from "lucide-react";

import {
  percent,
  type Device,
  type Fleet,
  type Range,
} from "@/lib/fleet/model";
import type { FleetController } from "@/hooks/use-fleet";
import { deviceIssues } from "@/lib/fleet/health";
import { DeviceArt } from "./artwork";
import { Spark, UsageChart } from "./chart";
import { InstallApp } from "./install";
import { engineState } from "./docker-check";
import { serviceInfo } from "./service-info";
import {
  capacity,
  dateTime,
  deviceUrl,
  duration,
  isActive,
  isCheck,
  percentText,
  allContainers,
  allServices,
  isRunning,
  dockerUrl,
  bytes,
} from "./format";
import { DeviceState, EmptyResult, Meter, Status } from "./shared";

function Usage({ device, kind }: { device: Device; kind: "memory" | "disk" }) {
  const value =
    kind === "memory" ? device.data?.memory : device.data?.volumes[0];
  const pct = percent(value);
  return (
    <div className="resource-cell" title={capacity(value)}>
      <div>
        <span className="mobile-label">
          {kind === "disk" ? "Disco" : "RAM"}
        </span>
        <b>{percentText(pct)}</b>
        {value && <small>{capacity(value)}</small>}
      </div>
      <Meter value={pct} kind={kind} />
    </div>
  );
}

function DeviceRow({
  device,
  at,
  range,
}: {
  device: Device;
  at: number;
  range: Range;
}) {
  const data = device.data;
  const cpu = data?.cpuScope === "termux" ? "CPU Termux" : "CPU";
  return (
    <Link href={deviceUrl(device)} className="device-row">
      <div className="device-id">
        <DeviceArt device={device} />
        <div>
          <h3>{device.name}</h3>
          <span>
            {device.address}
            {device.local && device.address !== "Locale" && " · Locale"}
          </span>
        </div>
      </div>
      <DeviceState device={device} />
      {data?.memory || data?.cpu != null || data?.volumes.length ? (
        <>
          <div className="resource-cell cpu-cell">
            <div>
              <span className="mobile-label">{cpu}</span>
              <b>{percentText(data.cpu)}</b>
              {data.cpuScope === "termux" && <small>Termux</small>}
            </div>
            <Spark device={device} at={at} range={range} />
          </div>
          <Usage device={device} kind="memory" />
          <Usage device={device} kind="disk" />
          <div className="uptime">
            <span className="mobile-label">Attivo da </span>
            {duration(data.uptime)}
          </div>
        </>
      ) : (
        <div className="device-unavailable">
          {device.error ??
            (device.status === "pending"
              ? "Lettura in corso…"
              : "Metriche non disponibili.")}
          {device.seen && (
            <small>Ultimo contatto · {dateTime(device.seen)}</small>
          )}
        </div>
      )}
      <ChevronRight className="row-chevron" aria-hidden="true" />
    </Link>
  );
}
export function Checks({ fleet }: { fleet: Fleet }) {
  const checks = allServices(fleet.devices).filter(({ item }) => isCheck(item));
  const count = checks.filter(({ item }) => isActive(item)).length;
  const alerts = fleet.devices.flatMap((d) => {
    const issues = deviceIssues(d);
    if (!issues.length) return [];
    const services = issues.every((i) => i.kind === "service");
    return [
      {
        device: d,
        text:
          issues.length === 1
            ? issues[0].text
            : issues.length + (services ? " servizi in errore" : " avvisi"),
        href: services
          ? "/?view=services&state=failed&host=" + d.id
          : "/?view=activity&host=" + d.id,
      },
    ];
  });
  // Surface failed or unknown checks before the healthy ones. Keep configured order within each group.
  const featured = checks.sort(
    (a, b) => Number(isActive(a.item)) - Number(isActive(b.item)),
  );
  return (
    <section className="surface checks">
      <div className="panel-title">
        <h2>Controlli</h2>
        <Link className="more-link" href="/?view=services&source=checks">
          Tutti <ArrowRight />
        </Link>
      </div>
      {alerts.slice(0, 2).map(({ device, text, href }) => (
        <Link className="check-attention" href={href} key={device.id}>
          <TriangleAlert />
          <span>
            <b>{device.name}</b>
            <small>{text}</small>
          </span>
          <ChevronRight />
        </Link>
      ))}
      {alerts.length > 2 && (
        <Link className="more-link" href="/?view=activity">
          Altri {alerts.length - 2} dispositivi con avvisi
        </Link>
      )}
      {checks.length ? (
        <div className="check-list">
          <div className="check-total">
            {count} su {checks.length} controlli superati
          </div>
          {featured.slice(0, 5).map(({ device, item }) => (
            <Link
              key={device.id + item.name + item.description}
              href={
                "/?view=services&source=checks&host=" +
                device.id +
                "&q=" +
                encodeURIComponent(item.name)
              }
            >
              {isActive(item) ? (
                <CircleCheck className="good" />
              ) : (
                <TriangleAlert className="warn" />
              )}
              <span>{item.name}</span>
              <small>{device.name}</small>
            </Link>
          ))}
        </div>
      ) : (
        <div className="check-total">
          Aggiungi verifiche delle porte in hosts.json.
        </div>
      )}
    </section>
  );
}

export function Overview({
  fleet,
  controller,
}: {
  fleet: Fleet;
  controller: FleetController;
}) {
  const online = fleet.devices.filter((d) => d.status === "online").length;
  const partial = fleet.devices.filter((d) => d.status === "partial").length;
  const dockerConfigured = fleet.devices.some(
    (d) => engineState(d) === "ready",
  );
  const containers = allContainers(fleet.devices).filter(({ item }) =>
    isRunning(item),
  );
  const services = allServices(fleet.devices).filter(
    ({ device, item }) => serviceInfo(device, item).featured,
  ).length;
  return (
    <>
      <div className="page-heading">
        <div className="overview-title">
          <h1>Panoramica</h1>
          <InstallApp />
        </div>
        <p className="summary">
          <span>
            {online} di {fleet.devices.length} online
            {partial > 0 && " · " + partial + " con dati parziali"}
          </span>
          {dockerConfigured && (
            <Link href="/?view=docker&state=running">
              {containers.length} container{" "}
              {containers.length === 1 ? "attivo" : "attivi"}
            </Link>
          )}
          <Link href="/?view=services">
            {services}{" "}
            {services === 1 ? "servizio principale" : "servizi principali"}
          </Link>
        </p>
      </div>
      <section className="surface devices" aria-label="Dispositivi">
        <div className="device-row columns" aria-hidden="true">
          <span>Dispositivo</span>
          <span>Stato</span>
          <span>
            <Cpu /> CPU
          </span>
          <span>
            <MemoryStick /> RAM
          </span>
          <span>
            <HardDrive /> Disco principale
          </span>
          <span>
            <Clock3 /> Attivo da
          </span>
        </div>
        {fleet.devices.map((device) => (
          <DeviceRow
            device={device}
            at={fleet.at}
            range={controller.chartRange}
            key={device.id}
          />
        ))}
      </section>
      <div className="detail-grid">
        <UsageChart devices={fleet.devices} controller={controller} />
        <Checks fleet={fleet} />
      </div>
      {dockerConfigured && (
        <section className="surface preview-list">
          <div className="panel-title">
            <h2>Container in esecuzione</h2>
            <Link href="/?view=docker" className="more-link">
              Docker <ArrowRight />
            </Link>
          </div>
          {containers.length ? (
            containers.slice(0, 5).map(({ device, item }) => (
              <Link
                key={device.id + item.id}
                className="preview-row"
                href={dockerUrl(device, item)}
              >
                <div className="min-w-0">
                  <h3>{item.name}</h3>
                  <small>{item.image}</small>
                </div>
                <span>{device.name}</span>
                <span>CPU {percentText(item.cpu)}</span>
                <span>RAM {bytes(item.memory)}</span>
                <Status value={item.health ?? item.state}>
                  {item.health === "unhealthy"
                    ? "In errore"
                    : item.health === "starting"
                      ? "In avvio"
                      : "In esecuzione"}
                </Status>
                <ChevronRight className="row-chevron" />
              </Link>
            ))
          ) : (
            <EmptyResult title="Nessun container in esecuzione">
              Apri Docker per controllare i dispositivi e i container arrestati.
            </EmptyResult>
          )}
        </section>
      )}
    </>
  );
}
