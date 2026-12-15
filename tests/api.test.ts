import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { GET, POST } from "../src/app/api/[...path]/route";

function request(
  path: string,
  body?: string,
  headers: Record<string, string> = {},
) {
  return new NextRequest(`https://localhost/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Host: "localhost",
      Origin: "https://localhost",
      "Content-Type": "application/json",
      "X-Dashboard": "1",
      ...headers,
    },
    body,
  });
}

test("API validation, authentication and logout without systemd", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "dashboard-api-"));
  const previous = process.env.DASHBOARD_DATA_DIR;
  process.env.DASHBOARD_DATA_DIR = directory;
  t.after(async () => {
    if (previous === undefined) delete process.env.DASHBOARD_DATA_DIR;
    else process.env.DASHBOARD_DATA_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  });
  await writeFile(join(directory, "password"), "test-only-password");
  await writeFile(join(directory, "servers.json"), "[]");
  for (const path of [
    "session",
    "fleet",
    "docker/logs?device=test",
    "servers?details=1",
  ]) {
    const denied = await GET(request(path));
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("cache-control"), "no-store");
  }
  assert.equal((await POST(request("docker/action", "{}"))).status, 401);
  assert.equal((await GET(request("logs?id=game"))).status, 401);
  assert.equal((await GET(request("resources"))).status, 401);
  const loginBody = JSON.stringify({ password: "test-only-password" });
  assert.equal((await GET(request("servers"))).status, 401);
  for (const body of ["{", "null", "[]", "42", '"text"']) {
    assert.equal((await POST(request("login", body))).status, 400);
  }
  assert.equal((await POST(request("login", "x".repeat(1250001)))).status, 413);
  assert.equal(
    (
      await POST(
        request("login", loginBody, { Origin: "https://evil.example" }),
      )
    ).status,
    403,
  );
  assert.equal(
    (await POST(request("login", loginBody, { "X-Dashboard": "" }))).status,
    403,
  );
  assert.equal(
    (await POST(request("login", loginBody, { "Content-Type": "text/plain" })))
      .status,
    403,
  );
  assert.equal(
    (await POST(request("login", '{"password":"wrong"}'))).status,
    401,
  );
  const login = await POST(
    request("login", loginBody, {
      "Content-Type": "application/json; charset=utf-8",
    }),
  );
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!;
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=strict/i);
  const headers = { Cookie: cookie.split(";")[0] };
  assert.equal(
    (await GET(request("logs?id=unknown", undefined, headers))).status,
    404,
  );
  assert.equal((await GET(request("logs", undefined, headers))).status, 404);
  assert.equal((await GET(request("session", undefined, headers))).status, 200);
  assert.equal(
    (await GET(request("fleet?range=unknown", undefined, headers))).status,
    400,
  );
  const target = {
    device: "test",
    container: "c".repeat(64),
    action: "stop",
    state: "running",
  };
  await writeFile(
    join(directory, "hosts.json"),
    JSON.stringify([
      { id: "test", name: "Test", kind: "linux", docker: "read" },
    ]),
  );
  const act = (data: object, extra: Record<string, string> = {}) =>
    POST(
      request("docker/action", JSON.stringify(data), { ...headers, ...extra }),
    );
  assert.equal((await act(target)).status, 403);
  assert.equal((await act({ ...target, device: "other" })).status, 404);
  assert.equal((await act({ ...target, action: "rm" })).status, 400);
  assert.equal(
    (
      await GET(
        request("docker/logs?device=test&container=abcd", undefined, headers),
      )
    ).status,
    400,
  );
  await writeFile(
    join(directory, "hosts.json"),
    JSON.stringify([
      {
        id: "test",
        name: "Inventory",
        kind: "linux",
        ssh: "reader",
        restricted: true,
        docker: "inventory",
      },
    ]),
  );
  assert.equal((await act(target)).status, 403);
  assert.equal(
    (
      await GET(
        request(
          "docker/logs?device=test&container=" + target.container,
          undefined,
          headers,
        ),
      )
    ).status,
    403,
  );
  await writeFile(
    join(directory, "hosts.json"),
    JSON.stringify([
      { id: "test", name: "Test", kind: "linux", docker: "manage" },
    ]),
  );
  assert.equal(
    (await act(target, { Origin: "https://another.example" })).status,
    403,
  );
  assert.equal((await act(target, { "X-Dashboard": "" })).status, 403);
  assert.equal((await act({ ...target, container: "invalid" })).status, 400);
  assert.equal(
    (await GET(request("logs?id=test~game", undefined, headers))).status,
    404,
  );
  assert.equal(
    (await GET(request("logs?id=test~remote~game", undefined, headers))).status,
    400,
  );
  const details = await GET(request("servers?details=1", undefined, headers));
  assert.deepEqual(await details.json(), {
    servers: [],
    warnings: [],
    unavailable: [],
  });
  const resources = await GET(request("resources", undefined, headers));
  assert.equal(resources.status, 200);
  assert.equal(resources.headers.get("cache-control"), "no-store");
  assert.equal(typeof (await resources.json()).uptimeSeconds, "number");
  const response = await GET(request("servers", undefined, headers));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), []);
  assert.equal(
    (await GET(request("config?id=test&file=-1", undefined, headers))).status,
    400,
  );
  assert.equal((await GET(request("missing", undefined, headers))).status, 404);
  assert.equal(
    (await POST(request("action", '{"id":"test","action":"reboot"}', headers)))
      .status,
    400,
  );
  assert.equal((await POST(request("logout", "{}", headers))).status, 200);
  assert.equal((await GET(request("servers", undefined, headers))).status, 401);
  for (let i = 0; i < 14; i++) {
    assert.equal(
      (await POST(request("login", '{"password":"wrong"}'))).status,
      401,
    );
  }
  assert.equal((await POST(request("login", loginBody))).status, 429);
});
