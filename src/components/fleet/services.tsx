import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  ArrowDownAZ,
  ArrowUpAZ,
  ChevronRight,
  Star,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Fleet, Service } from "@/lib/fleet/model";
import {
  allServices,
  deviceUrl,
  isActive,
  isCheck,
  matches,
  serviceScope,
  serviceState,
} from "./format";
import {
  EmptyResult,
  HostSelector,
  Pagination,
  SearchBox,
  Segments,
  Selector,
  Status,
  Warning,
} from "./shared";
import { DeviceGlyph } from "./artwork";
import { serviceInfo, serviceKey } from "./service-info";
import { ServiceReadings, ServiceUsage } from "./service-usage";

const preference = "serverspace:favorite-services";
function loadFavorites(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(preference) ?? "[]");
    if (Array.isArray(saved))
      return saved.filter((v): v is string => typeof v === "string");
  } catch {
    /* Storage is optional in private browsing. */
  }
  return [];
}

function status(item: Service, compact = false) {
  const tcp = item.scope === "tcp";
  return (
    <Status value={item.state}>
      {tcp && item.state === "running"
        ? "Raggiungibile"
        : tcp && item.state === "failed"
          ? "Non raggiungibile"
          : compact && isActive(item)
            ? "Attivo"
            : serviceState[item.state]}
    </Status>
  );
}

type Mode = "main" | "usage" | "starred" | "all";
export function Services({ fleet }: { fleet: Fleet }) {
  const params = useSearchParams();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [host, setHost] = useState(params.get("host") ?? "");
  const [filter, setFilter] = useState(params.get("state") ?? "all");
  const [scope, setScope] = useState(params.get("source") ?? "");
  const [mode, setMode] = useState<Mode>(
    params.get("list") === "usage"
      ? "usage"
      : filter !== "all" || scope || params.get("list") === "all"
        ? "all"
        : "main",
  );
  const [page, setPage] = useState(0);
  const [desc, setDesc] = useState<boolean | null>(null);
  const [favorites, setFavorites] = useState(loadFavorites);
  const [temporary, setTemporary] = useState(false);
  const searching = !!query.trim();
  const usage = mode === "usage";
  const full = !usage && (searching || mode === "all");
  function change(set: (s: string) => void) {
    return (value: string) => {
      set(value);
      setPage(0);
    };
  }
  function select(next: Mode) {
    setMode(next);
    setPage(0);
    setQuery("");
    setFilter("all");
    setScope("");
    setDesc(null);
  }
  function toggle(key: string) {
    const next = favorites.includes(key)
      ? favorites.filter((k) => k !== key)
      : [...favorites, key];
    setFavorites(next);
    try {
      localStorage.setItem(preference, JSON.stringify(next));
      setTemporary(false);
    } catch {
      setTemporary(true);
    }
  }
  const sources = fleet.devices.filter((d) => !host || host === d.id);
  const unavailable = sources.filter((d) => d.status === "offline");
  const entries = (usage ? [] : allServices(sources)).map(
    ({ device, item }) => {
      const key = serviceKey(device, item);
      return {
        device,
        item,
        key,
        info: serviceInfo(device, item),
        favorite: favorites.includes(key),
      };
    },
  );
  type Row = (typeof entries)[number];
  const rows = entries.filter(({ device, item, info, favorite }) => {
    if (!full) return mode === "starred" ? favorite : info.featured;
    if (scope === "checks" && !isCheck(item)) return false;
    if (scope === "services" && isCheck(item)) return false;
    if (
      scope &&
      scope !== "checks" &&
      scope !== "services" &&
      item.scope !== scope
    )
      return false;
    return matches(
      query,
      item.name,
      item.description,
      info.title,
      info.purpose,
      info.label,
      device.name,
    );
  });
  const active = rows.filter(({ item }) => isActive(item)).length;
  const failed = rows.filter(({ item }) => item.state === "failed").length;
  const priority = ({ item, favorite }: Row) =>
    item.state === "failed"
      ? 0
      : favorite
        ? 1
        : isCheck(item)
          ? 2
          : isActive(item)
            ? 3
            : 4;
  const filtered = rows
    .filter(
      ({ item }) =>
        !full ||
        filter === "all" ||
        (filter === "running"
          ? isActive(item)
          : filter === "executing"
            ? item.state === "running"
            : filter === item.state),
    )
    .sort(
      (a, b) =>
        (desc === null ? priority(a) - priority(b) : 0) ||
        (full
          ? a.item.name.localeCompare(b.item.name)
          : a.info.title.localeCompare(b.info.title)) * (desc ? -1 : 1),
    );
  const size = 25;
  const current = Math.max(
    0,
    Math.min(page, Math.ceil(filtered.length / size) - 1),
  );
  const groups = sources
    .map((device) => {
      const items = filtered.filter((row) => row.device.id === device.id);
      return {
        device,
        items,
        failed: items.filter((row) => row.item.state === "failed").length,
      };
    })
    .filter((group) => group.items.length)
    .sort((a, b) => b.failed - a.failed);
  function star(row: Row) {
    const label =
      (row.favorite ? "Rimuovi dai preferiti" : "Aggiungi ai preferiti") +
      " · " +
      row.info.title +
      " · " +
      row.device.name;
    return (
      <Button
        className="star-service"
        variant="ghost"
        size="icon"
        aria-label={label}
        aria-pressed={row.favorite}
        title={label}
        onClick={() => toggle(row.key)}
      >
        <Star
          aria-hidden="true"
          fill={row.favorite ? "currentColor" : "none"}
        />
      </Button>
    );
  }
  const headline =
    filter !== "all" && full
      ? filtered.length + " risultati"
      : active + " attivi · " + failed + " in errore";
  const noRows = !filtered.length && (
    <EmptyResult
      title={
        !full && mode === "starred"
          ? "Nessun preferito"
          : !full
            ? "Nessun servizio in evidenza"
            : "Nessun risultato"
      }
    >
      {host && !sources.length
        ? "Il dispositivo selezionato non è configurato. Scegli un altro dispositivo."
        : full
          ? "Modifica la ricerca o scegli un altro filtro."
          : mode === "starred"
            ? "Tocca la stella accanto a un servizio per ritrovarlo qui."
            : "Apri Tutti per consultare i servizi di sistema e i processi."}
    </EmptyResult>
  );
  return (
    <>
      <div className="page-heading">
        <h1>Servizi</h1>
        <p>
          {usage ? "Utilizzo di CPU e RAM" : headline}
          {full && filter === "all" && " · " + rows.length + " rilevati"}
        </p>
      </div>
      {!!unavailable.length && (
        <Warning>
          Servizi non disponibili per{" "}
          {unavailable.map((d) => d.name).join(", ")}.
        </Warning>
      )}
      {temporary && (
        <Warning>
          Il browser conserva i preferiti solo fino alla chiusura di questa
          pagina.
        </Warning>
      )}
      <div className="service-options">
        <Segments<Mode>
          label="Elenco servizi"
          value={full ? "all" : mode}
          items={{
            main: "Principali",
            usage: "Consumi",
            starred: "Preferiti",
            all: "Tutti",
          }}
          onChange={select}
        />
        <div className="tools">
          <SearchBox
            value={query}
            onChange={change(setQuery)}
            label={usage ? "Cerca servizi o processi" : "Cerca servizi o porte"}
          />
          <HostSelector
            devices={fleet.devices}
            value={host}
            onChange={change(setHost)}
          />
          {full && (
            <>
              <Selector
                value={scope}
                onChange={change(setScope)}
                label="Origine"
                options={{
                  "": "Tutte le origini",
                  services: "Solo servizi",
                  checks: "Controlli",
                  ...serviceScope,
                }}
              />
              <Selector
                value={filter}
                onChange={change(setFilter)}
                label="Stato"
                options={{
                  all: "Tutti gli stati",
                  running: "Attivi",
                  executing: "In esecuzione",
                  failed: "In errore",
                  inactive: "Inattivi",
                  pending: "In transizione",
                  unknown: "N/D",
                }}
              />
              <Button
                variant="outline"
                aria-label="Ordina servizi per nome"
                title="Ordina per nome"
                size="icon"
                onClick={() => {
                  setPage(0);
                  setDesc(desc === null ? false : !desc);
                }}
              >
                {desc ? <ArrowUpAZ /> : <ArrowDownAZ />}
              </Button>
            </>
          )}
        </div>
      </div>
      {usage ? (
        <ServiceUsage
          devices={sources}
          query={query}
          page={page}
          onPageChange={setPage}
          initialMetric={params.get("sort")}
          initialAscending={params.get("dir") === "asc"}
        />
      ) : !full ? (
        <>
          {noRows}
          {groups.map(({ device, items, failed }) => (
            <section
              className="surface service-group"
              key={device.id}
              aria-label={device.name}
            >
              <div className="service-device">
                <Link href={deviceUrl(device)}>
                  <DeviceGlyph device={device} />
                  {device.name}
                  <ChevronRight aria-hidden="true" />
                </Link>
                {failed > 0 && (
                  <span className="danger">{failed} in errore</span>
                )}
              </div>
              {items.map((row) => (
                <div className="featured-service" key={row.key}>
                  <div>
                    <h3>{row.info.title}</h3>
                    <p>{row.info.purpose}</p>
                    <ServiceReadings item={row.item} />
                  </div>
                  {status(row.item, true)}
                  {star(row)}
                </div>
              ))}
            </section>
          ))}
          {mode === "main" && (
            <p className="footnote">
              Qui trovi app, controlli di rete ed errori.{" "}
              <button
                className="more-link"
                type="button"
                onClick={() => select("all")}
              >
                Mostra tutti i servizi ({entries.length})
              </button>
            </p>
          )}
        </>
      ) : (
        <>
          <section className="surface services" aria-label="Elenco completo">
            <div className="service-row columns" aria-hidden="true">
              <span>Servizio</span>
              <span>Dispositivo</span>
              <span>Origine</span>
              <span>Stato</span>
            </div>
            {filtered.slice(current * size, (current + 1) * size).map((row) => {
              const { device, item, key, info } = row;
              return (
                <div className="service-row" key={key}>
                  <div className="item-id">
                    <h3>{info.title}</h3>
                    <small>{info.purpose}</small>
                    {info.technical && (
                      <small className="service-technical">
                        {info.technical}
                      </small>
                    )}
                    <ServiceReadings item={item} />
                  </div>
                  <Link className="device-link" href={deviceUrl(device)}>
                    {device.name}
                    <ArrowUpRight />
                  </Link>
                  <span className="scope">{info.label}</span>
                  {status(item)}
                  {star(row)}
                </div>
              );
            })}
            {noRows}
            <Pagination
              total={filtered.length}
              size={size}
              page={current}
              onChange={setPage}
            />
          </section>
          <p className="footnote">
            Un servizio inattivo può avviarsi solo quando serve. I controlli TCP
            verificano se la porta risponde.
          </p>
        </>
      )}
    </>
  );
}
