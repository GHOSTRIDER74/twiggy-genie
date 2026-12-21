import { store } from "./store.js";
import { appFor } from "./app.js";
import { mount } from "./chat.js";
import { createModel } from "./models.js";
const recommend = createModel(
  process.argv.includes("--local")
    ? { GENIE_MODE: "local", QWEN_MODEL: process.env.QWEN_MODEL }
    : process.env,
);
const db = store(process.env.DB_PATH || "twiggy.sqlite");
const server = appFor(db, (app, db) => mount(app, db, recommend)).listen(
  Number(process.env.PORT || 3000),
  process.env.HOST || "127.0.0.1",
  () => console.log("Twiggy listening on port", server.address().port),
);
