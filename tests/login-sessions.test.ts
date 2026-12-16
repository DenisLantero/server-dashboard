import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import {
  chmod,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { NextRequest } from "next/server";
import { GET, POST } from "../src/app/api/[...path]/route";
import { LoginSessions } from "../src/lib/login-sessions";

async function directory(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "serverspace-login-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("remembered sessions survive reopen, expire at 90 days and leave no usable secrets in SQLite", async (t) => {
  const dir = await directory(t);
  const day = 86400000;
  const start = Date.UTC(2026, 0, 1);
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const key = randomBytes(32);
  let store = new LoginSessions(dir);
  const long = store.create(key, true);
  const short = store.create(key, false);
  const other = store.create(key, true);
  store.close();

  const path = join(dir, "sessions.sqlite");
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  const raw = await readFile(path);
  for (const secret of [key, key.toString("hex"), long, short, other])
    assert.equal(raw.includes(secret), false);
  store = new LoginSessions(dir);
  t.after(() => store.close());
  assert.equal(store.valid(long, key), true);
  assert.equal(store.valid(long, randomBytes(32)), false);
  assert.equal(store.valid(short, key), true);
  store.revoke(other, key);
  t.mock.timers.setTime(start + day / 2);
  assert.equal(store.valid(short, key), false);
  assert.equal(store.valid(other, key), false);
  t.mock.timers.setTime(start + 90 * day - 1);
  assert.equal(store.valid(long, key), true);
  t.mock.timers.setTime(start + 90 * day);
  assert.equal(store.valid(long, key), false);
});

test("session count is bounded and unsafe storage is rejected", async (t) => {
  const dir = await directory(t);
  const key = randomBytes(32);
  const store = new LoginSessions(dir);
  const first = store.create(key, true);
  const second = store.create(key, true);
  for (let i = 0; i < 99; i++) store.create(key, true);
  assert.equal(store.valid(first, key), false);
  assert.equal(store.valid(second, key), true);
  store.close();
  const file = join(dir, "sessions.sqlite");
  await chmod(file, 0o644);
  assert.throws(() => new LoginSessions(dir), /600/);
  const dir2 = await directory(t);
  await chmod(file, 0o600);
  await symlink(file, join(dir2, "sessions.sqlite"));
  assert.throws(() => new LoginSessions(dir2));
});

test("login only remembers an explicit choice, rotates cookies and revokes sessions on logout or password change", async (t) => {
  const dir = await directory(t);
  const old = process.env.DASHBOARD_DATA_DIR;
  process.env.DASHBOARD_DATA_DIR = dir;
  t.after(() => {
    if (old === undefined) delete process.env.DASHBOARD_DATA_DIR;
    else process.env.DASHBOARD_DATA_DIR = old;
  });
  const password = randomBytes(24).toString("base64url");
  await writeFile(join(dir, "password"), password);
  function send(route: string, body?: object, cookie = "") {
    const req = new NextRequest("https://localhost/api/" + route, {
      method: body ? "POST" : "GET",
      headers: {
        Host: "localhost",
        Origin: "https://localhost",
        "X-Dashboard": "1",
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return body ? POST(req) : GET(req);
  }
  const cookie = (res: Response) =>
    res.headers.get("set-cookie")!.split(";")[0];
  const check = (c: string) =>
    send("session", undefined, c).then((r) => r.status);
  const malformed = await send("login", { password, remember: "false" });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.headers.has("set-cookie"), false);
  for (const options of [{}, { remember: false }]) {
    const res = await send("login", { password, ...options });
    assert.equal(res.status, 200);
    assert.doesNotMatch(res.headers.get("set-cookie")!, /Max-Age|Expires/i);
  }
  const oldLogin = await send("login", { password, remember: true });
  const header = oldLogin.headers.get("set-cookie")!;
  for (const pattern of [
    /Max-Age=7776000\b/,
    /Secure/,
    /HttpOnly/,
    /SameSite=strict/i,
    /Path=\//,
  ])
    assert.ok(pattern.test(header));
  const first = cookie(oldLogin);
  const replacement = cookie(
    await send("login", { password, remember: true }, first),
  );
  assert.equal(await check(first), 401);
  assert.equal(await check(replacement), 200);
  const independent = cookie(await send("login", { password, remember: true }));
  const logout = await send("logout", {}, replacement);
  assert.equal(logout.status, 200);
  assert.ok(logout.headers.get("set-cookie")?.includes("Max-Age=0"));
  assert.equal(await check(replacement), 401);
  assert.equal(await check(independent), 200);
  const db = await readFile(join(dir, "sessions.sqlite"));
  assert.ok(
    !db.includes(password) &&
      !db.includes(createHash("sha256").update(password).digest("hex")),
  );
  await writeFile(join(dir, "password"), randomBytes(32).toString("hex"));
  assert.equal(await check(independent), 401);
  assert.equal(await check("dashboard-session=bogus"), 401);
});
