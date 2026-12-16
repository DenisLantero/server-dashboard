import { listGames, gameRequest, remoteGame } from "@/lib/fleet/games";
import { monitor } from "@/lib/fleet/monitor";
import { dockerAction, dockerLogs } from "@/lib/fleet/docker";
import { readHostResources } from "@/lib/host-resources";
import { readLogs } from "@/lib/logs";
import {
  requireSession,
  signIn,
  rememberedSeconds,
} from "@/lib/login-sessions";
import { NextRequest, NextResponse } from "next/server";
import { ApiError, control, readConfig, writeConfig } from "@/lib/control";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const cookieName = "dashboard-session";
const cookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "strict",
  path: "/",
} as const;
function json(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
async function body(request: NextRequest) {
  if (
    request.headers.get("X-Dashboard") !== "1" ||
    request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
      "application/json"
  )
    throw new ApiError("Richiesta non valida.", 403);
  const origin = request.headers.get("Origin");
  if (origin && origin !== `https://${request.headers.get("Host")}`)
    throw new ApiError("Origine non valida.", 403);
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError("Richiesta vuota.");
  let length = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 1250000) {
      await reader.cancel();
      throw new ApiError("Richiesta troppo grande.", 413);
    }
    chunks.push(value);
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError("JSON non valido.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ApiError("Richiesta non valida.");
  return value as Record<string, unknown>;
}
function errorResponse(error: unknown) {
  if (error instanceof ApiError)
    return json({ error: error.message }, error.status);
  console.error(
    "Dashboard request failed:",
    error instanceof Error ? error.name : "Unknown error",
  );
  return json(
    {
      error:
        "Operazione non riuscita. Controlla i file configurati e i permessi della dashboard.",
    },
    500,
  );
}
export async function GET(request: NextRequest) {
  try {
    await requireSession(request.cookies.get(cookieName)?.value);
    const params = request.nextUrl.searchParams;
    if (request.nextUrl.pathname === "/api/session") return json({ ok: true });
    if (request.nextUrl.pathname === "/api/fleet")
      return json(
        await monitor().read(params.get("range"), params.get("processes")),
      );
    if (request.nextUrl.pathname === "/api/docker/logs")
      return json(
        await dockerLogs(params.get("device"), params.get("container")),
      );
    if (request.nextUrl.pathname === "/api/resources")
      return json(await readHostResources());
    if (request.nextUrl.pathname === "/api/servers") {
      const games = await listGames(params.get("local") === "1");
      return json(params.has("details") ? games : games.servers);
    }
    const id = params.get("id");
    if (request.nextUrl.pathname === "/api/logs")
      return json(
        remoteGame(id) ? await gameRequest("logs", id) : await readLogs(id),
      );
    if (request.nextUrl.pathname === "/api/config") {
      const index = request.nextUrl.searchParams.get("file");
      if (index === null || !/^\d+$/.test(index))
        throw new ApiError("File non valido.");
      return json(
        remoteGame(id)
          ? await gameRequest("config", id, { file: index })
          : await readConfig(id, Number(index)),
      );
    }
    return json({ error: "Non trovato." }, 404);
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(request: NextRequest) {
  try {
    const data = await body(request);
    const path = request.nextUrl.pathname;
    const previous = request.cookies.get(cookieName)?.value;
    if (path === "/api/login") {
      if (data.remember !== undefined && typeof data.remember !== "boolean")
        throw new ApiError("Durata della sessione non valida.");
      const remember = data.remember === true;
      const token = await signIn(data.password, remember, previous);
      const response = json({ ok: true });
      response.cookies.set(cookieName, token, {
        ...cookieOptions,
        ...(remember ? { maxAge: rememberedSeconds } : {}),
      });
      return response;
    }
    const revoke = await requireSession(previous);
    if (path === "/api/logout") {
      revoke();
      const response = json({ ok: true });
      response.cookies.set(cookieName, "", { ...cookieOptions, maxAge: 0 });
      return response;
    }
    if (path === "/api/docker/action") return json(await dockerAction(data));
    if (
      (path === "/api/config" || path === "/api/action") &&
      remoteGame(data.id)
    )
      return json(
        await gameRequest(
          path === "/api/config" ? "config" : "action",
          data.id,
          { body: data },
        ),
      );
    if (path === "/api/action") await control(data.id, data.action);
    else if (path === "/api/config")
      await writeConfig(data.id, data.file, data.text, data.revision);
    else return json({ error: "Non trovato." }, 404);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
