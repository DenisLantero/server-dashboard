import { useId } from "react";
import { HardDrive, Laptop, Server, Smartphone } from "lucide-react";
import type { Device } from "@/lib/fleet/model";

export function Brand() {
  return (
    <span className="brand">
      <svg aria-hidden="true" viewBox="0 0 32 32" width="32" height="32">
        <path d="M3 9.5 16 3l13 6.5L16 16z" fill="oklch(0.82 0.13 299)" />
        <path
          d="m3 13 13 6.5L29 13v5L16 24.5 3 18z"
          fill="oklch(0.68 0.18 294)"
        />
        <path
          d="m3 21 13 6.5L29 21v3L16 30.5 3 24z"
          fill="oklch(0.57 0.21 292)"
        />
      </svg>
      serverspace
    </span>
  );
}

function kind(device: Device) {
  if (device.kind === "linux" && device.local) return "laptop";
  return device.kind;
}
export function DeviceGlyph({ device }: { device: Device }) {
  const Icon = {
    linux: Server,
    android: Smartphone,
    synology: HardDrive,
    laptop: Laptop,
  }[kind(device)];
  return <Icon aria-hidden="true" strokeWidth={1.7} />;
}

export function DeviceArt({ device }: { device: Device }) {
  const id = useId();
  const fill = (part: string) => "url(#" + id + part + ")";
  const led =
    device.status === "online" ? "var(--good)" : "var(--muted-foreground)";
  const type = kind(device);
  return (
    <svg
      className="device-art"
      aria-hidden="true"
      viewBox="0 0 84 78"
      fill="none"
    >
      <defs>
        <linearGradient id={id + "face"} x1="0" x2="0.9" y1="0" y2="1">
          <stop stopColor="#727583" />
          <stop offset=".46" stopColor="#484955" />
          <stop offset="1" stopColor="#30313b" />
        </linearGradient>
        <linearGradient id={id + "top"} x1="0" x2="0.8" y1="0" y2=".6">
          <stop stopColor="#a5a9bb" />
          <stop offset="1" stopColor="#666978" />
        </linearGradient>
        <linearGradient id={id + "screen"} x1=".2" y1="0" x2=".85" y2="1">
          <stop stopColor="#473c83" />
          <stop offset=".44" stopColor="#9381e0" />
          <stop offset=".46" stopColor="#6655b7" />
          <stop offset="1" stopColor="#261e4d" />
        </linearGradient>
        <radialGradient id={id + "shadow"}>
          <stop stopColor="#09090e" stopOpacity=".8" />
          <stop offset="1" stopColor="#09090e" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="42" cy="65" rx="40" ry="10" fill={fill("shadow")} />
      {type === "linux" &&
        [2, 1, 0].map((i) => (
          <g key={i} transform={"translate(0 " + (i * 15 - 1) + ")"}>
            <path
              d="M8 21 29 9l46 5-20 13z"
              fill={fill("top")}
              stroke="#a1a1b3"
              strokeWidth=".8"
              strokeLinejoin="round"
            />
            <path
              d="M55 27 75 14v13L55 40z"
              fill="#24252e"
              stroke="#494c5b"
              strokeWidth=".7"
            />
            <path
              d="M8 21 55 27v13L8 34z"
              fill={fill("face")}
              stroke="#777989"
              strokeWidth=".8"
            />
            <g transform="matrix(1 .13 0 1 11 24)">
              <rect width="29" height="7.5" rx="1.1" fill="#1d1e27" />
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((x) => (
                <path
                  key={x}
                  d={"M" + (2.5 + x * 3) + " 2v3.5"}
                  stroke="#454654"
                  strokeWidth="1.2"
                />
              ))}
              <circle
                cx="35"
                cy="3.5"
                r="1.6"
                fill={i === 1 ? "#c3b4ff" : led}
              />
              <circle cx="40" cy="3.5" r="1.1" fill="#9292a4" />
            </g>
          </g>
        ))}
      {type === "synology" && (
        <g>
          <path
            d="M14 18 36 8l33 4-20 12z"
            fill={fill("top")}
            stroke="#9b9dad"
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <path d="m49 24 20-12v44L49 69z" fill="#31313d" stroke="#515260" />
          <path
            d="m14 18 35 6v45l-35-6z"
            fill={fill("face")}
            stroke="#868693"
            strokeLinejoin="round"
          />
          <g transform="matrix(1 .17 0 1 17 22)">
            {[0, 12].map((x) => (
              <g key={x}>
                <rect
                  x={x}
                  y="0"
                  width="11"
                  height="39"
                  rx="2"
                  fill="#191a22"
                />
                <rect
                  x={x + 1.6}
                  y="1.4"
                  width="7.8"
                  height="31"
                  rx="1.5"
                  fill="#373844"
                />
                <rect
                  x={x + 2.6}
                  y="34"
                  width="5.8"
                  height="2"
                  rx="1"
                  fill="#666776"
                />
              </g>
            ))}
            {[0, 5, 10].map((y) => (
              <rect
                key={y}
                x="25"
                y={y + 2}
                width="3"
                height="1.7"
                rx=".7"
                fill={led}
              />
            ))}
            <circle cx="26.4" cy="36" r="2" stroke="#a5a3b6" />
          </g>
          {[0, 1, 2, 3, 4].map((y) => (
            <path
              key={y}
              d={"M54 " + (36 + y * 3) + "l11-6"}
              stroke="#1b1b23"
              strokeWidth="1.4"
            />
          ))}
        </g>
      )}
      {type === "android" && (
        <g transform="rotate(12 42 39)">
          <rect
            x="25"
            y="6"
            width="35"
            height="66"
            rx="7.5"
            fill="#393744"
            stroke="#777484"
          />
          <rect
            x="23.5"
            y="5"
            width="34"
            height="66"
            rx="7"
            fill="#1c1c24"
            stroke="#abaabc"
            strokeWidth="1.25"
          />
          <rect
            x="26.2"
            y="8.1"
            width="28.6"
            height="59.5"
            rx="4.3"
            fill={fill("screen")}
          />
          <path
            d="M26.2 52c11-18 17-11 28.6-28v15c-10 15-19 8-28.6 23z"
            fill="#b7a4fd"
            opacity=".57"
          />
          <path
            d="M26.2 26c11 9 23 1 28.6-10V26C45 42 35 33 26.2 42z"
            fill="#4a3da1"
            opacity=".65"
          />
          <circle cx="40.5" cy="11.5" r="1.4" fill="#151421" />
          <path
            d="M36 65h9"
            stroke="#d4cbff"
            strokeLinecap="round"
            strokeWidth="1.5"
          />
        </g>
      )}
      {type === "laptop" && (
        <g>
          <path
            d="m11 10 54 7v38L11 48z"
            fill="#31323e"
            stroke="#9597a7"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path d="m14 14 48 6v30l-48-6z" fill={fill("screen")} />
          <path
            d="M14 41q24 4 48-21v10Q38 50 14 41"
            fill="#d0bbff"
            opacity=".4"
          />
          <path d="m11 48 54 7 12 10-56-7z" fill={fill("top")} />
          <path d="m17 50 46 6 6 5-47-6z" fill="#282835" />
          <path
            d="m21 58 56 7-2 2-54-6-10-10v-3z"
            fill="#484958"
            stroke="#78798a"
            strokeWidth=".7"
          />
          <path d="m19 52 46 6m-43-4 45 6" stroke="#626374" strokeWidth=".6" />
        </g>
      )}
    </svg>
  );
}
