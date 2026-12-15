import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "cn";
import {
  LayoutDashboard,
  Gamepad2,
  Container,
  Layers3,
  History,
  Search,
  LogOut,
  ArrowUpRight,
  CornerDownLeft,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Fleet } from "@/lib/fleet/model";
import type { DashboardController } from "@/hooks/use-dashboard";
import { PhoneAccess } from "./phone-access";
import { serviceInfo } from "./service-info";
import { Brand, DeviceGlyph } from "./artwork";
import {
  allContainers,
  allServices,
  deviceUrl,
  dockerUrl,
  matches,
} from "./format";

const pages = [
  { id: "overview", name: "Panoramica", icon: LayoutDashboard, href: "/" },
  { id: "docker", name: "Docker", icon: Container, href: "/?view=docker" },
  { id: "services", name: "Servizi", icon: Layers3, href: "/?view=services" },
  { id: "games", name: "Giochi", icon: Gamepad2, href: "/?view=games" },
  { id: "activity", name: "Attività", icon: History, href: "/?view=activity" },
];
type Result = { name: string; detail: string; href: string };
function results(fleet: Fleet | undefined, query: string) {
  const found: Result[] = pages
    .filter((page) => matches(query, page.name))
    .map((p) => ({ name: p.name, detail: "Sezioni", href: p.href }));
  if (!fleet) return found;
  for (const d of fleet.devices) {
    if (matches(query, d.name, d.address, d.data?.os ?? ""))
      found.push({ name: d.name, detail: d.address, href: deviceUrl(d) });
  }
  if (!query.trim()) return found;
  for (const { item, device } of allContainers(fleet.devices)) {
    if (
      matches(
        query,
        item.name,
        item.image,
        device.name,
        item.project,
        item.ports,
      )
    )
      found.push({
        name: item.name,
        detail: device.name + " · Docker",
        href: dockerUrl(device, item),
      });
  }
  for (const { item, device } of allServices(fleet.devices)) {
    const info = serviceInfo(device, item);
    if (
      matches(
        query,
        item.name,
        item.description,
        device.name,
        info.title,
        info.purpose,
      )
    )
      found.push({
        name: info.title,
        detail:
          device.name +
          " · " +
          (item.name === info.title ? "Servizio" : item.name),
        href:
          "/?view=services&host=" +
          device.id +
          "&q=" +
          encodeURIComponent(item.name),
      });
  }
  return found.slice(0, 40);
}

function Finder({
  fleet,
  close,
  canLeave,
}: {
  fleet?: Fleet;
  close: () => void;
  canLeave: () => boolean;
}) {
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const items = useMemo(() => results(fleet, query), [fleet, query]);
  const router = useRouter();
  const index = Math.max(0, Math.min(items.length - 1, highlight));
  function go(item: Result) {
    if (!canLeave()) return;
    close();
    router.push(item.href);
  }
  useEffect(() => {
    document
      .getElementById("match-" + index)
      ?.scrollIntoView({ block: "nearest" });
  }, [index]);
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogContent className="finder" showCloseButton={false}>
        <DialogHeader className="sr-only">
          <DialogTitle>Ricerca globale</DialogTitle>
          <DialogDescription>
            Usa le frecce per selezionare e Invio per aprire.
          </DialogDescription>
        </DialogHeader>
        <div className="finder-input">
          <Search />
          <Input
            placeholder="Cerca dispositivi, container e servizi"
            role="combobox"
            aria-expanded="true"
            aria-controls="search-matches"
            aria-activedescendant={items.length ? "match-" + index : undefined}
            aria-label="Ricerca globale"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlight(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && items[index]) {
                event.preventDefault();
                go(items[index]);
              }
              if (
                (event.key === "ArrowUp" || event.key === "ArrowDown") &&
                items.length
              ) {
                event.preventDefault();
                setHighlight(
                  (index +
                    (event.key === "ArrowDown" ? 1 : -1) +
                    items.length) %
                    items.length,
                );
              }
            }}
          />
          <Button size="sm" variant="ghost" onClick={close}>
            Esc
          </Button>
        </div>
        <div
          className="results"
          role="listbox"
          aria-label="Risultati"
          id="search-matches"
        >
          {items.length ? (
            items.map((item, i) => (
              <button
                tabIndex={-1}
                role="option"
                aria-selected={i === index}
                key={item.href + i}
                id={"match-" + i}
                onClick={() => go(item)}
                onPointerMove={() => setHighlight(i)}
              >
                <span className="truncate">{item.name}</span>
                <small>{item.detail}</small>
                {i === index ? <CornerDownLeft /> : <ArrowUpRight />}
              </button>
            ))
          ) : (
            <p className="p-5 text-sm text-muted-foreground">
              Nessun risultato.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function Navigation({
  view,
  device,
  fleet,
  dashboard,
}: {
  view: string;
  device: string | null;
  fleet?: Fleet;
  dashboard: DashboardController;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const guard = (e: React.MouseEvent) => {
    if (!dashboard.canLeave()) e.preventDefault();
  };
  return (
    <>
      <aside className="rail">
        <Link
          href="/"
          className="brand-link"
          aria-label="Serverspace, panoramica"
          onClick={guard}
        >
          <Brand />
        </Link>
        <button
          className="rail-search"
          onClick={() => setOpen(true)}
          aria-label="Cerca in Serverspace"
          aria-keyshortcuts="Control+k Meta+k"
        >
          <Search />
          <span>Cerca</span>
          <kbd aria-hidden="true" data-keys="Ctrl K" />
        </button>
        <nav className="primary-nav" aria-label="Sezioni">
          {pages.map(({ id, name, href, icon: Icon }) => (
            <Link
              key={id}
              href={href}
              onClick={guard}
              aria-current={id === view && !device ? "page" : undefined}
              className={cn("nav-item", id === view && !device && "current")}
            >
              <Icon aria-hidden="true" />
              <span>{name}</span>
            </Link>
          ))}
        </nav>
        <div className="device-nav">
          <div className="nav-caption">Dispositivi</div>
          {fleet?.devices.map((d) => (
            <Link
              href={deviceUrl(d)}
              key={d.id}
              aria-current={device === d.id ? "page" : undefined}
              className={cn("nav-item", device === d.id && "current")}
              onClick={guard}
            >
              <DeviceGlyph device={d} />
              <span className="truncate">{d.name}</span>
              <span className="indicator" data-state={d.status} />
            </Link>
          ))}
        </div>
        <div className="rail-bottom">
          <PhoneAccess />
          <Button
            variant="ghost"
            onClick={() => void dashboard.logout()}
            aria-label="Esci"
          >
            <LogOut data-icon="inline-start" />
            <span>Esci</span>
          </Button>
        </div>
      </aside>
      {open && (
        <Finder
          close={() => setOpen(false)}
          fleet={fleet}
          canLeave={dashboard.canLeave}
        />
      )}
    </>
  );
}
