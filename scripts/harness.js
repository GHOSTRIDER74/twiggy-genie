import { appFor } from "../src/app.js";
import { store } from "../src/store.js";
import { mount } from "../src/chat.js";
export async function harness(model, setup = () => {}) {
  const db = store(":memory:");
  const app = appFor(db, (app, db) => mount(app, db, model));
  setup(app);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = "http://127.0.0.1:" + server.address().port;
  async function session(profile) {
    const token = (
      await (
        await fetch(base + "/api/eval/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(profile),
        })
      ).json()
    ).token;
    if (!token) throw Error("Failed to mint test token");
    const headers = {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    };
    const get = async (path) =>
      (await fetch(base + "/api/" + path, { headers })).json();
    const put = async (path, body) =>
      (
        await fetch(base + "/api/" + path, {
          method: "PUT",
          headers,
          body: JSON.stringify(body),
        })
      ).json();
    const send = async (text, conversation, explore) => {
      const res = await fetch(base + "/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({ text, conversation, explore }),
      });
      const events = (await res.text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const result = events.at(-1);
      const visible = events.slice(
        events.findLastIndex(
          (e) =>
            e.type === "fallback" ||
            (e.type === "model" && e.phase === "writing" && e.retry),
        ) + 1,
      );
      return {
        ...result,
        calls: events.filter((e) => e.type === "tool").map((e) => e.name),
        search: events.find((e) => e.type === "intent")?.search,
        attempts: events.filter((e) => e.type === "model"),
        tokens: visible.filter((e) => e.source === "model").length,
        fallback: events.some((e) => e.type === "fallback"),
        stream: visible
          .filter((e) => e.type === "delta")
          .map((e) => e.text)
          .join(""),
      };
    };
    return { get, put, send };
  }
  return {
    base,
    session,
    close() {
      server.close(() => db.close());
    },
  };
}
