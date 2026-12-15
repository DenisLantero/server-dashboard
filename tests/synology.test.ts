import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:https";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import {
  chmod,
  copyFile,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectNas } from "../src/lib/fleet/synology";
import type { Nas } from "../src/lib/fleet/config";

test("NAS pins TLS before any HTTP request, caches inventory, renews sessions and suspends rejected logins", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "serverspace-dsm-"));
  const old = process.env.DASHBOARD_DATA_DIR;
  process.env.DASHBOARD_DATA_DIR = dir;
  t.after(async () => {
    if (old === undefined) delete process.env.DASHBOARD_DATA_DIR;
    else process.env.DASHBOARD_DATA_DIR = old;
    await rm(dir, { recursive: true, force: true });
  });
  for (const name of ["server", "different"]) {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-subj",
        "/CN=" + name,
        "-keyout",
        join(dir, name + ".key"),
        "-out",
        join(dir, name + ".pem"),
        "-days",
        "1",
      ],
      { stdio: "pipe" },
    );
  }
  let requests = 0,
    logins = 0,
    inventories = 0;
  let expire = false,
    deny = false;
  const server = createServer(
    {
      key: await readFile(join(dir, "server.key")),
      cert: await readFile(join(dir, "server.pem")),
    },
    async (req, res) => {
      requests++;
      assert.equal(req.method, "POST");
      assert.equal(req.url, "/webapi/entry.cgi");
      let text = "";
      for await (const chunk of req) text += chunk;
      const params = new URLSearchParams(text);
      const send = (data: unknown) =>
        res.end(JSON.stringify({ success: true, data }));
      const error = (code: number) =>
        res.end(JSON.stringify({ success: false, error: { code } }));
      const api = params.get("api");
      if (api === "SYNO.API.Auth") {
        logins++;
        assert.equal(params.get("account"), "sample");
        if (deny) return error(400);
        return send({ sid: "session-" + logins });
      }
      assert.equal(params.get("_sid"), "session-" + logins);
      if (api === "SYNO.Core.System.Utilization") {
        if (expire) {
          expire = false;
          return error(106);
        }
        return send({
          cpu: { user_load: 10, system_load: 2 },
          memory: { real_usage: 25, total_real: 1000 },
        });
      }
      if (api === "SYNO.Core.Package") {
        inventories++;
        return send({
          packages: [{ name: "Drive", additional: { status: "running" } }],
        });
      }
      if (api === "SYNO.Storage.CGI.Storage")
        return send({ volumes: [{ id: "vol1", size: { total: 9, used: 5 } }] });
      return send({});
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  // Only this isolated test uses loopback. The normal host parser requires a LAN address.
  const host: Nas = {
    id: "nas",
    name: "Test",
    kind: "synology",
    address: "127.0.0.1",
    port: address.port,
    docker: "off",
    checks: [],
  };
  const creds = join(dir, "nas.dsm.json");
  const cert = join(dir, "nas.pem");
  const read = () => collectNas(host);
  const partial = await read();
  assert.match(partial.error!, /Accesso DSM da configurare/);
  assert.equal(partial.data.services[0].state, "running");
  await writeFile(
    creds,
    JSON.stringify({ account: "sample", password: "test-only" }),
  );
  await chmod(creds, 0o644);
  assert.match((await read()).error!, /permessi/);
  await chmod(creds, 0o600);
  await copyFile(join(dir, "different.pem"), cert);
  assert.match((await read()).error!, /certificato/);
  assert.equal(requests, 0);
  await copyFile(join(dir, "server.pem"), cert);
  const valid = await read();
  assert.equal(valid.error, null);
  assert.equal(valid.data.cpu, 12);
  assert.equal(valid.data.services.length, 2);
  assert.doesNotMatch(JSON.stringify(valid), /session-|test-only/);
  assert.equal((await read()).error, null);
  assert.equal(logins, 1);
  assert.equal(inventories, 1);
  expire = true;
  assert.match((await read()).error!, /Sessione DSM scaduta/);
  assert.equal((await read()).error, null);
  assert.equal(logins, 2);
  deny = true;
  await writeFile(
    creds,
    JSON.stringify({ account: "sample", password: "new-test-value" }),
  );
  assert.match((await read()).error!, /Tentativi sospesi/);
  assert.match((await read()).error!, /Tentativi sospesi/);
  assert.equal(logins, 3);
  deny = false;
  await writeFile(
    creds,
    JSON.stringify({ account: "sample", password: "corrected-test-value" }),
  );
  assert.equal((await read()).error, null);
  assert.equal(logins, 4);
});
