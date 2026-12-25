import { isAbsolute, resolve, sep } from "node:path";
import { isIP } from "node:net";

export function databasePath(env) {
  const path = env.DB_PATH || "twiggy.sqlite";
  if (env.NODE_ENV === "production" && !isAbsolute(path))
    throw Error("Set DB_PATH to an absolute file on a persistent volume.");
  const file = resolve(path).toLowerCase();
  for (const folder of ["public", "node_modules"]) {
    if (file.startsWith(resolve(folder).toLowerCase() + sep))
      throw Error("Keep the database and backups outside static directories.");
  }
  return path;
}

export function configuration(env = process.env) {
  if (
    env.NODE_ENV &&
    !["development", "test", "production"].includes(env.NODE_ENV)
  )
    throw Error("Use development, test or production for NODE_ENV.");
  const production = env.NODE_ENV === "production";
  function number(key, fallback, max = 1000000) {
    const value = env[key] ?? String(fallback);
    if (!/^[1-9]\d*$/.test(value) || +value > max)
      throw Error(
        "Invalid " + key + ". Expected a positive integer up to " + max + ".",
      );
    return +value;
  }
  const origin = env.PUBLIC_ORIGIN?.replace(/\/$/, "");
  if (production || origin) {
    if (
      !origin ||
      !URL.canParse(origin) ||
      new URL(origin).origin !== origin ||
      !/^https?:\/\//.test(origin) ||
      (production && !origin.startsWith("https://"))
    )
      throw Error(
        "Set PUBLIC_ORIGIN to the exact site origin. Production requires HTTPS.",
      );
  }
  const proxies = env.TRUSTED_PROXIES?.split(",").map((ip) => ip.trim()) ?? [];
  if (proxies.some((ip) => !isIP(ip)))
    throw Error("TRUSTED_PROXIES must list individual proxy IP addresses.");
  // Genie connects to the MCP endpoint over IPv4 loopback.
  const host = env.HOST || "127.0.0.1";
  if (!["0.0.0.0", "127.0.0.1"].includes(host))
    throw Error(
      "Set HOST to 127.0.0.1 or 0.0.0.0 for the internal MCP client.",
    );
  return {
    production,
    origin,
    proxies,
    host,
    port: number("PORT", 3000, 65535),
    path: databasePath(env),
    limits: {
      auth: number("AUTH_PER_MINUTE", 80),
      login: number("LOGIN_PER_MINUTE", 15),
      eval: number("EVAL_PER_MINUTE", 80),
      api: number("API_PER_MINUTE", 300),
      mcp: number("MCP_PER_MINUTE", 600),
      chat: number("CHAT_PER_MINUTE", 30),
      speech: number("SPEECH_PER_MINUTE", 20),
      chatIp: number("CHAT_IP_PER_MINUTE", production ? 100 : 1000),
      chatTotal: number("CHAT_TOTAL_PER_MINUTE", production ? 300 : 2000),
      streams: number("STREAMS_PER_USER", 5),
      streamTotal: number("STREAMS_TOTAL", 150),
      concurrentChats: number("CHAT_CONCURRENCY", 16),
    },
  };
}
