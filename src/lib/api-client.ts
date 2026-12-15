export class RequestError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  // Some Android WebViews support AbortController but lack AbortSignal.any.
  const controller = new AbortController();
  const cancel = () => controller.abort(signal?.reason);
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  const deadline = setTimeout(
    () =>
      controller.abort(new DOMException("Request timed out", "TimeoutError")),
    path.startsWith("/api/fleet") ? 12000 : body ? 65000 : 30000,
  );
  try {
    const response = await fetch(path, {
      cache: "no-store",
      signal: controller.signal,
      ...(body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Dashboard": "1" },
            body: JSON.stringify(body),
          }),
    });
    const data = await response.json();
    if (!response.ok)
      throw new RequestError(
        data.error || "Operazione non riuscita.",
        response.status,
      );
    return data;
  } finally {
    signal?.removeEventListener("abort", cancel);
    clearTimeout(deadline);
  }
}
