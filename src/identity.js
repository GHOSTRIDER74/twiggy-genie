import { OAuth2Client } from "google-auth-library";
import { parse } from "cookie";
import { z } from "zod";
import { ensure, Problem, profile } from "./catalog.js";
import { id } from "./store.js";

const cookieName = "twiggy_session";
const loginCookie = "twiggy_login";
const isWeb = (req) => req.get("x-twiggy-web") === "1";
const cookieOptions = (req) => ({
  path: "/api",
  httpOnly: true,
  sameSite: "lax",
  secure:
    req.secure ||
    req.app.locals.config.origin?.startsWith("https://") ||
    req.app.locals.config.production,
});
export function browserToken(req) {
  return isWeb(req) && req.path.startsWith("/api/")
    ? (parse(req.headers.cookie ?? "")[cookieName] ?? "")
    : "";
}
export function clearCookie(req, res) {
  if (isWeb(req)) res.clearCookie(cookieName, cookieOptions(req));
}
export function finishLogin(db, req, res, session, signed = true) {
  if (!isWeb(req)) return res.json(session);
  const old = browserToken(req);
  if (old) db.logout(old);
  res.cookie(cookieName, session.token, {
    ...cookieOptions(req),
    maxAge: 86400000,
  });
  res.json({ active: true, signed, setup: needsSetup(db, session.token) });
}
const needsSetup = (db, token) =>
  !!db.user(db.authenticate(token)).profile.setup;

// A first Google sign-in has no food profile yet. These stored values are never
// used: every route except saving the profile stays closed until setup is done.
const unanswered = {
  city: "Bengaluru",
  diet: "veg",
  allergens: [],
  budget: null,
  address: "City centre",
  setup: true,
};
export function requireSetup(db) {
  return (req, res, next) => {
    const open =
      (req.method === "PUT" && req.path === "/api/profile") ||
      (req.method === "POST" && req.path === "/api/logout");
    ensure(
      open || !db.user(req.uid).profile.setup,
      "SETUP",
      "Answer the food questions to finish your account.",
      409,
    );
    next();
  };
}

export function googleProvider(clientId) {
  if (!clientId) return;
  const oauth = new OAuth2Client(clientId);
  return {
    clientId,
    async verify(credential) {
      const ticket = await oauth.verifyIdToken({
        idToken: credential,
        audience: clientId,
      });
      return ticket.getPayload();
    },
  };
}
export function identityRoutes(app, db, google) {
  // Report the current session. Visitors without one see the sign-in page.
  app.post("/api/auth/session", (req, res) => {
    ensure(isWeb(req), "WEB", "Browser session required", 403);
    const token = browserToken(req);
    try {
      const uid = db.authenticate(token);
      res.json({
        active: true,
        signed: !!db.get("SELECT email FROM users WHERE id=?", uid).email,
        setup: needsSetup(db, token),
      });
    } catch (e) {
      if (e.code !== "AUTH") throw e;
      res.json({ active: false });
    }
  });
  app.post("/api/auth/guest", async (req, res) => {
    ensure(isWeb(req), "WEB", "Browser session required", 403);
    const prefs = profile.parse(req.body);
    finishLogin(db, req, res.status(201), await db.register(prefs), false);
  });
  if (!google) return;
  app.post("/api/auth/google/challenge", (req, res) => {
    ensure(isWeb(req), "WEB", "Browser session required", 403);
    // Bind the sign-in to this browser before any account exists.
    const browser = parse(req.headers.cookie ?? "")[loginCookie] || id();
    const nonce = id();
    res.cookie(loginCookie, browser, {
      ...cookieOptions(req),
      path: "/api/auth",
      maxAge: 300000,
    });
    db.run("DELETE FROM login_challenges WHERE expires<=?", db.clock());
    db.run(
      "INSERT OR REPLACE INTO login_challenges VALUES(?,?,?)",
      browser,
      nonce,
      db.clock() + 300000,
    );
    res.json({ nonce, clientId: google.clientId });
  });
  app.post("/api/auth/google", async (req, res) => {
    const browser = parse(req.headers.cookie ?? "")[loginCookie] ?? "";
    ensure(
      isWeb(req) && browser,
      "NONCE",
      "Sign-in expired. Open sign in again.",
      401,
    );
    const { credential } = z
      .strictObject({ credential: z.string().min(1).max(12000) })
      .parse(req.body);
    let claims;
    try {
      claims = await google.verify(credential);
    } catch {
      throw new Problem("GOOGLE", "Google sign-in could not be verified.", 401);
    }
    ensure(
      claims?.sub &&
        claims.email_verified === true &&
        claims.nonce &&
        claims.aud === google.clientId &&
        ["accounts.google.com", "https://accounts.google.com"].includes(
          claims.iss,
        ) &&
        claims.exp * 1000 > db.clock(),
      "GOOGLE",
      "Invalid Google account or expired sign-in.",
      401,
    );
    const email = z.email().toLowerCase().parse(claims.email);
    const session = db.tx(() => {
      const consumed = db.run(
        "DELETE FROM login_challenges WHERE browser=? AND nonce=? AND expires>?",
        browser,
        claims.nonce,
        db.clock(),
      );
      ensure(
        consumed.changes === 1,
        "NONCE",
        "Sign-in expired. Open sign in again.",
        401,
      );
      return db.googleLogin(claims.sub, email, unanswered);
    });
    finishLogin(db, req, res, session);
  });
}
