import { start } from "./runtime.js";

try {
  const { server, stop } = await start(
    process.env,
    process.argv.includes("--local"),
  );
  console.log("Twiggy listening on port", server.address().port);
  const shutdown = async () => {
    try {
      await stop();
    } catch {
      console.error("Shutdown failed.");
      process.exitCode = 1;
    }
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
} catch (err) {
  // Only expose known configuration guidance. Never print credentials or DB internals.
  const reason =
    err.code === "EADDRINUSE"
      ? "The configured port is in use."
      : err.code === "ERR_SQLITE_ERROR"
        ? "Check database integrity, access and the volume mount."
        : err.constructor === Error && !err.code
          ? err.message
          : "Check the configuration and database permissions.";
  console.error("Twiggy could not start.", reason);
  process.exitCode = 1;
}
