"use client";

import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { cn } from "cn";
import {
  Bell,
  Pause,
  Play,
  RefreshCw,
  Network,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Feedback } from "@/components/dashboard/dashboard-shared";
import { ServerDetail } from "@/components/dashboard/server-detail";
import { ServerOverview } from "@/components/dashboard/server-overview";
import { useFleet, type FleetController } from "@/hooks/use-fleet";
import type { DashboardController } from "@/hooks/use-dashboard";
import type { Device } from "@/lib/fleet/model";
import { deviceIssues } from "@/lib/fleet/health";
import { time } from "./format";
import { Navigation } from "./navigation";
import { Overview } from "./overview";
import { DeviceDetails } from "./device";
import { Docker } from "./docker";
import { Services } from "./services";
import { Activity } from "./activity";
import { Warning, EmptyResult } from "./shared";

type Props = { dashboard: DashboardController; serverId?: string };
function Loading() {
  return (
    <div className="flex flex-col gap-5" role="status">
      <span className="sr-only">Caricamento…</span>
      <Skeleton className="w-52 h-9" />
      <Skeleton className="h-72" />
      <Skeleton className="h-56" />
    </div>
  );
}

function GameView({
  dashboard,
  serverId,
  host,
}: Props & { host: string | null }) {
  if (!dashboard.gamesLoaded)
    return dashboard.connectionError ? null : <Loading />;
  const server = dashboard.servers.find((s) => s.id === serverId);
  const source = serverId?.includes("~") ? serverId.split("~")[0] : "";
  const missing = dashboard.unavailable.includes(source)
    ? "Server non disponibile"
    : "Server non trovato";
  return (
    <div className="games">
      {dashboard.warnings.map((value, i) => (
        <Warning key={value + i}>{value}</Warning>
      ))}
      {!serverId ? (
        <ServerOverview dashboard={dashboard} host={host} />
      ) : server ? (
        <ServerDetail server={server} dashboard={dashboard} />
      ) : (
        <div className="py-12">
          <h1>{missing}</h1>
          <Link href="/?view=games" className="more-link mt-5">
            Tutti i server
          </Link>
        </div>
      )}
    </div>
  );
}

function FleetView({
  view,
  device,
  ctl,
  expire,
}: {
  view: string;
  device?: Device;
  ctl: FleetController;
  expire: () => void;
}) {
  const { fleet, error } = ctl;
  if (!fleet) return error ? null : <Loading />;
  switch (view) {
    case "device":
      return device ? (
        <DeviceDetails device={device} controller={ctl} />
      ) : (
        <EmptyResult title="Dispositivo non trovato">
          <Link href="/">Torna alla panoramica</Link>
        </EmptyResult>
      );
    case "services":
      return <Services fleet={fleet} />;
    case "docker":
      return <Docker fleet={fleet} controller={ctl} expire={expire} />;
    case "activity":
      return <Activity fleet={fleet} />;
    default:
      return <Overview fleet={fleet} controller={ctl} />;
  }
}

export function Workspace({ dashboard, serverId }: Props) {
  const params = useSearchParams();
  const deviceId = serverId ? null : params.get("device");
  const view = serverId
    ? "games"
    : deviceId
      ? "device"
      : (params.get("view") ?? "overview");
  const ctl = useFleet(dashboard.expire, view === "services" ? "*" : deviceId);
  const { fleet, error, paused, busy } = ctl;
  const device = fleet?.devices.find((d) => d.id === deviceId);
  const issues = fleet?.devices.flatMap(deviceIssues).length ?? 0;
  const key = params.toString();
  const disconnected = dashboard.connectionError || !!error;
  const names: Record<string, string> = {
    games: "Giochi",
    services: "Servizi",
    docker: "Docker",
    activity: "Attività",
    overview: "Panoramica",
    device: "Dispositivi",
  };
  return (
    <div className="shell">
      <a className="skip" href="#main">
        Vai al contenuto
      </a>
      <Navigation
        dashboard={dashboard}
        fleet={fleet}
        device={deviceId}
        view={view}
      />
      <div className="work-area">
        <header className="toolbar">
          <span className="location">
            <Network /> Rete locale <ChevronRight />{" "}
            <span>{device?.name ?? names[view] ?? "Panoramica"}</span>
          </span>
          <div className="toolbar-buttons">
            <span
              className={cn(
                "live",
                disconnected && "stale",
                paused && "paused",
              )}
            >
              <i />
              {disconnected
                ? "Dati non aggiornati"
                : paused
                  ? "In pausa"
                  : fleet
                    ? "In diretta"
                    : "Connessione…"}
              {fleet && (
                <time dateTime={new Date(fleet.at).toISOString()}>
                  {time(fleet.at)}
                </time>
              )}
            </span>
            <Button
              size="icon"
              variant="ghost"
              aria-label={
                paused
                  ? "Riprendi aggiornamenti"
                  : "Pausa aggiornamenti metriche"
              }
              title={paused ? "Riprendi" : "Pausa metriche"}
              onClick={ctl.togglePause}
            >
              {paused ? <Play /> : <Pause />}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Aggiorna dati"
              title="Aggiorna dati"
              disabled={busy}
              onClick={() => {
                ctl.refresh();
                void dashboard.refresh();
              }}
            >
              <RefreshCw className={cn(busy && "animate-spin")} />
            </Button>
            <Button asChild size="icon" variant="ghost">
              <Link
                href="/?view=activity"
                className="bell"
                aria-label={"Avvisi attivi: " + issues}
                title={issues + " avvisi attivi"}
                onClick={(e) => {
                  if (!dashboard.canLeave()) e.preventDefault();
                }}
              >
                <Bell />
                {issues > 0 && <span>{issues > 99 ? "99+" : issues}</span>}
              </Link>
            </Button>
          </div>
        </header>
        <main id="main" className="main-content" tabIndex={-1}>
          {disconnected && (
            <Warning>
              <div className="flex flex-wrap gap-3 justify-between items-center">
                {error ||
                  "Connessione non disponibile. Gli stati potrebbero non essere aggiornati."}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void dashboard.refresh();
                    ctl.refresh();
                  }}
                >
                  Riprova
                </Button>
              </div>
            </Warning>
          )}
          {fleet?.historyError && (
            <Warning>
              Storico non disponibile. Verifica spazio e permessi della cartella
              dati.
            </Warning>
          )}
          {dashboard.notice && !dashboard.notice.id && (
            <Feedback
              notice={dashboard.notice}
              dismiss={() => dashboard.setNotice(null)}
            />
          )}
          {view === "games" ? (
            <GameView
              dashboard={dashboard}
              serverId={serverId}
              host={params.get("host")}
            />
          ) : (
            <FleetView
              key={key}
              view={view}
              ctl={ctl}
              device={device}
              expire={dashboard.expire}
            />
          )}
        </main>
      </div>
    </div>
  );
}
