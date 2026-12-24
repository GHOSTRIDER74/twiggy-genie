import { backup, DatabaseSync } from "node:sqlite";
import {
  closeSync,
  existsSync,
  linkSync,
  copyFileSync,
  constants,
  openSync,
  unlinkSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { databasePath } from "../src/config.js";
import { store } from "../src/store.js";

function verify(db) {
  db.prepare("SELECT id FROM users LIMIT 1").get();
  db.prepare("SELECT id FROM orders LIMIT 1").get();
  if (
    db.prepare("PRAGMA integrity_check(1)").get().integrity_check !== "ok" ||
    db.prepare("PRAGMA foreign_key_check").get()
  )
    throw Error("Database integrity check failed.");
}

async function main() {
  const [action, file] = process.argv.slice(2);
  if (
    !["init", "backup", "restore"].includes(action) ||
    (action !== "init" && !file)
  )
    throw Error(
      "Use db:init, db:backup -- NEW_FILE or db:restore -- SNAPSHOT.",
    );
  const path = databasePath(process.env);
  if (path === ":memory:") throw Error("A persistent path is required.");
  const other = file && databasePath({ DB_PATH: resolve(file) });
  const target = action === "backup" ? other : path;
  if (
    ["", "-shm", "-wal", "-journal"].some((suffix) =>
      existsSync(target + suffix),
    )
  )
    throw Error(
      "Refusing to overwrite an existing database or sidecar. Choose a new file.",
    );
  const temp = target + "." + randomUUID() + ".sqlite";
  closeSync(openSync(temp, "wx", 0o600));
  try {
    if (action === "init") store(temp).close();
    else {
      const source = new DatabaseSync(action === "backup" ? path : other, {
        readOnly: true,
      });
      try {
        await backup(source, temp);
      } finally {
        source.close();
      }
    }
    const copy = new DatabaseSync(temp);
    try {
      verify(copy);
      if (action === "restore") {
        // An older snapshot may contain revoked sessions or already-spent approvals.
        copy.exec(
          "PRAGMA foreign_keys=ON; BEGIN IMMEDIATE; DELETE FROM sessions; DELETE FROM previews; DELETE FROM conversations;",
        );
        if (
          copy
            .prepare(
              "SELECT name FROM sqlite_master WHERE type='table' AND name='group_rooms'",
            )
            .get()
        )
          copy.exec("DELETE FROM group_rooms");
        if (
          copy
            .prepare(
              "SELECT name FROM sqlite_master WHERE type='table' AND name='login_challenges'",
            )
            .get()
        )
          copy.exec("DELETE FROM login_challenges");
        copy.exec("COMMIT");
      }
    } finally {
      copy.close();
    }
    // Publish only the finished snapshot. A concurrent creator wins without being overwritten.
    try {
      linkSync(temp, target);
    } catch (err) {
      if (!["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"].includes(err.code))
        throw err;
      // Some volumes disallow hard links. Preserve the no-overwrite rule there.
      copyFileSync(temp, target, constants.COPYFILE_EXCL);
    }
  } finally {
    unlinkSync(temp);
  }
  console.log("Database " + action + " verified and complete.");
}
main().catch((err) => {
  console.error(
    err.code
      ? "Database operation failed (" +
          err.code +
          " " +
          (err.syscall ?? err.errcode ?? "") +
          "). Check source, permissions and free disk space."
      : err.message,
  );
  process.exitCode = 1;
});
