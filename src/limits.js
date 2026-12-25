import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { isIP } from "node:net";

function ip(req) {
  return ipKeyGenerator(isIP(req.ip) ? req.ip : req.socket.remoteAddress);
}
const user = (req) => req.uid;
function reject(req, res, seconds) {
  res
    .set("Retry-After", String(seconds))
    .status(429)
    .json({
      code: "RATE_LIMIT",
      requestId: req.requestId,
      message: "Too many requests. Try again in " + seconds + " seconds.",
    });
}
function quota(identifier, limit, keyGenerator = ip) {
  return rateLimit({
    windowMs: 60000,
    limit,
    keyGenerator,
    identifier,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler(req, res) {
      const seconds = Math.max(
        1,
        Math.ceil((req.rateLimit.resetTime.getTime() - Date.now()) / 1000),
      );
      reject(req, res, seconds);
    },
  });
}

export function beforeAuth(app, limits) {
  app.use("/api/auth", quota("auth", limits.auth));
  app.use(
    [
      "/api/auth/login",
      "/api/auth/signup",
      "/api/auth/google",
      "/api/auth/guest",
    ],
    quota("login", limits.login),
  );
  app.use("/api/eval", quota("eval", limits.eval));
  app.post("/api/chat", quota("chat-ip", limits.chatIp));
  // Bound bad bearer traffic before looking up the session. Genie also
  // calls /mcp from loopback, so allow for several RPCs per chat turn.
  app.use("/api", quota("api-ip", limits.api * 5));
  app.use("/mcp", quota("mcp-ip", limits.mcp * 10));
}

export function afterAuth(app, limits) {
  app.use("/mcp", quota("mcp", limits.mcp, user));
  app.use("/api", quota("api", limits.api, user));
  app.post(
    "/api/chat",
    quota("chat", limits.chat, user),
    quota("chat-total", limits.chatTotal, () => "all"),
  );
  app.post(
    "/api/speech",
    quota("speech", limits.speech, user),
    quota("speech-total", limits.speech * 6, () => "all"),
  );
  const streams = new Map();
  app.get("/api/events", (req, res, next) => {
    const count = streams.get(req.uid) ?? 0;
    if (
      count >= limits.streams ||
      app.locals.streams.size >= limits.streamTotal
    )
      return reject(req, res, 10);
    streams.set(req.uid, count + 1);
    res.once("close", () => {
      const remaining = streams.get(req.uid) - 1;
      if (remaining) streams.set(req.uid, remaining);
      else streams.delete(req.uid);
    });
    next();
  });
}
