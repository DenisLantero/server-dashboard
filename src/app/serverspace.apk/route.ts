import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { dataDir } from "@/lib/control";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function readReleaseFile(path: string, limit: number) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > limit) return null;
    return await file.readFile();
  } finally {
    await file.close();
  }
}

// A signed, server-specific APK is provisioned alongside the public CA.
// Only serve the fixed file after the release checksum has been published.
export async function GET() {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  const unavailable = () => new Response(null, { status: 404, headers });
  try {
    const apk = join(dataDir(), "serverspace.apk");
    const expected = (await readReleaseFile(apk + ".sha256", 66))
      ?.toString("utf8")
      .trim();
    if (!expected || !/^[a-f0-9]{64}$/.test(expected)) return unavailable();
    const bytes = await readReleaseFile(apk, 8 * 1024 * 1024);
    if (!bytes || bytes.length <= 4 || bytes.readUInt32LE(0) !== 0x04034b50)
      return unavailable();
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== expected) return unavailable();
    headers.set("Content-Type", "application/vnd.android.package-archive");
    headers.set(
      "Content-Disposition",
      'attachment; filename="serverspace.apk"',
    );
    headers.set("Content-Length", String(bytes.length));
    headers.set("X-APK-SHA256", digest);
    return new Response(new Uint8Array(bytes), { headers });
  } catch {
    // The Android package is optional. Do not expose paths or filesystem errors.
    return unavailable();
  }
}
