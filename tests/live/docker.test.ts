import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { NextRequest } from "next/server";
import { GET, POST } from "../../src/app/api/[...path]/route";
import { configuredHost } from "../../src/lib/fleet/config";
import { monitor } from "../../src/lib/fleet/monitor";
import type { Fleet } from "../../src/lib/fleet/model";

const exec = promisify(execFile);
async function docker(...args: string[]) {
  return (await exec("docker", args, { timeout: 30000 })).stdout.trim();
}

test(
  "a private disposable container can be inspected, controlled and audited via the authenticated API",
  { timeout: 140000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "serverspace-docker-"));
    const old = process.env.DASHBOARD_DATA_DIR;
    process.env.DASHBOARD_DATA_DIR = directory;
    t.after(async () => {
      monitor().close();
      if (old === undefined) delete process.env.DASHBOARD_DATA_DIR;
      else process.env.DASHBOARD_DATA_DIR = old;
      await rm(directory, { force: true, recursive: true });
    });
    const password = randomUUID();
    await writeFile(join(directory, "password"), password, { mode: 0o600 });
    const configure = (docker: "manage" | "read" | "off" | "inventory") =>
      writeFile(
        join(directory, "hosts.json"),
        JSON.stringify([
          { id: "test", name: "Local engine", kind: "linux", docker },
        ]),
      );
    await configure("manage");
    const name = "serverspace-test-" + randomUUID();
    const id = await docker(
      "container",
      "create",
      "--pull=never",
      "--network=none",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--name",
      name,
      "alpine:3.23",
      "sh",
      "-c",
      "echo ready; echo stderr-check >&2; trap 'exit 0' TERM; while :; do sleep 1; done",
    );
    assert.match(id, /^[a-f0-9]{64}$/);
    t.after(async () => {
      await docker("container", "rm", "--force", id);
    });
    const inspect = () =>
      docker("container", "inspect", "--format", "{{.State.Status}}", id);
    let cookie = "";
    async function send(path: string, body?: object) {
      const req = new NextRequest("https://localhost/api/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          Host: "localhost",
          Origin: "https://localhost",
          "Content-Type": "application/json",
          "X-Dashboard": "1",
          Cookie: cookie,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const res = await (body ? POST(req) : GET(req));
      assert.equal(res.headers.get("cache-control"), "no-store");
      return res;
    }
    const login = await send("login", { password });
    assert.equal(login.status, 200);
    cookie = login.headers.get("set-cookie")!.split(";")[0];
    const act = (action: string, state: string) =>
      send("docker/action", { device: "test", container: id, action, state });
    const logs = () => send("docker/logs?device=test&container=" + id);
    await monitor().refresh(await configuredHost("test"));
    const snapshot = async () =>
      (await (await send("fleet?range=15m")).json()) as Fleet;
    const container = (f: Fleet) =>
      f.devices[0].data?.containers.find((c) => c.id === id);
    assert.equal(container(await snapshot())?.name, name);
    assert.equal((await act("start", "exited")).status, 409);
    assert.equal(await inspect(), "created");
    await configure("read");
    assert.equal((await act("start", "created")).status, 403);
    await configure("inventory");
    await monitor().refresh(await configuredHost("test"));
    const inventory = await snapshot();
    assert.equal(inventory.devices[0].data?.dockerCheck, "ready");
    assert.equal(container(inventory)?.state, "created");
    assert.equal((await logs()).status, 403);
    assert.equal((await act("start", "created")).status, 403);
    await configure("off");
    assert.equal((await logs()).status, 403);
    await configure("manage");

    for (const [action, before, after] of [
      ["start", "created", "running"],
      ["pause", "running", "paused"],
      ["unpause", "paused", "running"],
      ["restart", "running", "running"],
      ["stop", "running", "exited"],
    ]) {
      const res = await act(action, before);
      const result = await res.json();
      assert.equal(res.status, 200, action + " " + (result.error ?? ""));
      assert.deepEqual(result, { ok: true, state: after });
      assert.equal(await inspect(), after);
      const data = await snapshot();
      const item = container(data);
      assert.equal(item?.state, after);
      if (action === "start") {
        assert.equal(typeof item?.cpu, "number");
        assert.ok(item?.memory);
        assert.ok(item?.memoryLimit);
      }
      assert.ok(
        data.events.some(
          (e) =>
            e.kind === "docker" &&
            !e.warning &&
            e.text.startsWith(name + " · "),
        ),
      );
    }
    await configure("read");
    const res = await logs();
    assert.equal(res.status, 200);
    const log = await res.json();
    assert.match(log.text, /ready/);
    assert.match(log.text, /stderr-check/);
    assert.equal(log.limit, 200);
    assert.equal((await send("logout", {})).status, 200);
    assert.equal((await logs()).status, 401);
  },
);
