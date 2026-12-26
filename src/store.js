import { EventEmitter } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { ensure } from "./catalog.js";

const derive = promisify(scrypt);
const digest = (s) => createHash("sha256").update(s).digest("hex");
export const id = () => randomBytes(24).toString("base64url");
export const phases = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

export function store(
  path,
  clock = Date.now,
  step = 30000,
  { existing = false } = {},
) {
  const db = new DatabaseSync(path);
  try {
    if (existing) {
      db.prepare("SELECT id,profile,cart,revision FROM users LIMIT 1").get();
      db.prepare("SELECT id,uid,snapshot FROM orders LIMIT 1").get();
    }
    db.exec(`PRAGMA busy_timeout=1500; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
 BEGIN IMMEDIATE;
 CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,salt TEXT,hash BLOB,profile TEXT NOT NULL,cart TEXT DEFAULT '[]',revision INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid TEXT REFERENCES users(id),expires INTEGER);
 CREATE TABLE IF NOT EXISTS previews(uid TEXT PRIMARY KEY REFERENCES users(id),token TEXT UNIQUE,revision INTEGER,expires INTEGER,high INTEGER);
 CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,uid TEXT REFERENCES users(id),snapshot TEXT,placed INTEGER,cancelled INTEGER DEFAULT 0);
 CREATE INDEX IF NOT EXISTS history ON orders(uid,placed DESC);
 CREATE TABLE IF NOT EXISTS google_identities(subject TEXT PRIMARY KEY, uid TEXT UNIQUE NOT NULL REFERENCES users(id));
 CREATE TABLE IF NOT EXISTS login_challenges(browser TEXT PRIMARY KEY, nonce TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS preferences(uid TEXT PRIMARY KEY REFERENCES users(id),data TEXT NOT NULL CHECK(json_valid(data)),after_order INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS conversations(
 uid TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,state TEXT NOT NULL CHECK(json_valid(state)),
 expires INTEGER NOT NULL, PRIMARY KEY(uid,name));
 CREATE INDEX IF NOT EXISTS chat_expiry ON conversations(expires);
 CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
 CREATE TABLE IF NOT EXISTS group_rooms(
 id TEXT PRIMARY KEY, host TEXT NOT NULL REFERENCES users(id), restaurant TEXT NOT NULL,
 invite_hash TEXT UNIQUE, expires INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
 order_id TEXT UNIQUE REFERENCES orders(id));
 CREATE INDEX IF NOT EXISTS group_expiry ON group_rooms(expires);
 CREATE TABLE IF NOT EXISTS group_members(
 uid TEXT PRIMARY KEY REFERENCES users(id), room TEXT NOT NULL REFERENCES group_rooms(id) ON DELETE CASCADE,
 seat INTEGER NOT NULL,label TEXT NOT NULL,cart TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(cart)),
 UNIQUE(room,seat));
 CREATE TABLE IF NOT EXISTS group_approvals(
 token TEXT PRIMARY KEY REFERENCES previews(token) ON DELETE CASCADE, room TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS group_orders(
 uid TEXT NOT NULL REFERENCES users(id), order_id TEXT NOT NULL REFERENCES orders(id), PRIMARY KEY(uid,order_id));
 INSERT OR IGNORE INTO group_orders SELECT m.uid,g.order_id FROM group_members m JOIN group_rooms g ON g.id=m.room
 WHERE g.order_id IS NOT NULL AND m.uid<>g.host;
 CREATE INDEX IF NOT EXISTS preview_expiry ON previews(expires);
 CREATE INDEX IF NOT EXISTS login_expiry ON login_challenges(expires);
 COMMIT;`);
    if (
      existing &&
      db.prepare("PRAGMA quick_check(1)").get().quick_check !== "ok"
    )
      throw Error("Database check failed");
  } catch (err) {
    db.close();
    throw err;
  }
  const get = (q, ...args) => db.prepare(q).get(...args);
  const run = (q, ...args) => db.prepare(q).run(...args);
  function issue(uid) {
    run("DELETE FROM sessions WHERE expires<=?", clock());
    const token = id();
    run(
      "INSERT INTO sessions VALUES(?,?,?)",
      digest(token),
      uid,
      clock() + 86400000,
    );
    return { token };
  }
  async function register(profile, email = null, password = null) {
    const uid = id(),
      salt = id();
    const hash = password ? await derive(password, salt, 64) : null;
    return tx(() => {
      ensure(
        !email || !get("SELECT id FROM users WHERE email=?", email),
        "EXISTS",
        "Email already registered",
        409,
      );
      run(
        "INSERT INTO users(id,email,salt,hash,profile) VALUES(?,?,?,?,?)",
        uid,
        email,
        salt,
        hash,
        JSON.stringify(profile),
      );
      return issue(uid);
    });
  }
  async function login(email, password) {
    const u = get("SELECT * FROM users WHERE email=?", email);
    const hash = await derive(password, u?.salt ?? id(), 64);
    ensure(
      u?.hash && timingSafeEqual(hash, u.hash),
      "LOGIN",
      "Check your email and password",
      401,
    );
    return issue(u.id);
  }
  function user(uid) {
    const row = get("SELECT profile,cart,revision FROM users WHERE id=?", uid);
    const profile = JSON.parse(row.profile);
    profile.budget ??= Infinity;
    return {
      uid,
      profile,
      cart: JSON.parse(row.cart),
      revision: row.revision,
    };
  }
  function save(u, cart, profile = u.profile) {
    run(
      "UPDATE users SET cart=?,profile=?,revision=revision+1 WHERE id=?",
      JSON.stringify(cart),
      JSON.stringify(profile),
      u.uid,
    );
    run("DELETE FROM previews WHERE uid=?", u.uid);
  }
  function tx(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (e) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw e;
    }
  }
  function history(uid, orderId, after = -1) {
    return db
      .prepare(
        "SELECT * FROM orders WHERE uid=? AND (? IS NULL OR id=?) AND placed>? ORDER BY placed DESC,rowid DESC LIMIT 20",
      )
      .all(uid, orderId ?? null, orderId ?? null, after)
      .map(placedOrder);
  }
  function placedOrder(o) {
    return {
      ...JSON.parse(o.snapshot),
      order_id: o.id,
      placed_at: o.placed,
      status: o.cancelled
        ? "CANCELLED"
        : phases[Math.min(4, Math.floor((clock() - o.placed) / step))],
    };
  }
  // Group orders this diner joined. The host's address and account stay out.
  function joinedOrders(uid) {
    return db
      .prepare(
        "SELECT o.* FROM orders o JOIN group_orders g ON g.order_id=o.id WHERE g.uid=? ORDER BY o.placed DESC,o.rowid DESC LIMIT 20",
      )
      .all(uid)
      .map((row) => {
        const o = placedOrder(row);
        return {
          // Only the host may hold the real order ID.
          order_id: "group-" + o.group_id,
          group_id: o.group_id,
          restaurant: o.restaurant,
          items: o.items,
          total: o.total,
          eta_minutes: o.eta_minutes,
          placed_at: o.placed_at,
          status: o.status,
          joined: true,
        };
      });
  }
  return {
    groupEvents: new EventEmitter().setMaxListeners(0),
    all: (q, ...args) => db.prepare(q).all(...args),
    get,
    run,
    tx,
    register,
    login,
    googleLogin(subject, email, prefs) {
      const known = get(
        "SELECT uid FROM google_identities WHERE subject=?",
        subject,
      );
      if (known) return issue(known.uid);
      // Email alone is never proof of control of an existing local account.
      ensure(
        !get("SELECT id FROM users WHERE email=?", email),
        "EXISTS",
        "An account already uses that email. Sign in with its original method.",
        409,
      );
      const uid = id();
      run(
        "INSERT INTO users(id,email,profile) VALUES(?,?,?)",
        uid,
        email,
        JSON.stringify(prefs),
      );
      run("INSERT INTO google_identities VALUES(?,?)", subject, uid);
      return issue(uid);
    },
    clock,
    user,
    save,
    history,
    joinedOrders,
    // Everything a diner can follow: their own orders and the ones they joined.
    followed: (uid) =>
      [...history(uid), ...joinedOrders(uid)]
        .sort((a, b) => b.placed_at - a.placed_at)
        .slice(0, 20),
    preferences(uid) {
      return JSON.parse(
        get("SELECT data FROM preferences WHERE uid=?", uid)?.data ?? "{}",
      );
    },
    setPreferences(uid, values, forget) {
      run(
        `INSERT INTO preferences(uid,data,after_order)
      VALUES(?,?,?)
      ON CONFLICT(uid) DO UPDATE SET data=excluded.data,after_order=CASE WHEN ? THEN excluded.after_order ELSE preferences.after_order END`,
        uid,
        JSON.stringify(values),
        forget ? clock() : -1,
        Number(forget),
      );
    },
    recentOrders(uid) {
      return history(
        uid,
        null,
        get("SELECT after_order FROM preferences WHERE uid=?", uid)
          ?.after_order ?? -1,
      ).filter((o) => !o.group_id);
    },
    conversation(uid, name) {
      const row = get(
        "SELECT state FROM conversations WHERE uid=? AND name=? AND expires>?",
        uid,
        name,
        clock(),
      );
      return row ? JSON.parse(row.state) : {};
    },
    remember(uid, name, state) {
      tx(() => {
        run("DELETE FROM conversations WHERE expires<=?", clock());
        run(
          "INSERT OR REPLACE INTO conversations VALUES(?,?,?,?)",
          uid,
          name,
          JSON.stringify(state),
          clock() + 1800000,
        );
        run(
          "DELETE FROM conversations WHERE uid=? AND name NOT IN (SELECT name FROM conversations WHERE uid=? ORDER BY expires DESC LIMIT 12)",
          uid,
          uid,
        );
      });
    },
    ready() {
      try {
        tx(() => get("SELECT id FROM users LIMIT 1"));
        return true;
      } catch {
        return false;
      }
    },
    prune() {
      tx(() => {
        for (const table of [
          "group_rooms",
          "sessions",
          "previews",
          "login_challenges",
          "conversations",
        ])
          run("DELETE FROM " + table + " WHERE expires<=?", clock());
      });
    },
    close: () => db.close(),
    authenticate(token) {
      const session = get(
        "SELECT uid FROM sessions WHERE hash=? AND expires>?",
        digest(token),
        clock(),
      );
      ensure(session, "AUTH", "A valid bearer token is required", 401);
      return session.uid;
    },
    logout: (token) => run("DELETE FROM sessions WHERE hash=?", digest(token)),
  };
}
