"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, RequestError } from "@/lib/api-client";
import type { Fleet, Range } from "@/lib/fleet/model";

export function useFleet(
  expire: () => void,
  processesFor: string | null = null,
) {
  const [snapshot, setSnapshot] = useState<{ value: Fleet; range: Range }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [range, setRange] = useState<Range>("15m");
  const [paused, setPaused] = useState(false);
  const [revision, setRevision] = useState(0);
  const lastQuery = useRef("");
  const refresh = useCallback(() => setRevision((v) => v + 1), []);
  useEffect(() => {
    const query = range + ":" + revision;
    if (paused && lastQuery.current === query) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let loading = false;
    let lastReceived = 0;
    async function read() {
      if (loading || controller.signal.aborted) return;
      clearTimeout(timer);
      lastQuery.current = query;
      loading = true;
      setBusy(true);
      let wait = 10000;
      try {
        const value = await api<Fleet>(
          "/api/fleet?range=" +
            range +
            (processesFor
              ? "&processes=" + encodeURIComponent(processesFor)
              : ""),
          undefined,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        lastReceived = Date.now();
        setSnapshot({ value, range });
        setError("");
        if (
          value.devices.some(
            (h) =>
              h.status === "pending" || h.data?.processStatus === "loading",
          )
        )
          wait = 1500;
      } catch (e) {
        if (controller.signal.aborted) return;
        if (e instanceof RequestError && e.status === 401) {
          expire();
          return;
        }
        setError(
          e instanceof RequestError
            ? e.message
            : "Connessione interrotta. I dati mostrati potrebbero essere obsoleti.",
        );
      } finally {
        loading = false;
        if (!controller.signal.aborted) {
          setBusy(false);
          if (!paused && !document.hidden) timer = setTimeout(read, wait);
        }
      }
    }
    function visibility() {
      if (document.hidden) clearTimeout(timer);
      else if (!paused) {
        if (lastReceived && Date.now() - lastReceived > 45000)
          setError("Riconnessione in corso…");
        void read();
      }
    }
    if (!document.hidden) timer = setTimeout(read, 0);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [expire, paused, range, revision, processesFor]);
  function togglePause() {
    if (!paused) setBusy(false);
    setPaused((v) => !v);
  }
  return {
    fleet: snapshot?.value,
    range,
    chartRange: snapshot?.range ?? range,
    setRange,
    error,
    busy,
    refresh,
    paused,
    togglePause,
  };
}
export type FleetController = ReturnType<typeof useFleet>;
