import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { GET } from "../src/app/serverspace.apk/route";
import manifest from "../src/app/manifest";

test("the launcher and fallback icons are opaque all the way to the edges", async () => {
  const { icons } = manifest();
  for (const purpose of ["any", "maskable"])
    for (const size of [192, 512]) {
      const icon = icons?.find(
        (i) => i.purpose === purpose && i.sizes === size + "x" + size,
      );
      assert.ok(icon);
      const file = join("public", icon.src.split("?")[0]);
      const { data, info } = await sharp(file)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      assert.equal(info.width, size);
      assert.equal(info.height, size);
      let colored = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const pixel = (y * size + x) * 4;
          assert.equal(data[pixel + 3], 255);
          if (data[pixel + 2] > 45) {
            colored++;
            if (purpose === "maskable")
              assert.ok(
                Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) < size * 0.4,
                "Android can clip this pixel",
              );
          }
          if (x === 0 || y === 0 || x === size - 1 || y === size - 1) {
            assert.equal(data.readUInt32BE(pixel), 0x121217ff);
          }
        }
      }
      assert.ok(colored > size * size * 0.1);
    }
});

test("only the provisioned APK with the expected checksum is downloadable", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "serverspace-apk-"));
  const previous = process.env.DASHBOARD_DATA_DIR;
  process.env.DASHBOARD_DATA_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.DASHBOARD_DATA_DIR;
    else process.env.DASHBOARD_DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const file = join(dir, "serverspace.apk");
  const bytes = Buffer.from([80, 75, 3, 4, 0, 1, 2, 3]);
  const digest = createHash("sha256").update(bytes).digest("hex");
  assert.equal((await GET()).status, 404);
  await writeFile(file, bytes);
  assert.equal((await GET()).status, 404);
  await writeFile(file + ".sha256", "0".repeat(64));
  assert.equal((await GET()).status, 404);
  await writeFile(file + ".sha256", digest + "\n");
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(
    response.headers.get("content-type"),
    "application/vnd.android.package-archive",
  );
  assert.equal(
    response.headers.get("content-disposition"),
    'attachment; filename="serverspace.apk"',
  );
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-apk-sha256"), digest);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  await rm(file + ".sha256");
  await writeFile(join(dir, "checksum"), digest);
  await symlink(join(dir, "checksum"), file + ".sha256");
  assert.equal((await GET()).status, 404);
  await rm(file + ".sha256");
  await writeFile(file + ".sha256", digest);
  await rm(file);
  await writeFile(join(dir, "other"), bytes);
  await symlink(join(dir, "other"), file);
  const denied = await GET();
  assert.equal(denied.status, 404);
  assert.equal(await denied.text(), "");
});
