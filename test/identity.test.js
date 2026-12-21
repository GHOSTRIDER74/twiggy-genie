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
  let cookie = "";
  async function call(path, body, extra = {}) {
    const res = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        "x-twiggy-web": "1",
        cookie,
        ...extra,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.headers.get("set-cookie"))
      cookie = res.headers.get("set-cookie").split(";")[0];
    return res;
  }
  const start = () => call("/api/auth/session", guest);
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
    cookie: () => cookie,
    advance: (ms) => (now += ms),
  };
}
test("browser session rotation, Google subject binding, no cookie access to MCP", async (t) => {
  const { call, start, challenge, claims, login, cookie } = await setup(t);
  const initial = await start();
  assert.deepEqual(await initial.json(), { signed: false });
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
  assert.deepEqual(await (await login()).json(), { signed: true });
  assert.notEqual(cookie(), old);
  assert.equal((await call("/api/profile", null, { cookie: old })).status, 401);
  assert.equal((await login()).status, 401);
  const prefs = await (await call("/api/profile")).json();
  assert.equal(prefs.diet, "jain");
  assert.deepEqual(prefs.allergens, ["peanut"]);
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
