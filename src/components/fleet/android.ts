// The Android app appends its own marker to the system WebView user agent.
// This only controls the UI. The server still authenticates every request.
export function androidClient() {
  return / ServerspaceAndroid\/\d+$/.test(navigator.userAgent);
}

export function saveAndroidCsv(csv: string) {
  const cancel = new AbortController();
  const timeout = window.setTimeout(() => cancel.abort(), 5000);
  window.addEventListener(
    "message",
    (event) => {
      if (
        event.data !== "serverspace:export-csv" ||
        event.ports.length !== 1 ||
        event.source !== null
      )
        return;
      window.clearTimeout(timeout);
      cancel.abort();
      event.ports[0].postMessage(csv);
      event.ports[0].close();
    },
    { signal: cancel.signal },
  );
  // The host intercepts this gesture and opens a one-use, origin-bound port.
  window.location.href = "serverspace:export-csv";
}
