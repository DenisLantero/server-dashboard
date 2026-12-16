import Link from "next/link";
import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowRight } from "lucide-react";
import type { Device, Service } from "@/lib/fleet/model";
import {
  allServices,
  bytes,
  isActive,
  isCheck,
  matches,
  percentText,
} from "./format";
import { serviceInfo, serviceKey } from "./service-info";
import { Meter, Pagination } from "./shared";

type Metric = "cpu" | "memory";
const labels = { cpu: "CPU", memory: "RAM" };

function measured(item: Service) {
  return (
    isActive(item) &&
    !isCheck(item) &&
    (item.cpu != null || item.memory != null)
  );
}

function cpuText(cpu: Service["cpu"]) {
  return cpu != null && cpu > 0 && cpu < 0.1 ? "<0,1%" : percentText(cpu);
}

export function ServiceReadings({ item }: { item: Service }) {
  if (!measured(item)) return null;
  return (
    <div className="service-readings">
      <span>
        CPU <b>{cpuText(item.cpu)}</b>
      </span>
      <span>
        RAM <b>{bytes(item.memory)}</b>
      </span>
    </div>
  );
}

function compare(a: Service, b: Service, key: Metric, ascending: boolean) {
  const x = a[key],
    y = b[key];
  if (x == null || y == null) return Number(x == null) - Number(y == null);
  return ascending ? x - y : y - x;
}

function sourceNote(device: Device) {
  if (device.kind === "synology") {
    return "DSM raggruppa i processi per nome e mostra la RAM privata. I pacchetti installati non sempre corrispondono a un singolo processo.";
  }
  if (device.kind === "android") {
    return "Solo processi visibili a Termux, raggruppati per nome. La RAM residente può includere pagine condivise tra più processi.";
  }
  return "Ogni unità systemd include i suoi processi figli. La RAM del gruppo include la cache.";
}

export function ServiceUsage({
  devices,
  preview = false,
  query = "",
  initialMetric,
  initialAscending = false,
  page = 0,
  onPageChange,
}: {
  devices: Device[];
  preview?: boolean;
  query?: string;
  initialMetric?: string | null;
  initialAscending?: boolean;
  page?: number;
  onPageChange?: (page: number) => void;
}) {
  const [metric, setMetric] = useState<Metric>(
    initialMetric === "cpu" ? "cpu" : "memory",
  );
  const [ascending, setAscending] = useState(initialAscending);
  const single = devices.length === 1 ? devices[0] : null;
  const rows = allServices(devices)
    .filter(({ item }) => measured(item))
    .map(({ device, item }) => ({
      device,
      item,
      info: serviceInfo(device, item),
    }))
    .filter(({ device, item, info }) =>
      matches(
        query,
        item.name,
        item.description,
        info.title,
        info.purpose,
        info.label,
        device.name,
      ),
    )
    .sort(
      (a, b) =>
        compare(a.item, b.item, metric, ascending) ||
        compare(a.item, b.item, metric === "cpu" ? "memory" : "cpu", false) ||
        a.info.title.localeCompare(b.info.title, "it") ||
        a.device.name.localeCompare(b.device.name, "it"),
    );
  const size = preview ? 5 : 25;
  const current = Math.max(
    0,
    Math.min(page, Math.ceil(rows.length / size) - 1),
  );
  const pending = devices.some((d) => d.data?.processStatus === "loading");
  const waiting = devices.some(
    (d) =>
      d.kind === "synology" &&
      d.status === "online" &&
      d.data &&
      !d.data.processStatus &&
      !d.data.services.some(measured),
  );
  const missing = devices.filter(
    (d) =>
      d.data &&
      (d.kind !== "synology" ||
        d.status !== "online" ||
        d.data.processStatus) &&
      d.data.processStatus !== "loading" &&
      !d.data.services.some(measured),
  );
  const title =
    single?.kind === "synology"
      ? "Consumi per processo"
      : "Consumi per servizio";

  function header(key: Metric) {
    const active = metric === key;
    const Icon = !active ? ArrowUpDown : ascending ? ArrowUp : ArrowDown;
    return (
      <th
        scope="col"
        aria-sort={
          active ? (ascending ? "ascending" : "descending") : undefined
        }
      >
        <button
          type="button"
          aria-label={"Ordina per " + labels[key]}
          onClick={() => {
            setAscending(active && !ascending);
            setMetric(key);
            onPageChange?.(0);
          }}
        >
          {labels[key]} <Icon size={14} aria-hidden="true" />
        </button>
      </th>
    );
  }
  return (
    <section className="surface service-usage" aria-label={title}>
      <div className="panel-title">
        <h2>{title}</h2>
        {preview && single && rows.length > 0 && (
          <Link
            className="more-link"
            href={
              "/?view=services&list=usage&host=" +
              encodeURIComponent(single.id) +
              "&sort=" +
              metric +
              (ascending ? "&dir=asc" : "")
            }
          >
            Vedi tutti ({rows.length}) <ArrowRight />
          </Link>
        )}
      </div>
      {rows.length > 0 && (
        <table aria-label="CPU e RAM">
          <thead>
            <tr>
              <th scope="col">
                {single?.kind === "synology" ? "Processo" : "Servizio"}
              </th>
              {header("cpu")}
              {header("memory")}
            </tr>
          </thead>
          <tbody>
            {rows
              .slice(current * size, (current + 1) * size)
              .map(({ device, item, info }) => {
                const total = device.data?.memory?.total;
                const share =
                  total && item.memory != null
                    ? (item.memory * 100) / total
                    : null;
                const detail = [
                  !single && device.name,
                  info.title !== item.name && item.name,
                  item.scope === "termux" || item.scope === "dsm-process"
                    ? item.description
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <tr key={serviceKey(device, item)}>
                    <th scope="row">
                      <span>{info.title}</span>
                      {detail && <small>{detail}</small>}
                    </th>
                    <td>
                      {cpuText(item.cpu)}
                      {item.cpu != null && (
                        <Meter value={item.cpu} kind="cpu" />
                      )}
                    </td>
                    <td>
                      {bytes(item.memory)}
                      {share != null && <Meter value={share} kind="memory" />}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      )}
      {pending && <p role="status">Lettura dei processi DSM…</p>}
      {waiting && <p role="status">Processi DSM in attesa di aggiornamento.</p>}
      {missing.length > 0 && (
        <p>
          Consumi non disponibili per {missing.map((d) => d.name).join(", ")}.
        </p>
      )}
      {!rows.length && !pending && !waiting && !missing.length && (
        <p>
          {query
            ? "Nessun servizio misurato corrisponde alla ricerca."
            : "Nessun dato di consumo disponibile."}
        </p>
      )}
      {onPageChange && (
        <Pagination
          total={rows.length}
          size={size}
          page={current}
          onChange={onPageChange}
        />
      )}
      {rows.length > 0 && (
        <details>
          <summary>Come leggere i consumi</summary>
          <p>
            Le barre indicano la quota di CPU e RAM del dispositivo. La CPU
            considera tutti i core. Sono inclusi solo i servizi con almeno una
            misura. N/D indica una lettura mancante.
          </p>
          {devices
            .filter((d, i) => devices.findIndex((x) => x.kind === d.kind) === i)
            .map((d) => (
              <p key={d.kind}>{sourceNote(d)}</p>
            ))}
        </details>
      )}
    </section>
  );
}
