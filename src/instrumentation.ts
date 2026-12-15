export async function register() {
  // Only the custom HTTPS server opts in. Builds and browser test servers
  // must never start collecting from the operator's real devices.
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.SERVERS_SPACE_COLLECT === "1"
  ) {
    const { monitor } = await import("./lib/fleet/monitor");
    monitor().start();
  }
}
