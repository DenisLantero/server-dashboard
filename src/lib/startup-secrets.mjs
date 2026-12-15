import { z } from "zod";

// The custom server and the bundled Next.js handlers share the Node process.
// Only an explicit startup pipe may replace the normal on-disk credentials.
const slot = Symbol.for("serverspace.startupSecrets");
export const dsmCredentials = z.strictObject({
  account: z.string().min(1).max(128),
  password: z.string().min(1).max(1024),
});
const bundle = z.strictObject({
  loginDigest: z.string().regex(/^[0-9a-f]{64}$/),
  tlsKey: z.string().min(1).max(8192),
  dsm: z.record(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/), dsmCredentials),
});

export async function receiveSecrets(stream) {
  if (stream.isTTY) throw new Error("Credentials require a private pipe.");
  const chunks = [];
  let length = 0;
  try {
    for await (const chunk of stream) {
      length += chunk.length;
      if (length > 65536) throw new Error();
      chunks.push(chunk);
    }
    const { tlsKey, loginDigest, dsm } = bundle.parse(
      JSON.parse(Buffer.concat(chunks).toString("utf8")),
    );
    Object.defineProperty(globalThis, slot, {
      value: { loginDigest, dsm: new Map(Object.entries(dsm)) },
    });
    return tlsKey;
  } catch {
    // Schema and JSON errors can contain fragments of the secret input.
    throw new Error("Invalid dashboard credentials on the startup pipe.");
  }
}

/** @returns {{ loginDigest: string, dsm: Map<string, {account: string, password: string}> } | undefined} */
export function startupSecrets() {
  const value = globalThis[slot];
  if (!value && process.env.DASHBOARD_SECRETS_STDIN === "1")
    throw new Error("Dashboard credentials unavailable.");
  return value;
}
