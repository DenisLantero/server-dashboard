import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  TriangleAlert,
  Container,
  Activity as Pulse,
  Network,
  Cpu,
} from "lucide-react";
import type { EventKind, Fleet } from "@/lib/fleet/model";
import { deviceIssues } from "@/lib/fleet/health";
import { dateTime, deviceUrl, matches, time } from "./format";
import {
  EmptyResult,
  HostSelector,
  Pagination,
  SearchBox,
  Selector,
} from "./shared";

const kinds: Record<EventKind, string> = {
  connection: "Connessione",
  docker: "Docker",
  service: "Servizio",
  resource: "Risorse",
};
const icons = {
  connection: Network,
  docker: Container,
  service: Pulse,
  resource: Cpu,
};

export function Activity({ fleet }: { fleet: Fleet }) {
  const params = useSearchParams();
  const [host, setHost] = useState(params.get("host") ?? "");
  const [scope, setScope] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const devices = fleet.devices.filter((d) => !host || d.id === host);
  const names = new Map(devices.map((d) => [d.id, d.name]));
  const alerts = devices.flatMap((d) =>
    deviceIssues(d)
      .filter(
        (issue) =>
          (!scope || issue.kind === scope) &&
          matches(query, issue.text, d.name),
      )
      .map((issue) => ({ d, issue })),
  );
  const items = fleet.events.filter(
    (event) =>
      names.has(event.device) &&
      (!scope || scope === event.kind) &&
      matches(query, event.text, names.get(event.device) ?? ""),
  );
  const size = 20;
  const current = Math.max(
    0,
    Math.min(page, Math.ceil(items.length / size) - 1),
  );
  return (
    <>
      <div className="page-heading">
        <h1>Attività</h1>
        <p>Avvisi attivi e ultimi 200 eventi degli ultimi 7 giorni</p>
      </div>
      <div className="tools">
        <SearchBox
          label="Cerca negli eventi"
          value={query}
          onChange={(v) => {
            setQuery(v);
            setPage(0);
          }}
        />
        <HostSelector
          devices={fleet.devices}
          value={host}
          onChange={(v) => {
            setHost(v);
            setPage(0);
          }}
        />
        <Selector
          label="Categoria"
          value={scope}
          onChange={(v) => {
            setScope(v);
            setPage(0);
          }}
          options={{ "": "Tutte le categorie", ...kinds }}
        />
      </div>
      <section className="surface activity-list">
        <div className="panel-title">
          <h2>
            Da verificare <span>{alerts.length}</span>
          </h2>
        </div>
        {alerts.length ? (
          alerts.map(({ d, issue }) => (
            <Link
              key={d.id + issue.key}
              className="activity-row"
              href={
                issue.kind === "service"
                  ? "/?view=services&state=failed&host=" + d.id
                  : issue.kind === "docker"
                    ? "/?view=docker&host=" + d.id
                    : deviceUrl(d)
              }
            >
              <TriangleAlert className="warn" />
              <span>{issue.text}</span>
              <small>{d.name}</small>
              <ArrowUpRight />
            </Link>
          ))
        ) : (
          <p className="p-5 text-muted-foreground text-sm">
            Nessun avviso attivo per i filtri selezionati.
          </p>
        )}
      </section>
      <section className="surface activity-list">
        <div className="panel-title">
          <h2>Registro eventi</h2>
        </div>
        {items.length ? (
          items.slice(current * size, (current + 1) * size).map((event, i) => {
            const Icon = icons[event.kind];
            return (
              <div
                key={event.at + ":" + event.device + ":" + i}
                className="activity-row event"
              >
                <Icon className={event.warning ? "warn" : "soft"} />
                <div>
                  <span>{event.text}</span>
                  <small>{kinds[event.kind]}</small>
                </div>
                <small>{names.get(event.device)}</small>
                <time
                  title={time(event.at)}
                  dateTime={new Date(event.at).toISOString()}
                >
                  {dateTime(event.at)}
                </time>
              </div>
            );
          })
        ) : (
          <EmptyResult title="Nessun evento">
            Gli eventi appaiono quando cambia lo stato di un dispositivo o di un
            servizio.
          </EmptyResult>
        )}
        <Pagination
          total={items.length}
          size={size}
          page={current}
          onChange={setPage}
        />
      </section>
    </>
  );
}
