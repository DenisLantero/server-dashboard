"use client";

import { useId, useState } from "react";
import { Download, ChartNoAxesCombined } from "lucide-react";
import { cn } from "cn";
import { androidClient, saveAndroidCsv } from "./android";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyMedia,
  EmptyDescription,
} from "@/components/ui/empty";
import type { FleetController } from "@/hooks/use-fleet";
import {
  ranges,
  type Device,
  type Sample,
  type Range,
} from "@/lib/fleet/model";
import { dateTime, percentText, time, bytes } from "./format";
import { Segments } from "./shared";

const durations: Record<Range, string> = {
  "15m": "15m",
  "1h": "1h",
  "6h": "6h",
  "24h": "24h",
  "7g": "7g",
};
const metrics = {
  cpu: "CPU",
  ram: "RAM",
  disk: "Disco",
  rx: "Ricezione",
  tx: "Invio",
};
type Metric = keyof typeof metrics;
type Bounds = { start: number; end: number; max: number; gap: number };
function sampleGap(range: Range) {
  // Allow for two consecutive time buckets, or one missed background cycle.
  return Math.max(80000, ((ranges[range] * 1000) / 240) * 2.15);
}
const color = (index: number) => "var(--line-" + (index % 6) + ")";

function traces(history: Sample[], metric: Metric, bounds: Bounds) {
  const segments: string[][] = [];
  let last = 0;
  for (const sample of history) {
    const value = sample[metric];
    if (value === null || sample.at < bounds.start) {
      last = 0;
      continue;
    }
    const x = ((sample.at - bounds.start) / (bounds.end - bounds.start)) * 720;
    const y = 180 - Math.min(value / bounds.max, 1) * 180;
    if (!last || sample.at - last > bounds.gap) segments.push([]);
    segments[segments.length - 1].push(x.toFixed(2) + "," + y.toFixed(2));
    last = sample.at;
  }
  return segments;
}
function Trace({
  history,
  metric,
  bounds,
  tint,
  mini = false,
}: {
  history: Sample[];
  metric: Metric;
  bounds: Bounds;
  tint: string;
  mini?: boolean;
}) {
  const id = useId();
  return (
    <g>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={tint} stopOpacity={mini ? 0.24 : 0.14} />
          <stop offset="100%" stopColor={tint} stopOpacity=".005" />
        </linearGradient>
      </defs>
      {traces(history, metric, bounds).map((points, i) => {
        const first = points[0].split(",")[0],
          last = points[points.length - 1].split(",")[0];
        const line = "M" + points.join(" L");
        return (
          <g key={i}>
            <path
              d={line + " L" + last + ",180 L" + first + ",180 Z"}
              fill={"url(#" + id + ")"}
            />
            <path
              d={points.length === 1 ? line + " l0.01 0" : line}
              stroke={tint}
              strokeWidth={points.length === 1 ? 5 : mini ? 1.5 : 2}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              fill="none"
            />
          </g>
        );
      })}
    </g>
  );
}

export function Spark({
  device,
  at,
  range,
}: {
  device: Device;
  at: number;
  range: Range;
}) {
  const history = device.history.slice(-38);
  if (history.length < 2 || device.data?.cpu == null) return null;
  const max = Math.max(15, ...history.map((s) => s.cpu ?? 0)) * 1.12;
  return (
    <svg
      viewBox="0 0 720 180"
      className="spark"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <Trace
        history={history}
        metric="cpu"
        bounds={{
          start: history[0].at,
          end: Math.max(at, history[0].at + 1),
          max,
          gap: sampleGap(range),
        }}
        tint="var(--line-0)"
        mini
      />
    </svg>
  );
}

function exportSamples(devices: Device[], range: Range) {
  const data = [
    "timestamp,device,cpu_percent,cpu_scope,ram_percent,disk_percent,rx_Bps,tx_Bps",
  ];
  for (const d of devices)
    for (const sample of d.history)
      data.push(
        [
          new Date(sample.at).toISOString(),
          d.id,
          sample.cpu,
          sample.cpuScope ?? d.data?.cpuScope ?? "",
          sample.ram,
          sample.disk,
          sample.rx,
          sample.tx,
        ].join(","),
      );
  const csv = data.join("\r\n");
  if (androidClient()) return saveAndroidCsv(csv);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  link.download = "serverspace-" + range + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function closest(data: Sample[], at: number) {
  return data.reduce<Sample | undefined>(
    (best, item) =>
      !best || Math.abs(item.at - at) < Math.abs(best.at - at) ? item : best,
    undefined,
  );
}
export function UsageChart({
  devices,
  controller,
}: {
  devices: Device[];
  controller: FleetController;
}) {
  const [metric, setMetric] = useState<Metric>("cpu");
  const [hidden, setHidden] = useState<string[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const { chartRange, range, setRange } = controller;
  const at = controller.fleet!.at;
  const span = ranges[chartRange] * 1000;
  const gap = sampleGap(chartRange);
  const allHidden = devices.every((d) => hidden.includes(d.id));
  const series = devices.map((d, i) => ({
    device: d,
    tint: color(i),
    visible: allHidden || !hidden.includes(d.id),
  }));
  const shown = series.filter((s) => s.visible);
  const points = shown
    .flatMap((s) => s.device.history)
    .filter((s) => s[metric] !== null);
  const first = points.reduce((min, s) => Math.min(s.at, min), at);
  const start = Math.max(at - span, Math.min(first, at - 60000));
  const peak = points.reduce((max, s) => Math.max(max, s[metric] ?? 0), 0);
  const rate = metric === "rx" || metric === "tx";
  const max = rate
    ? Math.max(1024, Math.pow(2, Math.ceil(Math.log2(peak || 1))))
    : metric === "cpu"
      ? Math.min(100, Math.max(20, Math.ceil(peak / 20) * 20))
      : 100;
  const bounds = { start, end: at, max, gap };
  const format = (n: number | null) =>
    rate && n !== null ? bytes(n) + "/s" : percentText(n);
  const hoverTime = start + (at - start) * (cursor ?? 1);
  const tooltip = shown.map(({ device, tint }) => {
    const point = closest(device.history, hoverTime);
    return {
      name: device.name,
      tint,
      value:
        point && Math.abs(point.at - hoverTime) < gap * 0.55
          ? point[metric]
          : null,
    };
  });
  function inspect(event: React.PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    setCursor(
      Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
    );
  }
  const label = (n: number) =>
    at - start > 86400000
      ? dateTime(n)
      : time(n).slice(0, at - start <= 300000 ? 8 : 5);
  return (
    <section className="surface usage-chart" aria-label="Storico delle risorse">
      <div className="panel-title">
        <h2>Utilizzo risorse</h2>
        <div className="flex items-center gap-1">
          <Segments
            label="Intervallo"
            value={range}
            onChange={setRange}
            items={durations}
          />
          <Button
            size="icon"
            variant="ghost"
            title="Esporta campioni CSV"
            aria-label="Esporta campioni CSV"
            disabled={!points.length}
            onClick={() =>
              exportSamples(
                shown.map((s) => s.device),
                chartRange,
              )
            }
          >
            <Download />
          </Button>
        </div>
      </div>
      <div className="metrics">
        <Segments
          label="Risorsa"
          items={metrics}
          value={metric}
          onChange={setMetric}
        />
      </div>
      {points.length ? (
        <div className={cn("chart-frame", rate && "rate-frame")}>
          <div
            className="chart-plot"
            role="slider"
            aria-label={"Esplora storico " + metrics[metric]}
            tabIndex={0}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((cursor ?? 1) * 100)}
            aria-valuetext={
              label(hoverTime) +
              " " +
              tooltip.map((s) => s.name + " " + format(s.value)).join(", ")
            }
            onPointerDown={inspect}
            onPointerMove={inspect}
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse") setCursor(null);
            }}
            onPointerCancel={() => setCursor(null)}
            onBlur={() => setCursor(null)}
            onFocus={() => setCursor((v) => v ?? 1)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setCursor(null);
              if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
                e.preventDefault();
                setCursor((x) =>
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? 1
                      : Math.max(
                          0,
                          Math.min(
                            1,
                            (x ?? 1) +
                              (e.key === "ArrowLeft" ? -1 : 1) *
                                Math.min(0.1, gap / 3 / (at - start)),
                          ),
                        ),
                );
              }
            }}
          >
            {[0, 1, 2, 3, 4].map((i) => (
              <span className="y-tick" key={i} style={{ top: i * 25 + "%" }}>
                <span>{format(max - (i * max) / 4)}</span>
              </span>
            ))}
            <svg
              viewBox="0 0 720 180"
              preserveAspectRatio="none"
              className="absolute inset-0 size-full overflow-visible"
              aria-hidden="true"
            >
              {shown.map(({ device, tint }) => (
                <Trace
                  history={device.history}
                  bounds={bounds}
                  metric={metric}
                  tint={tint}
                  key={device.id}
                />
              ))}
            </svg>
            <div className="x-ticks">
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i}>{label(start + ((at - start) * i) / 4)}</span>
              ))}
            </div>
            {cursor !== null && (
              <>
                <span
                  className="cursor-line"
                  style={{ left: cursor * 100 + "%" }}
                />
                <div
                  className="chart-tip"
                  style={{
                    left:
                      cursor > 0.5
                        ? "auto"
                        : "clamp(0px, " +
                          cursor * 100 +
                          "% + 8px, 100% - var(--tip-width))",
                    right:
                      cursor > 0.5
                        ? "clamp(0px, " +
                          (1 - cursor) * 100 +
                          "% + 8px, 100% - var(--tip-width))"
                        : "auto",
                  }}
                >
                  <strong>
                    {dateTime(hoverTime)}:{time(hoverTime).slice(6)}
                  </strong>
                  {tooltip.map((s, i) => (
                    <div key={i}>
                      <span style={{ color: s.tint }}>{s.name}</span>
                      <b>{format(s.value)}</b>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ChartNoAxesCombined />
            </EmptyMedia>
            <EmptyTitle>Campioni non disponibili</EmptyTitle>
            <EmptyDescription>
              Scegli un’altra risorsa o un altro intervallo.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      <div className="legend" aria-label="Serie visibili">
        {series.map(({ device, visible, tint }) => (
          <button
            key={device.id}
            aria-pressed={visible}
            disabled={visible && shown.length === 1}
            onClick={() =>
              setHidden((current) =>
                visible
                  ? [...(allHidden ? [] : current), device.id]
                  : current.filter((id) => id !== device.id),
              )
            }
          >
            <span style={{ background: tint }} />
            {device.name}
            {metric === "cpu" &&
            (device.data?.cpuScope === "termux" ||
              device.history.some((s) => s.cpuScope === "termux"))
              ? " (Termux)"
              : ""}
          </button>
        ))}
      </div>
    </section>
  );
}
