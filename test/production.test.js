import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { spawnSync } from "node:child_process";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { store } from "../src/store.js";
import { configuration } from "../src/config.js";
import { appFor } from "../src/app.js";
import { mount } from "../src/chat.js";
import { start } from "../src/runtime.js";
import { connect } from "../src/client.js";

const profile = { city: "Bengaluru", diet: "veg", budget: 500, allergens: [] };
const creds = { email: "test@example.com", password: "example-only-123" };
const origin = "https://twiggy.example";
function directory(t) {
  const folder = mkdtempSync(join(tmpdir(), "twiggy-test-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return join(folder, "data.sqlite");
}
function api(server) {
  const url = "http://127.0.0.1:" + server.address().port;
  const call = (path, body, token, headers = {}) =>
    fetch(url + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        connection: "close",
        "content-type": "application/json",
        ...(token ? { authorization: "Bearer " + token } : {}),
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    }).catch((err) => {
      throw Error("Request failed at " + path, { cause: err });
    });
  const json = async (...args) => {
    const res = await call(...args);
    assert.ok(res.ok, "Unexpected " + res.status + " for " + args[0]);
    return res.json();
  };
  const token = async () => (await json("/api/eval/token", profile)).token;
  return { call, token, json, url };
}
async function setup(t, env = {}, routes = mount) {
  const db = store(":memory:");
  const app = appFor(db, routes, null, configuration(env));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
    db.close();
  });
  return { ...api(server), app, db };
}
test("production rejects insecure, ambiguous and ephemeral settings", () => {
  const env = {
    NODE_ENV: "production",
    DB_PATH: join(tmpdir(), "x.sqlite"),
    PUBLIC_ORIGIN: origin,
  };
  assert.equal(configuration(env).production, true);
  for (const patch of [
    { DB_PATH: undefined },
    { DB_PATH: ":memory:" },
    { DB_PATH: "relative" },
    { PUBLIC_ORIGIN: "http://demo.invalid" },
    { PUBLIC_ORIGIN: undefined },
    { PUBLIC_ORIGIN: origin + "/app" },
    { TRUSTED_PROXIES: "true" },
    { TRUSTED_PROXIES: "0.0.0.0/0" },
    { PORT: "-1" },
    { CHAT_PER_MINUTE: "0" },
    { HOST: "example.com" },
  ])
    assert.throws(() => configuration({ ...env, ...patch }));
  assert.throws(() => configuration({ DB_PATH: "public/private.sqlite" }));
});
test("production uses the configured origin, secure cookies and separate MCP bearer credentials", async (t) => {
  const { call } = await setup(t, {
    NODE_ENV: "production",
    DB_PATH: directory(t),
    PUBLIC_ORIGIN: origin,
  });
  const headers = { "x-twiggy-web": "1", origin };
  const session = await call("/api/auth/session", profile, null, headers);
  assert.equal(session.status, 200);
  const cookie = session.headers.get("set-cookie");
  for (const flag of ["Secure", "HttpOnly", "SameSite=Lax"])
    assert.ok(cookie.includes(flag));
  assert.equal(
    (await call("/mcp", {}, null, { ...headers, cookie })).status,
    401,
  );
  const forged = await call("/api/eval/token", profile, null, {
    origin: "https://forged.example",
    host: "forged.example",
  });
  assert.equal(forged.status, 403);
  assert.ok((await call("/api/eval/token", profile)).ok);
});
async function throttled(r) {
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("retry-after")) > 0);
  const e = await r.json();
  assert.equal(e.requestId, r.headers.get("x-request-id"));
  assert.equal(e.code, "RATE_LIMIT");
}
test("rate limits isolate login and evaluation and ignore untrusted forwarded addresses", async (t) => {
  const { call } = await setup(t, {
    LOGIN_PER_MINUTE: "1",
    EVAL_PER_MINUTE: "1",
  });
  const xff = { "X-Forwarded-For": "192.0.2.6" };
  assert.equal((await call("/api/auth/login", creds)).status, 401);
  await throttled(await call("/api/auth/login", creds, null, xff));
  assert.equal((await call("/api/eval/token", profile)).status, 200);
  await throttled(await call("/api/eval/token", profile, null, xff));
  assert.equal((await call("/health")).status, 200);
});
test("explicit proxy uses the nearest untrusted address", async (t) => {
  const { call } = await setup(t, {
    TRUSTED_PROXIES: "127.0.0.1",
    EVAL_PER_MINUTE: "1",
  });
  const mint = (ip) =>
    call("/api/eval/token", profile, null, { "X-Forwarded-For": ip });
  assert.ok((await mint("192.0.2.1")).ok);
  await throttled(await mint("192.0.2.3, 192.0.2.1"));
  assert.ok((await mint("192.0.2.2")).ok);
});
test("chat enforces limits per user and globally without throttling order reads", async (t) => {
  const { token, call } = await setup(t, {
    CHAT_PER_MINUTE: "1",
    CHAT_TOTAL_PER_MINUTE: "2",
  });
  const a = await token(),
    b = await token(),
    c = await token();
  const ask = async (uid) =>
    call("/api/chat", { text: "Show me my cart" }, uid);
  for (const user of [a, b]) {
    const res = await ask(user);
    assert.match(await res.text(), /"type":"done"/);
    await throttled(await ask(user));
  }
  await throttled(await ask(c));
  assert.ok((await call("/api/orders", undefined, c)).ok);
});
test("API, event-stream and MCP limits apply to the authenticated owner", async (t) => {
  const { call, token } = await setup(t, {
    MCP_PER_MINUTE: "1",
    STREAMS_PER_USER: "1",
    API_PER_MINUTE: "3",
  });
  const a = await token(),
    b = await token();
  const rpc = (uid) =>
    call("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }, uid, {
      accept: "application/json, text/event-stream",
    });
  assert.equal((await rpc(a)).status, 200);
  await throttled(await rpc(a));
  assert.equal((await rpc(b)).status, 200);
  const events = await call("/api/events", undefined, a);
  assert.equal(events.status, 200);
  await throttled(await call("/api/events", undefined, a));
  await events.body.cancel();
  assert.equal((await call("/api/cart", undefined, a)).status, 200);
  await throttled(await call("/api/cart", undefined, a));
  assert.equal((await call("/api/cart", undefined, b)).status, 200);
});
test("malformed, oversized and unexpected errors have traceable, redacted JSON responses", async (t) => {
  const { call, token, db } = await setup(t, {}, (app) => {
    app.get("/api/failure", () => {
      throw Error("example-secret");
    });
  });
  const log = t.mock.method(console, "error", () => {});
  const auth = await token();
  for (const [path, body, status] of [
    ["/api/eval/token", "{", 400],
    ["/api/eval/token", { test: "x".repeat(25000) }, 413],
    ["/api/cart/missing", undefined, 404],
    ["/api/failure", undefined, 500],
  ]) {
    const res = await call(path, body, auth);
    assert.equal(res.status, status);
    const info = await res.json();
    assert.ok(info.requestId);
    assert.equal(info.requestId, res.headers.get("x-request-id"));
    assert.doesNotMatch(JSON.stringify(info), /example-secret|stack/);
  }
  db.run("ALTER TABLE users RENAME TO unavailable");
  assert.equal((await call("/ready")).status, 503);
  assert.equal((await call("/health")).status, 200);
  const error = await call("/api/profile", undefined, auth);
  assert.equal(error.status, 503);
  assert.equal((await error.json()).code, "STORAGE");
  const logs = JSON.stringify(log.mock.calls.map((c) => c.arguments));
  assert.doesNotMatch(logs, /example-secret|SELECT|no such table/);
  assert.ok(!logs.includes(auth));
});
test("an unavailable chat store ends the stream safely and releases the user lock", async (t) => {
  const { token, call, db } = await setup(t);
  t.mock.method(console, "error", () => {});
  const fail = t.mock.method(db, "remember", () => {
    throw Error("private data");
  });
  const user = await token();
  const ask = async () =>
    JSON.parse(
      (await (await call("/api/chat", { text: "show my cart" }, user)).text())
        .trim()
        .split("\n")
        .at(-1),
    );
  const result = await ask();
  assert.equal(result.kind, "error");
  assert.doesNotMatch(result.text, /private data/);
  fail.mock.restore();
  assert.notEqual((await ask()).kind, "error");
});
test("expired records are pruned without removing profiles or unexpired sessions", async (t) => {
  let now = 100;
  const db = store(":memory:", () => now);
  t.after(() => db.close());
  const a = db.authenticate((await db.register(profile)).token);
  db.remember(a, "main", {});
  db.run("INSERT INTO previews VALUES (?,?,?,?,?)", a, "test", 0, now + 500, 0);
  now += 86400000;
  const b = await db.register(profile);
  db.prune();
  assert.equal(db.get("SELECT count(*) AS n FROM previews").n, 0);
  assert.equal(db.get("SELECT count(*) AS n FROM conversations").n, 0);
  assert.deepEqual(db.user(a).profile, profile);
  assert.ok(db.authenticate(b.token));
});

test(
  "production restart and online backup retain orders and carts, restore revokes old credentials and approvals",
  { timeout: 30000 },
  async (t) => {
    let instance;
    t.after(async () => instance?.stop());
    const path = directory(t),
      snapshot = path + ".backup.sqlite",
      restored = path + ".restore.sqlite";
    const probe = createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = String(probe.address().port);
    await new Promise((r) => probe.close(r));
    const env = {
      NODE_ENV: "production",
      PUBLIC_ORIGIN: origin,
      PORT: port,
      DB_PATH: path,
      GENIE_MODE: "off",
    };
    const admin = (action, db, file, success = true) => {
      const r = spawnSync(
        process.execPath,
        ["scripts/database.js", action, ...(file ? [file] : [])],
        {
          env: { ...process.env, ...env, DB_PATH: db },
          encoding: "utf8",
          timeout: 8000,
        },
      );
      assert.equal(r.status, success ? 0 : 1, r.stderr || r.error?.message);
    };
    await assert.rejects(start(env), /Missing production database/);
    assert.ok(!existsSync(path));
    admin("init", path);
    admin("init", path, null, false);
    async function open(db) {
      // Let fetch observe socket closure before reusing the same port in this process.
      await new Promise((resolve) => setTimeout(resolve, 100));
      instance = await start({ ...env, DB_PATH: db });
      const requests = api(instance.server);
      assert.ok((await requests.json("/ready")).ok);
      return requests;
    }
    const initial = await open(path);
    const { token } = await initial.json("/api/auth/signup", {
      ...creds,
      profile,
    });
    const client = await connect(initial.url + "/mcp", token);
    const tool = async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      assert.ok(!result.isError);
      return result.structuredContent;
    };
    let order, preview;
    try {
      await tool("add_to_cart", { dish_id: "D2114" });
      const first = await tool("preview_order");
      order = await tool("place_order", {
        confirmation_id: first.confirmation_id,
      });
      await tool("add_to_cart", { dish_id: "D2114" });
      preview = await tool("preview_order");
    } finally {
      await client.close();
    }
    const room = await initial.json(
      "/api/groups/create",
      { restaurant_id: "R085", label: "Sam" },
      token,
    );
    admin("backup", path, snapshot);
    admin("backup", path, snapshot, false);
    const events = await initial.call("/api/events", undefined, token);
    assert.equal(events.status, 200);
    await instance.stop();
    assert.match(await events.text(), /data: /);
    const restart = await open(path);
    assert.equal(
      (await restart.json("/api/groups/current", undefined, token)).group.id,
      room.group_id,
    );
    assert.equal(
      (await restart.json("/api/groups/invite", { invite: room.invite }, token))
        .restaurant.id,
      "R085",
    );
    assert.equal(
      (await restart.json("/api/orders", undefined, token))[0].order_id,
      order.order_id,
    );
    assert.equal(
      (await restart.json("/api/cart", undefined, token)).total,
      preview.total,
    );
    const placed = await restart.json(
      "/api/commerce/place_order",
      { confirmation_id: preview.confirmation_id },
      token,
    );
    assert.ok(placed.order_id);
    assert.equal(
      (await restart.json("/api/orders", undefined, token)).length,
      2,
    );
    await instance.stop();
    admin("restore", path, snapshot, false);
    admin("restore", restored, snapshot);
    const recovered = await open(restored);
    assert.equal(
      (await recovered.call("/api/cart", undefined, token)).status,
      401,
    );
    const fresh = (await recovered.json("/api/auth/login", creds)).token;
    assert.equal(
      (await recovered.json("/api/groups/current", undefined, fresh)).group,
      null,
    );
    assert.equal(
      (
        await recovered.call(
          "/api/groups/invite",
          { invite: room.invite },
          fresh,
        )
      ).status,
      404,
    );
    assert.equal(
      (await recovered.json("/api/orders", undefined, fresh)).length,
      1,
    );
    assert.equal(
      (await recovered.json("/api/cart", undefined, fresh)).total,
      preview.total,
    );
    assert.equal(
      (
        await recovered.call(
          "/api/commerce/place_order",
          { confirmation_id: preview.confirmation_id },
          fresh,
        )
      ).status,
      409,
    );
    const turn = await recovered.call(
      "/api/chat",
      { text: "review my cart" },
      fresh,
      { origin },
    );
    assert.equal(
      JSON.parse((await turn.text()).trim().split("\n").at(-1)).kind,
      "preview",
    );
  },
);

test("a saturated chat pool returns Retry-After and leaves order tracking available", async (t) => {
  const { app, call, token } = await setup(t, {
    CHAT_CONCURRENCY: "1",
    STREAMS_TOTAL: "1",
  });
  const a = await token(),
    b = await token();
  app.locals.turns.add("occupied");
  const busy = await call("/api/chat", { text: "add a dosa" }, a);
  assert.equal(busy.status, 503);
  assert.ok(busy.headers.has("retry-after"));
  assert.equal((await (await call("/api/cart", undefined, a)).json()).total, 0);
  const stream = await call("/api/events", undefined, a);
  await throttled(await call("/api/events", undefined, b));
  await stream.body.cancel();
  assert.ok((await call("/api/orders", undefined, b)).ok);
});
test("a new token cannot bypass the chat IP quota", async (t) => {
  const { call, token } = await setup(t, { CHAT_IP_PER_MINUTE: "1" });
  const a = await token(),
    b = await token();
  const r = await call("/api/chat", { text: "view cart" }, a);
  assert.match(await r.text(), /"type":"done"/);
  await throttled(await call("/api/chat", { text: "view cart" }, b));
});
