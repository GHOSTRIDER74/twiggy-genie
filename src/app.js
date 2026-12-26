import { groupRoutes, currentRoom } from "./groups.js";
import { exploreCity } from "./explore.js";
import { memoryFor } from "./memory.js";
import { forYou } from "./foryou.js";
import { withoutAddress } from "./speech.js";
import express from "express";
import helmet from "helmet";
import { randomUUID } from "node:crypto";
import { configuration } from "./config.js";
import { beforeAuth, afterAuth } from "./limits.js";
import { handleError } from "./errors.js";
import { z } from "zod";
import {
  cities,
  allergens,
  byRestaurant,
  profile,
  Problem,
  ensure,
} from "./catalog.js";
import { invoke } from "./commerce.js";
import {
  googleProvider,
  browserToken,
  identityRoutes,
  finishLogin,
  requireSetup,
  clearCookie,
} from "./identity.js";

const credentials = z.strictObject({
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(10).max(128),
});
export function appFor(
  db,
  mount = () => {},
  google = googleProvider(process.env.GOOGLE_CLIENT_ID),
  config = configuration(),
) {
  const app = express();
  app.disable("x-powered-by");
  app.locals.config = config;
  app.locals.streams = new Set();
  app.set("trust proxy", config.proxies);
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.set("X-Request-Id", req.requestId);
    next();
  });
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          upgradeInsecureRequests: config.production ? [] : null,
          mediaSrc: ["'self'", "blob:", "data:"],
          ...(google
            ? {
                scriptSrc: ["'self'", "https://accounts.google.com/gsi/client"],
                frameSrc: ["'self'", "https://accounts.google.com/gsi/"],
                connectSrc: ["'self'", "https://accounts.google.com/gsi/"],
                styleSrc: [
                  "'self'",
                  "'unsafe-inline'",
                  "https://accounts.google.com/gsi/style",
                ],
              }
            : {}),
        },
      },
      crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    }),
  );
  app.get("/health", (_, res) => res.json({ ok: true }));
  app.get("/ready", (_, res) => {
    res.set("Cache-Control", "no-store");
    const ok = !app.locals.draining && db.ready();
    res.status(ok ? 200 : 503).json({ ok });
  });
  app.get("/api/options", (_, res) =>
    res.json({
      cities,
      allergens,
      google: !!google,
      voice: !!app.locals.speech,
    }),
  );
  const assets = express.static("public");
  app.use((req, res, next) =>
    req.path === "/mcp" || req.path.startsWith("/api/")
      ? next()
      : assets(req, res, next),
  );
  app.use("/icons", express.static("node_modules/lucide-static/icons"));
  app.use(
    "/fonts",
    express.static(
      "node_modules/@fontsource-variable/bricolage-grotesque/files",
    ),
  );
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    const origin = req.get("origin");
    const allowed = config.origin
      ? origin === config.origin
      : origin === "http://" + req.get("host") ||
        origin === "https://" + req.get("host");
    ensure(origin === undefined || allowed, "ORIGIN", "Invalid origin", 403);
    // Let in-flight Genie turns finish their MCP calls during shutdown.
    if (
      app.locals.draining &&
      !(req.path === "/mcp" && req.socket.remoteAddress === "127.0.0.1")
    )
      throw new Problem(
        "DRAINING",
        "Server restarting. Try again shortly.",
        503,
      );
    next();
  });
  beforeAuth(app, config.limits);
  app.use(express.json({ limit: "24kb", inflate: false }));
  identityRoutes(app, db, google);
  app.post("/api/eval/token", async (req, res) =>
    res.json(await db.register(profile.parse(req.body))),
  );
  app.post("/api/auth/signup", async (req, res) => {
    const a = credentials.extend({ profile }).parse(req.body);
    finishLogin(
      db,
      req,
      res.status(201),
      await db.register(a.profile, a.email, a.password),
    );
  });
  app.post("/api/auth/login", async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    finishLogin(db, req, res, await db.login(email, password));
  });
  app.use((req, res, next) => {
    req.token =
      /^Bearer ([\w-]+)$/i.exec(req.get("authorization"))?.[1] ??
      browserToken(req);
    req.uid = db.authenticate(req.token);
    next();
  });
  afterAuth(app, config.limits);
  app.use(requireSetup(db));
  app.locals.manageGroup = groupRoutes(app, db, (uid, group_id) =>
    invoke(db, uid, "view_cart", { group_id }),
  );
  app.post("/api/logout", (req, res) => {
    db.logout(req.token);
    clearCookie(req, res);
    res.sendStatus(204);
  });
  app.get("/api/profile", (req, res) => res.json(db.user(req.uid).profile));
  app.put("/api/profile", (req, res) => {
    const p = profile.parse(req.body);
    db.tx(() => {
      const group = currentRoom(db, req.uid);
      ensure(
        !group || group.order_id,
        "GROUP_ACTIVE",
        "Leave or end your group order before changing your profile.",
        409,
      );
      db.save(db.user(req.uid), [], p);
      db.run("DELETE FROM conversations WHERE uid=?", req.uid);
    });
    res.json(p);
  });
  app.get("/api/explore", (req, res) => {
    const p = db.user(req.uid).profile;
    const city = z.enum(cities).parse(req.query.city ?? p.city);
    const conversation = z
      .string()
      .max(80)
      .parse(req.query.conversation ?? "main");
    const { filters } = db.conversation(req.uid, conversation);
    res.json(
      exploreCity(
        city,
        p,
        invoke(db, req.uid, "view_cart", {}),
        filters,
        memoryFor(db, req.uid).preferences(),
        db.clock(),
        memoryFor(db, req.uid).favourites(),
      ),
    );
  });
  app.get("/api/weather", async (req, res) => {
    const { city } = db.user(req.uid).profile;
    res.json({ city, weather: (await app.locals.weather?.(city)) ?? null });
  });
  app.post("/api/speech", async (req, res) => {
    const { text } = z
      .strictObject({ text: z.string().trim().min(1).max(700) })
      .parse(req.body);
    const clip = await app.locals.speech?.(
      withoutAddress(text, db.user(req.uid).profile.address),
    );
    if (!clip) {
      // The page can skip asking while every model rests.
      const wait = app.locals.speech?.wait?.() ?? 0;
      if (wait) res.set("Retry-After", String(Math.ceil(wait / 1000)));
      return res.sendStatus(204);
    }
    res.set({
      "Content-Type": "audio/l16; rate=24000; channels=1",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
      "X-Voice-Model": clip.model,
    });
    try {
      for await (const part of clip.audio) {
        if (res.destroyed) return;
        res.write(part);
      }
      res.end();
    } catch {
      res.destroy();
    }
  });
  app.get("/api/for-you", async (req, res) => {
    const user = db.user(req.uid).profile;
    const conversation = z
      .string()
      .max(80)
      .parse(req.query.conversation ?? "main");
    const weather = await app.locals.weather?.(user.city);
    const memory = memoryFor(db, req.uid);
    const signals = memory.signals();
    const card = (id) => {
      const { name, cuisine, city } = byRestaurant.get(id);
      return { id, name, cuisine, city };
    };
    res.json({
      ...forYou({
        profile: user,
        filters: db.conversation(req.uid, conversation).filters,
        signals,
        weather,
        now: db.clock(),
      }),
      weather: weather ?? null,
      favourites: memory.favourites().map(card),
      learned: {
        tastes: Object.values(signals.prefs).filter(Boolean),
        orders: [...signals.past.venues.values()].reduce((a, b) => a + b, 0),
      },
    });
  });
  app.put("/api/favourites/:id", (req, res) => {
    const { on } = z.strictObject({ on: z.boolean() }).parse(req.body);
    ensure(
      byRestaurant.has(req.params.id),
      "RESTAURANT",
      "Restaurant not found",
      404,
    );
    const memory = memoryFor(db, req.uid);
    memory.favourite(req.params.id, on);
    res.json({ favourites: memory.favourites() });
  });
  app.get("/api/orders", (req, res) => res.json(db.followed(req.uid)));
  app.get("/api/cart", (req, res) =>
    res.json(invoke(db, req.uid, "view_cart", {})),
  );
  app.post("/api/commerce/:name", (req, res) =>
    res.json(invoke(db, req.uid, req.params.name, req.body ?? {})),
  );
  mount(app, db);
  app.use((req, res) =>
    res.status(404).json({
      code: "NOT_FOUND",
      message: "Unknown route.",
      requestId: req.requestId,
    }),
  );
  app.use(handleError);
  return app;
}
