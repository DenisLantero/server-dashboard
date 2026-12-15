import Link from "next/link";
import { ArrowLeft, ArrowRight, HardDrive } from "lucide-react";
import type { FleetController } from "@/hooks/use-fleet";
import { percent, type Device } from "@/lib/fleet/model";
import { deviceIssues } from "@/lib/fleet/health";
import { DeviceArt } from "./artwork";
import { engineInfo } from "./docker-check";
import { serviceInfo } from "./service-info";
import { ServiceUsage } from "./service-usage";
import { UsageChart } from "./chart";
import {
  bytes,
  capacity,
  dateTime,
  duration,
  isActive,
  number,
  percentText,
  time,
} from "./format";
import { DeviceState, Meter, Warning } from "./shared";
export function DeviceDetails({
  device,
  controller,
}: {
  device: Device;
  controller: FleetController;
}) {
  const d = device.data;
  const featured =
    d?.services.filter((s) => serviceInfo(device, s).featured) ?? [];
  const alerts = deviceIssues(device);
  const readings = d
    ? [
        [d.cpuScope === "termux" ? "CPU Termux" : "CPU", percentText(d.cpu)],
        ["Core logici", d.cpuCount ?? "N/D"],
        ["Temperatura", d.temp === null ? "N/D" : number(d.temp) + " °C"],
        ["Attivo da", duration(d.uptime)],
        ["RAM", capacity(d.memory)],
        ["Swap", capacity(d.swap)],
        ["Ricezione", d.network ? bytes(d.network.rx) + "/s" : "N/D"],
        ["Invio", d.network ? bytes(d.network.tx) + "/s" : "N/D"],
      ]
    : [];
  return (
    <>
      <Link href="/" className="back">
        <ArrowLeft /> Panoramica
      </Link>
      <div className="device-heading">
        <DeviceArt device={device} />
        <div>
          <div className="flex items-center flex-wrap gap-3">
            <h1>{device.name}</h1>
            <DeviceState device={device} />
          </div>
          <p>
            {[device.address, d?.os, d?.cpuModel].filter(Boolean).join(" · ")}
          </p>
        </div>
        <small>
          {device.seen
            ? d
              ? "Campione · " + time(device.seen)
              : "Ultimo contatto · " + dateTime(device.seen)
            : "Nessun campione"}
        </small>
      </div>
      {alerts.length > 0 && (
        <Warning>
          <div className="flex flex-col gap-1">
            {alerts.slice(0, 3).map((item) => (
              <span key={item.key}>{item.text}</span>
            ))}
            <Link
              className="more-link"
              href={"/?view=activity&host=" + device.id}
            >
              Vedi avvisi e attività <ArrowRight />
            </Link>
          </div>
        </Warning>
      )}
      {d && (
        <>
          <div className="surface device-stats">
            <dl>
              {readings.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {(d.load.length > 0 || d.freqMHz !== null) && (
              <p>
                {d.load.length > 0 && (
                  <span>
                    Carico 1 / 5 / 15 min · {d.load.map(number).join(" / ")}
                  </span>
                )}
                {d.freqMHz !== null && (
                  <span>Frequenza · {number(d.freqMHz)} MHz</span>
                )}
              </p>
            )}
            {d.notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </div>
          <ServiceUsage devices={[device]} preview />
          <div className="workload-links">
            <Link href={"/?view=services&host=" + device.id}>
              Servizi principali{" "}
              <span>
                {featured.filter(isActive).length} attivi su {featured.length}
              </span>
              <ArrowRight />
            </Link>
            {device.docker !== "off" && (
              <Link href={"/?view=docker&host=" + device.id}>
                Docker <span>{engineInfo(device).title}</span>
                <ArrowRight />
              </Link>
            )}
            {device.games && (
              <Link href={"/?view=games&host=" + device.id}>
                Server di gioco <ArrowRight />
              </Link>
            )}
            <Link href={"/?view=activity&host=" + device.id}>
              Attività <ArrowRight />
            </Link>
          </div>
        </>
      )}
      <div className={d?.volumes.length ? "detail-grid" : ""}>
        <UsageChart
          key={device.id}
          devices={[device]}
          controller={controller}
        />
        {d && d.volumes.length > 0 && (
          <section className="surface disks">
            <div className="panel-title">
              <h2>Archiviazione</h2>
              <HardDrive />
            </div>
            {d.volumes.map((v) => (
              <div className="volume" key={v.path}>
                <div>
                  <strong>{v.path}</strong>
                  <b>{percentText(percent(v))}</b>
                </div>
                <Meter value={percent(v)} kind="disk" />
                <div>
                  <small>{capacity(v)}</small>
                  <small>
                    {v.status === "normal"
                      ? "Sano"
                      : (v.status ?? bytes(v.total - v.used) + " liberi")}
                  </small>
                </div>
              </div>
            ))}
            {d.drives.map((drive) => (
              <div className="drive" key={drive.name}>
                <b>
                  {drive.name} · {bytes(drive.size)}
                </b>
                <small>{drive.model}</small>
                <div>
                  <span>{drive.temp == null ? "N/D" : drive.temp + " °C"}</span>
                  <span>
                    SMART ·{" "}
                    {drive.smart === "normal"
                      ? "Normale"
                      : drive.smart || "N/D"}
                  </span>
                </div>
              </div>
            ))}
          </section>
        )}
      </div>
    </>
  );
}
