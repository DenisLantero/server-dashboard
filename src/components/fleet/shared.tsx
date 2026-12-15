import { cn } from "cn";
import { CircleAlert, Inbox, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyMedia,
} from "@/components/ui/empty";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Device } from "@/lib/fleet/model";
import { deviceStatus } from "./format";

export function Status({
  value,
  children,
}: {
  value: string;
  children: React.ReactNode;
}) {
  return (
    <span className="state" data-state={value}>
      <span aria-hidden="true" />
      {children}
    </span>
  );
}
export function DeviceState({ device }: { device: Device }) {
  return <Status value={device.status}>{deviceStatus[device.status]}</Status>;
}

export function EmptyResult({
  title = "Nessun risultato",
  children,
}: {
  title?: string;
  children?: React.ReactNode;
}) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Inbox />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>
          {children ?? "Prova un’altra ricerca o modifica i filtri."}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
export function Warning({ children }: { children: React.ReactNode }) {
  return (
    <Alert className="notice-warning">
      <CircleAlert />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

export function Meter({
  value,
  kind = "memory",
}: {
  value: number | null;
  kind?: "memory" | "disk" | "cpu";
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("meter", kind, value !== null && value >= 90 && "high")}
    >
      {value !== null && (
        <span style={{ width: Math.max(0, Math.min(100, value)) + "%" }} />
      )}
    </span>
  );
}

export function Segments<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      className="segments"
      size="sm"
      spacing={1}
      aria-label={label}
      value={value}
      onValueChange={(v) => {
        if (v) onChange(v as T);
      }}
    >
      {(Object.keys(items) as T[]).map((k) => (
        <ToggleGroupItem key={k} value={k}>
          {items[k]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function SearchBox({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <div className="list-search">
      <Search aria-hidden="true" />
      <Input
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Cancella ricerca"
          onClick={() => onChange("")}
        >
          <X />
        </Button>
      )}
    </div>
  );
}
export function Selector({
  value,
  onChange,
  label,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  options: Record<string, string>;
}) {
  return (
    <select
      className="selector"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {Object.entries(options).map(([v, name]) => (
        <option key={v} value={v}>
          {name}
        </option>
      ))}
    </select>
  );
}
export function HostSelector({
  devices,
  value,
  onChange,
}: {
  devices: Device[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <Selector
      label="Filtra dispositivo"
      value={value}
      onChange={onChange}
      options={{
        "": "Tutti i dispositivi",
        ...Object.fromEntries(devices.map((d) => [d.id, d.name])),
      }}
    />
  );
}
export function Pagination({
  total,
  page,
  size,
  onChange,
}: {
  total: number;
  page: number;
  size: number;
  onChange: (page: number) => void;
}) {
  if (total <= size) return null;
  return (
    <div className="paging">
      <span>
        {page * size + 1}–{Math.min(total, (page + 1) * size)} di {total}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={!page}
        onClick={() => onChange(page - 1)}
      >
        Precedente
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={total <= (page + 1) * size}
        onClick={() => onChange(page + 1)}
      >
        Successiva
      </Button>
    </div>
  );
}
