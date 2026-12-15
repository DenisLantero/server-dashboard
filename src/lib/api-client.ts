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
  const deadline = AbortSignal.timeout(
    path.startsWith("/api/fleet") ? 12000 : body ? 65000 : 30000,
  );
  const response = await fetch(path, {
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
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
}
