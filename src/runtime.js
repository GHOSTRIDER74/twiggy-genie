import { statSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { store } from "./store.js";
import { appFor } from "./app.js";
import { mount } from "./chat.js";
import { googleProvider } from "./identity.js";
import { createModel } from "./models.js";
import { configuration } from "./config.js";
import { weatherService } from "./weather.js";
import { speechService } from "./speech.js";

export async function start(env, local = false) {
  const config = configuration(env);
  const recommend = createModel(
    local ? { GENIE_MODE: "local", QWEN_MODEL: env.QWEN_MODEL } : env,
  );
  if (
    config.production &&
    env.GENIE_MODE &&
    env.GENIE_MODE !== "off" &&
    !recommend
  )
    throw Error(
      "The selected GENIE_MODE is missing credentials or model configuration.",
    );
  if (
    config.production &&
    !statSync(config.path, { throwIfNoEntry: false })?.isFile()
  )
    throw Error(
      "Missing production database. Check the volume mount or run db:init for a new installation.",
    );
  const db = store(config.path, Date.now, 30000, {
    existing: config.production,
  });
  let app, server;
  try {
    db.prune();
    app = appFor(
      db,
      (app, db) => mount(app, db, recommend),
      googleProvider(env.GOOGLE_CLIENT_ID) ?? null,
      config,
    );
    if (env.WEATHER !== "off") app.locals.weather = weatherService();
    if (!local) app.locals.speech = speechService(env);
    server = await new Promise((resolve, reject) => {
      const listener = app.listen(config.port, config.host, (err) =>
        err ? reject(err) : resolve(listener),
      );
    });
  } catch (err) {
    db.close();
    throw err;
  }
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  const cleanup = setInterval(() => {
    try {
      db.prune();
    } catch {
      console.error('{"event":"cleanup_failed"}');
    }
  }, 900000).unref();

  async function shutdown() {
    app.locals.draining = true;
    clearInterval(cleanup);
    for (const res of app.locals.streams) res.end();
    // Keep the loopback transport available to turns already in progress.
    const deadline = Date.now() + 30000;
    while (app.locals.turns.size && Date.now() < deadline) await delay(50);
    const force = setTimeout(() => server.closeAllConnections(), 5000).unref();
    await new Promise((resolve) => server.close(resolve));
    clearTimeout(force);
    db.close();
  }
  let closing;
  return { server, stop: () => (closing ??= shutdown()) };
}
