import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, ArrowDownAZ, ArrowUpAZ } from "lucide-react";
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
  Selector,
  Status,
  Warning,
} from "./shared";

export function Services({ fleet }: { fleet: Fleet }) {
  const params = useSearchParams();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [host, setHost] = useState(params.get("host") ?? "");
  const [filter, setFilter] = useState(params.get("state") ?? "all");
  const [scope, setScope] = useState(params.get("source") ?? "");
  const [page, setPage] = useState(0);
  const [desc, setDesc] = useState<boolean | null>(null);
  function change(set: (s: string) => void) {
    return (value: string) => {
      set(value);
      setPage(0);
    };
  }
  const sources = fleet.devices.filter((d) => !host || host === d.id);
  const unavailable = sources.filter((d) => d.status === "offline");
  const rows = allServices(sources).filter(({ item, device }) => {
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
      device.name,
      serviceScope[item.scope],
    );
  });
  const active = rows.filter(({ item }) => isActive(item)).length;
  const failed = rows.filter(({ item }) => item.state === "failed").length;
  const priority = (s: Service) =>
    s.state === "failed" ? 0 : s.scope === "tcp" ? 1 : isActive(s) ? 2 : 3;
  const filtered = rows
    .filter(
      ({ item }) =>
        filter === "all" ||
        (filter === "running"
          ? isActive(item)
          : filter === "executing"
            ? item.state === "running"
            : item.state === filter),
    )
    .sort(
      (a, b) =>
        (desc === null ? priority(a.item) - priority(b.item) : 0) ||
        a.item.name.localeCompare(b.item.name) * (desc ? -1 : 1),
    );
  const size = 25;
  const current = Math.max(
    0,
    Math.min(page, Math.ceil(filtered.length / size) - 1),
  );
  const showHost = fleet.devices.some((d) => d.id === host);
  return (
    <>
      <div className="page-heading">
        <h1>Servizi</h1>
        <p>
          {active} attivi · {failed} in errore · {rows.length} rilevati
        </p>
      </div>
      {!!unavailable.length && (
        <Warning>
          Servizi non disponibili per{" "}
          {unavailable.map((d) => d.name).join(", ")}.
        </Warning>
      )}
      <div className="tools">
        <SearchBox
          value={query}
          onChange={change(setQuery)}
          label="Cerca servizi o porte"
        />
        <HostSelector
          devices={fleet.devices}
          value={host}
          onChange={change(setHost)}
        />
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
      </div>
      <section className="surface services" aria-label="Elenco servizi">
        <div className="service-row columns" aria-hidden="true">
          <span>Servizio</span>
          <span>Dispositivo</span>
          <span>Origine</span>
          <span>Stato</span>
        </div>
        {filtered.length > 0 ? (
          filtered
            .slice(current * size, (current + 1) * size)
            .map(({ device, item }, i) => (
              <div
                className="service-row"
                key={device.id + ":" + item.scope + ":" + item.name + i}
              >
                <div className="item-id">
                  <h3>{item.name}</h3>
                  {item.description && <small>{item.description}</small>}
                </div>
                <Link className="device-link" href={deviceUrl(device)}>
                  {device.name}
                  <ArrowUpRight />
                </Link>
                <span className="scope">{serviceScope[item.scope]}</span>
                <Status value={item.state}>
                  {item.scope === "tcp" && item.state === "running"
                    ? "Raggiungibile"
                    : item.scope === "tcp" && item.state === "failed"
                      ? "Non raggiungibile"
                      : serviceState[item.state]}
                </Status>
              </div>
            ))
        ) : (
          <EmptyResult>
            {host && !showHost
              ? "Il dispositivo selezionato non è configurato. Scegli un altro dispositivo."
              : "Modifica la ricerca o scegli un altro filtro."}
          </EmptyResult>
        )}
        <Pagination
          total={filtered.length}
          size={size}
          page={current}
          onChange={setPage}
        />
      </section>
      <p className="footnote">
        Le unità systemd, i processi Termux e i pacchetti DSM sono in sola
        lettura. I controlli TCP verificano se la porta risponde.
      </p>
    </>
  );
}
