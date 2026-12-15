import { X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { dataDir } from "@/lib/control";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// This optional, public bootstrap file is the only certificate served to
// clients. Re-encode the parsed certificate so trailing bytes cannot escape.
export async function GET() {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  try {
    const root = new X509Certificate(
      await readFile(join(dataDir(), "serverspace-ca.crt")),
    );
    const leaf = new X509Certificate(
      await readFile(join(dataDir(), "cert.pem")),
    );
    if (
      root.ca &&
      !leaf.ca &&
      leaf.checkIssued(root) &&
      root.verify(root.publicKey) &&
      leaf.verify(root.publicKey)
    ) {
      headers.set("Content-Type", "application/x-x509-ca-cert");
      headers.set(
        "Content-Disposition",
        'attachment; filename="serverspace-ca.crt"',
      );
      headers.set("X-Certificate-SHA256", root.fingerprint256);
      return new Response(new Uint8Array(root.raw), { headers });
    }
  } catch {
    /* Missing or mismatched provisioning never exposes file details. */
  }
  return new Response(null, { status: 404, headers });
}
