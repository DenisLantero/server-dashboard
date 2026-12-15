import { useState, useEffect } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCw,
  Square,
  Box,
  LoaderCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { ServerLogViewer } from "@/components/dashboard/server-log-viewer";
import { Feedback } from "@/components/dashboard/dashboard-shared";
import type { Notice } from "@/hooks/use-dashboard";
import type { FleetController } from "@/hooks/use-fleet";
import { api, RequestError } from "@/lib/api-client";
import {
  allowedActions,
  containerActions,
  type Device,
  type Container,
  type ContainerAction,
  type Fleet,
} from "@/lib/fleet/model";
import {
  allContainers,
  dockerUrl,
  dockerState,
  isRunning,
  matches,
  percentText,
  bytes,
  deviceUrl,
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

const icons = {
  start: Play,
  stop: Square,
  restart: RotateCw,
  pause: Pause,
  unpause: Play,
};
const messages = {
  start: "Il container verrà avviato con la configurazione esistente.",
  stop: "Il servizio si fermerà e le connessioni attive verranno interrotte.",
  pause: "I processi resteranno sospesi fino alla ripresa manuale.",
  unpause: "I processi sospesi riprenderanno l’esecuzione.",
  restart: "Il servizio verrà interrotto per il tempo necessario al riavvio.",
};

function ContainerStatus({ item }: { item: Container }) {
  return (
    <div>
      <Status value={item.state}>{dockerState[item.state]}</Status>
      {item.health && item.state === "running" && (
        <small className={item.health === "unhealthy" ? "danger" : ""}>
          {item.health === "healthy"
            ? "Integro"
            : item.health === "unhealthy"
              ? "Controllo fallito"
              : "In avvio"}
        </small>
      )}
    </div>
  );
}
type Context = {
  fleet: Fleet;
  controller: FleetController;
  expire: () => void;
};
function ContainerDetails({
  device,
  item,
  controller,
  expire,
}: Pick<Context, "controller" | "expire"> & {
  device: Device;
  item: Container;
}) {
  const [confirm, setConfirm] = useState<{
    action: ContainerAction;
    state: Container["state"];
  } | null>(null);
  const [pending, setPending] = useState<ContainerAction | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const disabled =
    !!controller.error ||
    controller.paused ||
    !!pending ||
    device.docker !== "manage" ||
    !!device.data?.dockerError ||
    device.status !== "online" ||
    controller.fleet!.at - (device.updated ?? 0) > 45000;
  const stale = confirm && confirm.state !== item.state;
  useEffect(() => {
    if (notice && !notice.error) {
      const timeout = setTimeout(() => setNotice(null), 6000);
      return () => clearTimeout(timeout);
    }
  }, [notice]);
  async function perform() {
    if (!confirm || disabled || stale) return;
    const { action, state } = confirm;
    setConfirm(null);
    setPending(action);
    setNotice(null);
    try {
      const data = await api<{ state: Container["state"] }>(
        "/api/docker/action",
        { device: device.id, container: item.id, action, state },
      );
      setNotice({
        error: false,
        text: "Stato confermato · " + dockerState[data.state],
      });
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) expire();
      else
        setNotice({
          error: true,
          text:
            error instanceof RequestError
              ? error.message
              : "Esito non confermato. Aggiorna lo stato prima di riprovare.",
        });
    } finally {
      setPending(null);
      controller.refresh();
    }
  }
  const metrics = [
    ["CPU", percentText(item.cpu)],
    ["RAM", bytes(item.memory)],
    ["Limite RAM", bytes(item.memoryLimit)],
    [
      "Rete in / out",
      item.rx == null ? "N/D" : bytes(item.rx) + " / " + bytes(item.tx),
    ],
  ];
  return (
    <>
      <Link href="/?view=docker" className="back">
        <ArrowLeft /> Container
      </Link>
      <div className="workload-heading">
        <div className="min-w-0">
          <h1>{item.name}</h1>
          <p>
            <Link className="device-link" href={deviceUrl(device)}>
              {device.name}
            </Link>{" "}
            · {item.image}
          </p>
        </div>
        <ContainerStatus item={item} />
      </div>
      <section className="surface device-stats">
        <dl>
          {metrics.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="break-all">
          <span>ID · {item.id.slice(0, 12)}</span>
          {item.project && <span>Compose · {item.project}</span>}
          <span>{item.status}</span>
        </p>
        {item.ports && <p className="break-all">Porte · {item.ports}</p>}
      </section>
      <div className="flex flex-wrap gap-2 items-center">
        {device.docker === "manage" ? (
          allowedActions(item.state).length ? (
            allowedActions(item.state).map((action) => {
              const Icon = icons[action];
              return (
                <Button
                  key={action}
                  size="lg"
                  variant={
                    action === "stop"
                      ? "destructive"
                      : action === "start"
                        ? "default"
                        : "outline"
                  }
                  disabled={disabled}
                  onClick={() => setConfirm({ action, state: item.state })}
                >
                  {pending === action ? (
                    <LoaderCircle
                      className="animate-spin"
                      data-icon="inline-start"
                    />
                  ) : (
                    <Icon data-icon="inline-start" />
                  )}
                  {pending === action ? "In corso…" : containerActions[action]}
                </Button>
              );
            })
          ) : (
            <small>Nessuna azione disponibile in questo stato.</small>
          )
        ) : (
          <small>Docker in sola lettura su questo dispositivo.</small>
        )}
        {controller.paused && (
          <small>Riprendi gli aggiornamenti per abilitare i comandi.</small>
        )}
        {notice && <Feedback notice={notice} dismiss={() => setNotice(null)} />}
      </div>
      <section className="surface log-panel">
        <h2>Log del container</h2>
        <ServerLogViewer
          serverName={item.name}
          serverId={item.id}
          device={device.id}
          onExpired={expire}
        />
      </section>
      <AlertDialog
        open={!!confirm}
        onOpenChange={(v) => {
          if (!v) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-all">
              {confirm && containerActions[confirm.action]} {item.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Dispositivo · {device.name}
              <br />
              {stale
                ? "Stato cambiato. Annulla e controlla i dati."
                : confirm && messages[confirm.action]}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              disabled={disabled || !!stale}
              onClick={() => void perform()}
            >
              Conferma
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function Docker({ fleet, controller, expire }: Context) {
  const params = useSearchParams();
  const id = params.get("container");
  const [host, setHost] = useState(params.get("host") ?? "");
  const [filter, setFilter] = useState(params.get("state") ?? "all");
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [order, setOrder] = useState("state");
  const [page, setPage] = useState(0);
  const devices = fleet.devices.filter((d) => d.docker !== "off");
  const selected = devices.filter((d) => !host || d.id === host);
  const items = allContainers(selected);
  if (id) {
    const row = items.find((r) => r.item.id === id && r.device.id === host);
    if (!row)
      return (
        <>
          <Link className="back" href="/?view=docker">
            <ArrowLeft /> Docker
          </Link>
          <EmptyResult title="Container non disponibile">
            Verifica la connessione al dispositivo e lo stato di Docker.
          </EmptyResult>
        </>
      );
    return (
      <ContainerDetails
        device={row.device}
        item={row.item}
        controller={controller}
        expire={expire}
      />
    );
  }
  const count = items.filter(({ item }) => isRunning(item)).length;
  const filtered = items.filter(
    ({ device, item }) =>
      (filter === "all" ||
        filter === item.state ||
        (filter === "unhealthy" && item.health === "unhealthy")) &&
      matches(
        query,
        device.name,
        item.name,
        item.id,
        item.image,
        item.ports,
        item.project,
      ),
  );
  filtered.sort(({ item: a }, { item: b }) => {
    if (order === "cpu" || order === "memory")
      return (
        (b[order] ?? -1) - (a[order] ?? -1) || a.name.localeCompare(b.name)
      );
    if (order === "state" && a.state !== b.state)
      return (
        Number(isRunning(b)) - Number(isRunning(a)) ||
        a.state.localeCompare(b.state)
      );
    return a.name.localeCompare(b.name);
  });
  const size = 20;
  const current = Math.max(
    0,
    Math.min(page, Math.ceil(filtered.length / size) - 1),
  );
  function change(set: (s: string) => void) {
    return (v: string) => {
      set(v);
      setPage(0);
    };
  }
  return (
    <>
      <div className="page-heading">
        <h1>Docker</h1>
        <p>
          {count} in esecuzione · {items.length} container · {devices.length}{" "}
          dispositiv{devices.length === 1 ? "o" : "i"} configurat
          {devices.length === 1 ? "o" : "i"}
        </p>
      </div>
      {selected
        .filter((d) => d.status === "offline" || d.data?.dockerError)
        .map((d) => (
          <Warning key={d.id}>
            {d.name} · Docker non raggiungibile. Verifica il motore e i
            permessi.
          </Warning>
        ))}
      {devices.length ? (
        <>
          <div className="tools">
            <SearchBox
              label="Cerca container, porte o progetti"
              value={query}
              onChange={change(setQuery)}
            />
            <HostSelector
              devices={devices}
              value={host}
              onChange={change(setHost)}
            />
            <Selector
              label="Stato"
              value={filter}
              onChange={change(setFilter)}
              options={{
                all: "Tutti gli stati",
                ...dockerState,
                unhealthy: "Controllo fallito",
              }}
            />
            <Selector
              label="Ordina per"
              value={order}
              onChange={change(setOrder)}
              options={{
                state: "Prima gli attivi",
                name: "Nome A–Z",
                cpu: "CPU più alta",
                memory: "RAM più alta",
              }}
            />
          </div>
          <section className="surface containers" aria-label="Elenco container">
            <div className="container-row columns" aria-hidden="true">
              <span>Container</span>
              <span>Dispositivo</span>
              <span>Stato</span>
              <span>CPU</span>
              <span>RAM</span>
              <span>Porte</span>
            </div>
            {filtered.length ? (
              filtered
                .slice(current * size, (current + 1) * size)
                .map(({ device, item }) => (
                  <Link
                    className="container-row"
                    key={device.id + item.id}
                    href={dockerUrl(device, item)}
                  >
                    <div className="item-id">
                      <Box />
                      <div>
                        <h3>{item.name}</h3>
                        <small>{item.image}</small>
                      </div>
                    </div>
                    <div className="container-host">
                      {device.name}
                      {item.project && <small>{item.project}</small>}
                    </div>
                    <ContainerStatus item={item} />
                    <div className="container-cpu">
                      <span className="mobile-label">CPU </span>
                      {percentText(item.cpu)}
                    </div>
                    <div className="container-ram">
                      <span className="mobile-label">RAM </span>
                      {bytes(item.memory)}
                    </div>
                    <small className="port-list" title={item.ports}>
                      {item.ports || "Nessuna"}
                    </small>
                    <ChevronRight className="row-chevron" />
                  </Link>
                ))
            ) : (
              <EmptyResult
                title={
                  items.length
                    ? "Nessun risultato"
                    : "Nessun container rilevato"
                }
              />
            )}
            <Pagination
              page={current}
              total={filtered.length}
              size={size}
              onChange={setPage}
            />
          </section>
          <p className="footnote">
            Apri un container per leggere i log e gestirlo. Docker calcola la
            CPU per core. Il totale può superare il 100%.
          </p>
        </>
      ) : (
        <EmptyResult title="Docker non configurato">
          Imposta docker su “read” o “manage” per un dispositivo in hosts.json.
        </EmptyResult>
      )}
    </>
  );
}
