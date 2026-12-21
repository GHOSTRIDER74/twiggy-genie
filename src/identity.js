import { OAuth2Client } from "google-auth-library";
import { parse } from "cookie";
import { z } from "zod";
import { ensure, Problem, profile } from "./catalog.js";
import { id } from "./store.js";

const cookieName = "twiggy_session";
const isWeb = (req) => req.get("x-twiggy-web") === "1";
const cookieOptions = (req) => ({
  path: "/api",
  httpOnly: true,
  sameSite: "lax",
  secure:
    req.secure ||
    process.env.PUBLIC_ORIGIN?.startsWith("https://") ||
    process.env.NODE_ENV === "production",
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
  res.json({ signed });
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
  app.post("/api/auth/session", async (req, res) => {
    ensure(isWeb(req), "WEB", "Browser session required", 403);
    const token = browserToken(req);
    if (token) {
      try {
        const uid = db.authenticate(token);
        return res.json({
          signed: !!db.get("SELECT email FROM users WHERE id=?", uid).email,
        });
      } catch (e) {
        if (e.code !== "AUTH") throw e;
      }
    }
    const prefs = profile.parse(req.body);
    finishLogin(db, req, res, await db.register(prefs), false);
  });
  if (!google) return;
  app.post("/api/auth/google/challenge", (req, res) => {
    const uid = db.authenticate(browserToken(req));
    const nonce = id();
    db.run("DELETE FROM google_challenges WHERE expires<=?", db.clock());
    db.run(
      "INSERT OR REPLACE INTO google_challenges VALUES(?,?,?)",
      uid,
      nonce,
      db.clock() + 300000,
    );
    res.json({ nonce, clientId: google.clientId });
  });
  app.post("/api/auth/google", async (req, res) => {
    const token = browserToken(req);
    const uid = db.authenticate(token);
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
      db.authenticate(token);
      const consumed = db.run(
        "DELETE FROM google_challenges WHERE uid=? AND nonce=? AND expires>?",
        uid,
        claims.nonce,
        db.clock(),
      );
      ensure(
        consumed.changes === 1,
        "NONCE",
        "Sign-in expired. Open sign in again.",
        401,
      );
      return db.googleLogin(claims.sub, email, db.user(uid).profile);
    });
    finishLogin(db, req, res, session);
  });
}
