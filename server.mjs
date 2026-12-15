import next from "next";
import { createServer } from "node:https";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { receiveSecrets } from "./src/lib/startup-secrets.mjs";

const port = Number(process.env.PORT || 9080);
const hostname = process.env.LISTEN_HOST || "0.0.0.0";
const directory =
  process.env.DASHBOARD_DATA_DIR ||
  join(homedir(), ".local/share/server-dashboard");
const key =
  process.env.DASHBOARD_SECRETS_STDIN === "1"
    ? await receiveSecrets(process.stdin)
    : readFileSync(join(directory, "key.pem"));
process.env.SERVERS_SPACE_COLLECT =
  process.env.DASHBOARD_COLLECT === "0" ? "0" : "1";
const app = next({
  dev: process.env.NODE_ENV !== "production",
  hostname,
  port,
});
await app.prepare();
const handler = app.getRequestHandler();
const server = createServer(
  {
    key,
    cert: readFileSync(join(directory, "cert.pem")),
    minVersion: "TLSv1.2",
  },
  (req, res) => {
    handler(req, res).catch(() => {
      res.statusCode = 500;
      res.end("Internal server error");
    });
  },
);
server.requestTimeout = 30000;
server.headersTimeout = 15000;
server.listen(port, hostname, () =>
  console.log(`Server dashboard: https://${hostname}:${port}`),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
