import { store } from "./store.js";
import { appFor } from "./app.js";
import { mountMcp } from "./mcp.js";
const db = store(process.env.DB_PATH || "twiggy.sqlite");
const server = appFor(db, mountMcp).listen(
  Number(process.env.PORT || 3000),
  () => console.log("Twiggy listening on port", server.address().port),
);
