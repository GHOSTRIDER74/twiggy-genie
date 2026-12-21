import { store } from "./store.js";
import { appFor } from "./app.js";
import { mount } from "./chat.js";
import { recommender } from "./recommender.js";
const recommend = recommender(process.env);
const db = store(process.env.DB_PATH || "twiggy.sqlite");
const server = appFor(db, (app, db) => mount(app, db, recommend)).listen(
  Number(process.env.PORT || 3000),
  process.env.HOST || "127.0.0.1",
  () => console.log("Twiggy listening on port", server.address().port),
);
