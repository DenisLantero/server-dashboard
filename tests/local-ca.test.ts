import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { GET } from "../src/app/serverspace-ca.crt/route";

test("the public CA download serves only the exact issuer of this server, in DER", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "serverspace-ca-"));
  const previous = process.env.DASHBOARD_DATA_DIR;
  process.env.DASHBOARD_DATA_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.DASHBOARD_DATA_DIR;
    else process.env.DASHBOARD_DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const file = join(dir, "serverspace-ca.crt");
  assert.equal((await GET()).status, 404);
  const openssl = (...args: string[]) =>
    execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
  const key = [
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-nodes",
  ];
  for (const name of ["root", "other"]) {
    openssl(
      "req",
      "-x509",
      ...key,
      "-subj",
      "/CN=Local test",
      "-addext",
      "basicConstraints=critical,CA:TRUE,pathlen:0",
      "-keyout",
      name + ".key",
      "-out",
      name + ".pem",
    );
  }
  openssl(
    "req",
    "-new",
    ...key,
    "-subj",
    "/CN=localhost",
    "-keyout",
    "server.key",
    "-out",
    "server.csr",
  );
  openssl(
    "x509",
    "-req",
    "-in",
    "server.csr",
    "-CA",
    "root.pem",
    "-CAkey",
    "root.key",
    "-CAcreateserial",
    "-out",
    "cert.pem",
  );
  const root = new X509Certificate(await readFile(join(dir, "root.pem")));
  for (const invalid of [
    "invalid",
    await readFile(join(dir, "other.pem")),
    await readFile(join(dir, "cert.pem")),
  ]) {
    await writeFile(file, invalid);
    const res = await GET();
    assert.equal(res.status, 404);
    assert.equal(await res.text(), "");
  }
  await writeFile(file, Buffer.concat([root.raw, Buffer.from("extra bytes")]));
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(
    response.headers.get("content-type"),
    "application/x-x509-ca-cert",
  );
  assert.equal(
    response.headers.get("x-certificate-sha256"),
    root.fingerprint256,
  );
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), root.raw);
});
