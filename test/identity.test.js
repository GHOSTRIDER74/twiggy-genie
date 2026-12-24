import { test } from "node:test";
import assert from "node:assert/strict";
import { store } from "../src/store.js";
import { appFor } from "../src/app.js";

const guest = {
  city: "Delhi",
  diet: "jain",
  allergens: ["peanut"],
  budget: 900,
};
async function setup(t) {
  let now = Date.now();
  const db = store(":memory:", () => now);
  const claims = {
    iss: "https://accounts.google.com",
    aud: "mock-id",
    exp: Math.floor(now / 1000) + 3600,
    sub: "user-123",
    email_verified: true,
    email: "sample@example.org",
  };
  const mock = {
    clientId: claims.aud,
    verify: async (credential) => {
      if (credential !== "signed-test") throw Error("Invalid signature");
      return claims;
    },
  };
  const server = appFor(db, undefined, mock).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close(() => db.close()));
  const base = "http://127.0.0.1:" + server.address().port;
  const jar = {};
  const cookies = () =>
    Object.entries(jar)
      .map(([k, v]) => k + "=" + v)
      .join("; ");
  async function call(path, body, extra = {}, method = body ? "POST" : "GET") {
    const res = await fetch(base + path, {
      method,
      headers: {
        "content-type": "application/json",
        "x-twiggy-web": "1",
        cookie: cookies(),
        ...extra,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const line of res.headers.getSetCookie()) {
      const [name, value] = line.split(";")[0].split("=");
      jar[name] = value;
    }
    return res;
  }
  const start = () => call("/api/auth/guest", guest);
  const challenge = async () => {
    claims.nonce = (
      await (await call("/api/auth/google/challenge", {})).json()
    ).nonce;
  };
  const login = (credential = "signed-test") =>
    call("/api/auth/google", { credential });
  return {
    db,
    call,
    claims,
    start,
    challenge,
    login,
    cookie: () => "twiggy_session=" + jar.twiggy_session,
    drop: (name) => delete jar[name],
    advance: (ms) => (now += ms),
  };
}
test("browser session rotation, Google subject binding, no cookie access to MCP", async (t) => {
  const { call, start, challenge, claims, login, cookie } = await setup(t);
  const initial = await start();
  assert.deepEqual(await initial.json(), {
    active: true,
    signed: false,
    setup: false,
  });
  assert.match(initial.headers.get("set-cookie"), /HttpOnly/i);
  const old = cookie();
  assert.equal((await call("/mcp", {})).status, 401);
  assert.equal(
    (await call("/api/profile", null, { "x-twiggy-web": "" })).status,
    401,
  );
  assert.equal(
    (
      await call(
        "/api/auth/google/challenge",
        {},
        { origin: "https://other.invalid" },
      )
    ).status,
    403,
  );
  await challenge();
  assert.deepEqual(await (await login()).json(), {
    active: true,
    signed: true,
    setup: true,
  });
  assert.notEqual(cookie(), old);
  assert.equal((await call("/api/profile", null, { cookie: old })).status, 401);
  assert.equal((await login()).status, 401);
  // The guest profile is not carried over. The new account answers for itself.
  assert.equal((await call("/api/profile")).status, 409);
  const prefs = await (
    await call("/api/profile", { ...guest, budget: null }, {}, "PUT")
  ).json();
  assert.equal(prefs.budget, null);
  await call("/api/logout", {});
  assert.equal((await call("/api/profile")).status, 401);
  await start();
  await challenge();
  claims.email = "changed@example.org";
  assert.equal((await login()).status, 200);
  assert.deepEqual(await (await call("/api/profile")).json(), prefs);
  assert.equal(
    (
      await call("/api/auth/login", {
        email: "sample@example.org",
        password: "random-test-pass",
      })
    ).status,
    401,
  );
});
test("mocked Google login rejects invalid signatures, claims, stale challenges and email collisions", async (t) => {
  const { call, start, challenge, claims, login, advance } = await setup(t);
  await start();
  await challenge();
  assert.equal((await login("unsigned")).status, 401);
  for (const [key, bad] of Object.entries({
    nonce: "other",
    email_verified: false,
    aud: "unrelated",
    iss: "other",
    exp: 0,
    sub: "",
  })) {
    const original = claims[key];
    claims[key] = bad;
    assert.equal((await login()).status, 401, key);
    claims[key] = original;
  }
  advance(300001);
  assert.equal((await login()).status, 401);
  const local = await call("/api/auth/signup", {
    profile: guest,
    email: claims.email,
    password: "local-test-1234",
  });
  assert.equal(local.status, 201);
  await challenge();
  assert.equal((await login()).status, 409);
});

test("no account exists before sign-in, and setup blocks every other route", async (t) => {
  const { db, call, challenge, login, cookie, drop } = await setup(t);
  assert.deepEqual(await (await call("/api/auth/session", {})).json(), {
    active: false,
  });
  assert.equal(db.get("SELECT count(*) AS n FROM users").n, 0);
  assert.equal((await call("/api/cart")).status, 401);
  // A Google response is only valid in the browser that asked for it.
  await challenge();
  drop("twiggy_login");
  assert.equal((await login()).status, 401);
  await challenge();
  assert.equal((await login()).status, 200);
  for (const path of ["/api/cart", "/api/explore", "/api/orders"])
    assert.equal((await call(path)).status, 409, path);
  const token = cookie().split("=")[1];
  const mcp = await call("/mcp", {}, { authorization: "Bearer " + token });
  assert.equal((await mcp.json()).code, "SETUP");
  assert.equal((await call("/api/profile", {}, {}, "PUT")).status, 400);
  assert.equal((await call("/api/profile", guest, {}, "PUT")).status, 200);
  assert.equal((await call("/api/cart")).status, 200);
  assert.equal(
    (await (await call("/api/auth/session", {})).json()).setup,
    false,
  );
});
