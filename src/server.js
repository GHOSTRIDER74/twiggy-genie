import { store } from "./store.js";
import { appFor } from "./app.js";
import { mount } from "./chat.js";
const db = store(process.env.DB_PATH || "twiggy.sqlite");
const server = appFor(db, mount).listen(Number(process.env.PORT || 3000), () =>
  console.log("Twiggy listening on port", server.address().port),
);
