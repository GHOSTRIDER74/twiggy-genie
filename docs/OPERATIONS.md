# Running Twiggy in production

Run one Node 24 process per database. Use a durable local filesystem or a persistent block volume mounted by one host. [SQLite WAL](https://www.sqlite.org/wal.html) requires shared memory on the same machine. Avoid network shares and ephemeral container storage. Keep the directory private to the service user. It contains identity, address, order and session data.

## First installation

Set `NODE_ENV=production`, `PUBLIC_ORIGIN` to the exact HTTPS origin and `DB_PATH` to an absolute path on a persistent mount. Production startup requires an existing Twiggy file with the expected tables. If the file disappears, check the mount and recover the existing data before restarting. Running initialization automatically on every boot would hide an empty replacement volume.

For a new Docker installation with a TLS proxy on the host, replace the example origin and supply provider credentials through the hosting environment. This example intentionally starts in rules-only mode. Use `GENIE_MODE=hybrid` with `GEMINI_API_KEY` and `GROQ_API_KEY` supplied by the host for cloud inference.

```sh
docker build -t twiggy-genie .
docker volume create twiggy-data
docker run --rm -v twiggy-data:/app/data twiggy-genie npm run db:init
docker run -d --name twiggy --stop-timeout 45 --restart unless-stopped \
  -v twiggy-data:/app/data -p 127.0.0.1:7860:7860 \
  -e PUBLIC_ORIGIN=https://twiggy.example -e GENIE_MODE=off twiggy-genie
```

Reuse the same named volume for upgrades. For a native service run `npm ci --omit=dev`, `npm run seed`, then `npm run db:init` once for a new database and `node src/server.js` on each start. The database directory must already exist and allow SQLite to create its WAL and shared-memory files. For an existing installation point DB_PATH at the original database and skip initialization. Keep backups outside the repository and web root.

## Network and request limits

Expose HTTPS through a proxy. Preserve the Authorization header, disable response buffering on chat and event routes, and allow long-lived SSE. Keep the internal port private. Set `TRUSTED_PROXIES` only to the comma-separated literal IP addresses of trusted proxies as seen by Node. Configure them to overwrite incoming forwarding headers. Without this setting rate limits use the immediate peer, which can group visitors behind the same proxy. See [Express proxy configuration](https://expressjs.com/en/guide/behind-proxies.html). When a client sends Origin, it must match PUBLIC_ORIGIN. MCP clients can omit Origin and must send their bearer token.

| Setting | Production default | Applies to |
| --- | ---: | --- |
| AUTH_PER_MINUTE | 80 | Auth routes per IP |
| LOGIN_PER_MINUTE | 15 | Login, signup, guest and Google routes combined per IP |
| EVAL_PER_MINUTE | 80 | Test identities per IP |
| API_PER_MINUTE | 300 | Authenticated API requests per user, plus 5× this limit per IP before auth |
| MCP_PER_MINUTE | 600 | HTTP requests per user including SDK initialization, plus 10× this limit per IP before auth |
| CHAT_PER_MINUTE | 30 | Chat turns per user |
| SPEECH_PER_MINUTE | 20 | Spoken replies per user, plus 6× this limit across users |
| CHAT_IP_PER_MINUTE | 100 | Chat requests per IP |
| CHAT_TOTAL_PER_MINUTE | 300 | Chat requests across users |
| CHAT_CONCURRENCY | 16 | Concurrent turns across all users, one per user |
| STREAMS_PER_USER | 5 | Simultaneous order streams per user |
| STREAMS_TOTAL | 150 | Simultaneous order streams across the service |

Limits are positive integers. Counters live in the process and reset on restart. Each chat can make several MCP calls and provider requests. Configure provider spending limits independently. The required test-token endpoint creates disposable identities. Monitor disk usage and set a retention policy before accepting real user data. The cleanup task removes expired sessions, previews, Google challenges and conversations every 15 minutes. It preserves accounts and orders.

## Backup and restore

Use `npm run db:backup -- /private/backups/twiggy-001.sqlite` with the service's DB_PATH. The command uses [Node's online SQLite backup API](https://nodejs.org/docs/latest-v24.x/api/sqlite.html#sqlitebackupsource-destination-options), checks integrity and foreign keys, and refuses to overwrite any existing target or SQLite sidecars. Choose a fresh filename per snapshot. On a Docker host mount a separate backup directory writable by the node user into the backup job. Schedule regular snapshots on the host and store encrypted copies off the live volume. The app does not schedule or upload backups.

To recover, stop traffic and the service. Preserve the current database and sidecars. Set DB_PATH to a **new** file on the persistent volume and run `npm run db:restore -- /private/backups/twiggy-001.sqlite`. Restart with that same new DB_PATH. Restoring rolls the data back to the snapshot. Reconcile newer orders before accepting traffic. Restore removes all sessions, active group rooms and their invitations, pending confirmations, Google challenges and chat state to avoid reviving old authorizations. Registered users can sign in again. Anonymous sessions lose access. A routine restart keeps unexpired sessions and previews.

## Health and incidents

- `GET /health` confirms that HTTP is responding. `GET /ready` checks a SQLite transaction and returns 503 during shutdown or database failure. It does not contact an LLM.
- SIGTERM and SIGINT stop new API work, end tracking streams and allow active chat turns up to 30 seconds for their internal MCP calls. Allow at least 40 seconds before forced termination.
- HTTP 429 includes Retry-After. HTTP 503 indicates temporary unavailability. Check orders and cart state before resubmitting a write after an interruption. Use the X-Request-Id response header or chat reference to match a failure to its server log.
- Run `npm run test:production` in a test checkout. The suite uses temporary databases, synthetic accounts, an actual MCP client and the Node production startup path. It exercises restart and restore independently of any public deployment.
