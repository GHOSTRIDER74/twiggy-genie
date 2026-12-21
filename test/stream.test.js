import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { recommender } from "../src/recommender.js";
import { harness } from "../scripts/harness.js";
import { store } from "../src/store.js";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("streams model text across UTF-8 boundaries, recovers from disconnects, never asks the LLM to confirm", async (t) => {
  let requests = 0;
  const provider = createServer(async (req, res) => {
    let raw = "";
    for await (const b of req) raw += b;
    const body = JSON.parse(raw);
    assert.equal(body.stream, true);
    assert.doesNotMatch(raw, /confirmation_id|Private Lane|Bearer/);
    requests++;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    function delta(s) {
      return (
        "data: " +
        JSON.stringify({ choices: [{ delta: { content: s } }] }) +
        "\n\n"
      );
    }
    const first = Buffer.from(delta("Try ") + delta("dosa 🍽️"));
    res.write(first.subarray(0, first.indexOf("🍽️") + 2));
    res.write(first.subarray(first.indexOf("🍽️") + 2));
    res.end(requests === 1 ? "data: [DONE]\n\n" : "");
  }).listen(0, "127.0.0.1");
  await new Promise((r) => provider.once("listening", r));
  const api = await harness(
    recommender({
      CHAT_MODEL: "test",
      CHAT_COMPLETIONS_URL: "http://127.0.0.1:" + provider.address().port,
    }),
  );
  t.after(() => {
    api.close();
    provider.close();
  });
  const { send, get } = await api.session({
    city: "Bengaluru",
    address: "Private Lane",
    diet: "veg",
    budget: 2000,
  });
  const r = await send("order a masala dosa");
  assert.equal(r.tokens, 2);
  assert.ok(r.text.startsWith("Try dosa 🍽️"));
  assert.equal(r.stream, r.text);
  assert.doesNotMatch(
    JSON.stringify(await get("chat/history?conversation=main")),
    /confirmation_id/,
  );
  const edit = await send("make it two");
  assert.equal(edit.fallback, true);
  assert.equal(edit.kind, "preview");
  assert.doesNotMatch(edit.text, /Try dosa/);
  assert.equal((await send("yes")).kind, "placed");
  assert.equal(requests, 2);
});
test("conversation state survives reopen, stays per user and expires", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "genie-chat-"));
  const path = join(dir, "test.sqlite");
  let now = 1000;
  let db = store(path, () => now);
  t.after(() => {
    db.close();
    for (const suffix of ["", "-wal", "-shm"])
      rmSync(path + suffix, { force: true });
    rmdirSync(dir);
  });
  const a = db.authenticate((await db.register({})).token);
  const b = db.authenticate((await db.register({})).token);
  db.remember(a, "demo", { filters: { max_price: 200 } });
  db.close();
  db = store(path, () => now);
  assert.equal(db.conversation(a, "demo").filters.max_price, 200);
  assert.deepEqual(db.conversation(b, "demo"), {});
  now += 1800001;
  assert.deepEqual(db.conversation(a, "demo"), {});
});
