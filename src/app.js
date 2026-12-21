import { exploreCity } from "./explore.js";
import { memoryFor } from "./memory.js";
import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { cities, allergens, profile, Problem, ensure } from "./catalog.js";
import { invoke } from "./commerce.js";
import {
  googleProvider,
  browserToken,
  identityRoutes,
  finishLogin,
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
) {
  const app = express();
  app.disable("x-powered-by");
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          upgradeInsecureRequests: null,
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
    express.json({ limit: "24kb" }),
  );
  app.get("/health", (_, res) => res.json({ ok: true }));
  app.get("/api/options", (_, res) =>
    res.json({ cities, allergens, google: !!google }),
  );
  const assets = express.static("public");
  app.use((req, res, next) =>
    req.path === "/mcp" || req.path.startsWith("/api/")
      ? next()
      : assets(req, res, next),
  );
  app.use("/icons", express.static("node_modules/lucide-static/icons"));
  for (const name of ["fraunces", "plus-jakarta-sans"])
    app.use(
      "/fonts",
      express.static("node_modules/@fontsource-variable/" + name + "/files"),
    );
  app.use((req, res, next) => {
    const origin = req.get("origin");
    ensure(
      !origin ||
        origin === "http://" + req.get("host") ||
        origin === "https://" + req.get("host") ||
        origin === process.env.PUBLIC_ORIGIN,
      "ORIGIN",
      "Invalid origin",
      403,
    );
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(
    ["/api/auth", "/api/eval"],
    rateLimit({
      windowMs: 60000,
      limit: 80,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );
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
  app.post("/api/logout", (req, res) => {
    db.logout(req.token);
    clearCookie(req, res);
    res.sendStatus(204);
  });
  app.get("/api/profile", (req, res) => res.json(db.user(req.uid).profile));
  app.put("/api/profile", (req, res) => {
    const p = profile.parse(req.body);
    db.tx(() => {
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
      ),
    );
  });
  app.get("/api/orders", (req, res) => res.json(db.history(req.uid)));
  app.get("/api/cart", (req, res) =>
    res.json(invoke(db, req.uid, "view_cart", {})),
  );
  app.post("/api/commerce/:name", (req, res) =>
    res.json(invoke(db, req.uid, req.params.name, req.body ?? {})),
  );
  mount(app, db);
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof z.ZodError)
      return res.status(400).json({
        code: "INPUT",
        message: err.issues
          .map((i) => i.path.join(".") + " " + i.message)
          .join(", "),
      });
    if (err instanceof Problem) {
      if (err.status === 401) res.set("WWW-Authenticate", "Bearer");
      return res
        .status(err.status)
        .json({ code: err.code, message: err.message });
    }
    if (err.status === 400 || err.status === 413)
      return res
        .status(err.status)
        .json({ code: "BODY", message: "Invalid or oversized JSON" });
    console.error(err);
    res.status(500).json({ code: "INTERNAL", message: "Something went wrong" });
  });
  return app;
}
