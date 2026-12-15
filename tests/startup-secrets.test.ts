import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { NextRequest } from "next/server";
import { POST } from "../src/app/api/[...path]/route";
import { receiveSecrets, startupSecrets } from "../src/lib/startup-secrets.mjs";

const pipe = (value: string) => Readable.from([Buffer.from(value)]);
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

test("invalid startup credentials fail closed without quoting payloads", async () => {
  const marker = randomBytes(16).toString("hex");
  for (const value of [
    marker,
    " ".repeat(65537),
    "{}",
    JSON.stringify({ tlsKey: marker, loginDigest: marker, dsm: {} }),
    JSON.stringify({
      tlsKey: marker,
      loginDigest: digest(marker),
      dsm: { "../": {} },
    }),
    JSON.stringify({
      tlsKey: marker,
      loginDigest: digest(marker),
      dsm: { nas: { account: "", password: marker } },
    }),
  ]) {
    await assert.rejects(receiveSecrets(pipe(value)), {
      message: "Invalid dashboard credentials on the startup pipe.",
    });
  }
  await assert.rejects(receiveSecrets({ isTTY: true }), /private pipe/);
  assert.equal(startupSecrets(), undefined);
});

test("in-memory login and per-device credentials never fall back to old disk credentials", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "serverspace-secrets-"));
  const old = process.env.DASHBOARD_DATA_DIR;
  const mode = process.env.DASHBOARD_SECRETS_STDIN;
  t.after(async () => {
    if (old === undefined) delete process.env.DASHBOARD_DATA_DIR;
    else process.env.DASHBOARD_DATA_DIR = old;
    if (mode === undefined) delete process.env.DASHBOARD_SECRETS_STDIN;
    else process.env.DASHBOARD_SECRETS_STDIN = mode;
    await rm(dir, { recursive: true, force: true });
  });
  process.env.DASHBOARD_DATA_DIR = dir;
  process.env.DASHBOARD_SECRETS_STDIN = "1";
  await writeFile(join(dir, "password"), "retired-login");
  assert.throws(() => startupSecrets(), /unavailable/);
  const login = (password: string) =>
    POST(
      new NextRequest("https://localhost/api/login", {
        method: "POST",
        headers: {
          Host: "localhost",
          Origin: "https://localhost",
          "X-Dashboard": "1",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ password }),
      }),
    );
  const password = randomBytes(18).toString("base64url");
  const entry = {
    account: "read-only",
    password: randomBytes(18).toString("base64url"),
  };
  const json = JSON.stringify({
    tlsKey: "test fixture",
    loginDigest: digest(password),
    dsm: { nas: entry },
  });
  assert.equal(
    await receiveSecrets(
      Readable.from([
        Buffer.from(json.slice(0, 20)),
        Buffer.from(json.slice(20)),
      ]),
    ),
    "test fixture",
  );
  assert.deepEqual(startupSecrets()?.dsm.get("nas"), entry);
  assert.equal(startupSecrets()?.dsm.get("other"), undefined);
  assert.equal((await login("retired-login")).status, 401);
  assert.equal((await login("")).status, 401);
  const auth = await login(password);
  assert.equal(auth.status, 200);
  assert.deepEqual(await auth.json(), { ok: true });
  assert.ok(auth.headers.get("set-cookie")?.includes("Secure"));
});
