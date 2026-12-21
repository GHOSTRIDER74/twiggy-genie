# Twiggy Genie

Order from 120 simulated restaurants across six Indian cities. Try “Something spicy under ₹300 in 30 minutes, no peanuts” in Genie or connect an MCP client directly. Both use the same eight tools and the same checkout rules.

![Genie on desktop with the chat composer, food suggestions and empty cart](docs/genie.png)

[Architecture](ARCHITECTURE.md) · [Demo and walkthrough](docs/WALKTHROUGH.md) · [Local LLM results](eval-local.json) · [Rules-only baseline](eval-results.json)

## Run locally

Use Node.js 24 and npm. No external database or AI key is required.

```sh
git clone https://github.com/GHOSTRIDER74/twiggy-genie.git
cd twiggy-genie
npm ci
npm run seed
npm test
npm start
```

Open [Genie](http://localhost:3000). The initial guest profile is vegetarian in Bengaluru with a ₹500 limit. Open **Edit** to change preferences, address or coordinates. Use **Sign in → Create account** for a persistent login identity. A guest and a registered user have separate carts. Use demo addresses. No payments or real deliveries occur.

The seed command downloads [the original dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip), checks its SHA-256 and extracts the three JSON files. For offline seeding, run `npm run seed -- path/to/original.zip`. The app loads the catalogue in memory. SQLite persists accounts, sessions, carts, approvals and orders in `twiggy.sqlite`.

## Run a real model locally

The app works with no model configured. To enable [Qwen3 4B Instruct](https://ollama.com/library/qwen3:4b-instruct), install Ollama. If an Ollama server is already running, use that instance. Otherwise run `npm run model` in its own terminal. This starts a loopback service and reuses the project’s `.tmp/models` cache if present. In another terminal, run `ollama pull qwen3:4b-instruct` once, then copy [.env.example](.env.example) to `.env` if you have no local settings. Restart with `npm start`.

The local model suggests known dishes for descriptions like “a crispy fermented crepe stuffed with potato”. Genie resolves those suggestions through authenticated MCP calls. For recommendations, comparisons and previews, the browser renders provider text deltas as they arrive. The server supplies the exact item list, prices, ETA and approval text. Critical actions, safety refusals and simple clarifications run in code. A model outage falls back to menu-based assistance.

## Try the conversation

| Say                                      | What to look for                                         |
| ---------------------------------------- | -------------------------------------------------------- |
| Show me options under ₹300               | A numbered selection. The cart stays unchanged.          |
| The second one                           | A cart preview with the dish, ETA, total and address.    |
| Make it two                              | An updated preview if both portions fit the limit.       |
| Swap the paneer for something less spicy | A milder replacement when available.                     |
| Yes                                      | Checkout only while the last preview is valid.           |
| My usual                                 | Preview the most recent non-cancelled single-item order. |

Ask “Show me spicy options under ₹300 in 30 minutes, no peanuts”, then “Which gets here fastest?” and “Take the fastest one”. Try “How much would three cost?” for a quote without changing the cart. For a combined order, set your profile budget to ₹1,000 and ask “Order two masala dosas and one idli sambar”. Both dishes must fit at one open restaurant. The cart updates in one transaction.

Use **Clear** to empty a cart. **New chat** resets conversation context and keeps the cart. The chat streams replies and expandable tool traces. Order updates arrive over SSE. The microphone puts a transcript in the composer for review. The speaker reads replies aloud. Browser support and permissions vary. Some browsers send speech to a recognition service. Try “kuch teekha 300 ke andar” for basic Hinglish.

## Google sign-in

With no Google configuration, the local demo offers guest access and email/password accounts. The browser test supplies a mock Google Identity Services client and mock verifier only inside that test. To enable the real button, register a [Google Identity Services web client](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) for the JavaScript origin `http://localhost:3000`, add `GOOGLE_CLIENT_ID` to `.env`, restart and open that exact origin. No OAuth client secret is required for this ID-token flow. Google sign-in has been tested with mocks only.

The browser uses an HttpOnly session cookie and a same-origin request header. Google verification checks identity, expiry, audience, email verification and a single-use nonce. Existing email accounts are never auto-linked. The external MCP endpoint always requires its own bearer header.

## Connect an MCP client

Use Streamable HTTP at `http://localhost:3000/mcp`. Mint a new identity with the following request. The response is `{"token":"..."}`. Use that token as `Authorization: Bearer TOKEN` on every request. Tokens expire after 24 hours.

```http
POST /api/eval/token
Content-Type: application/json

{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
```

Supported diets are `veg`, `jain`, `eggetarian` and `nonveg`. Cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. Allergens are `peanut`, `tree_nut`, `dairy`, `egg`, `soy`, `gluten` and `shellfish`. Unknown tags are rejected. Optional profile fields include `address`, `lat` and `lng`. Supply coordinates as a pair. A text address alone uses the city centre for ETA.

With the server running, use a second PowerShell terminal. This flow was checked with the official MCP Inspector CLI.

```powershell
$base = "http://localhost:3000"
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$auth = Invoke-RestMethod "$base/api/eval/token" -Method Post -ContentType application/json -Body $body
npx @modelcontextprotocol/inspector --cli "$base/mcp" --transport http --header "Authorization: Bearer $($auth.token)" --method tools/list
```

| Tool               | Example arguments                                   |
| ------------------ | --------------------------------------------------- |
| search_restaurants | `{"min_spice":4,"max_price":300,"max_eta":30}`      |
| get_menu           | `{"restaurant_id":"R085","veg":true}`               |
| add_to_cart        | `{"dish_id":"D2114","quantity":1}`                  |
| view_cart          | `{}`                                                |
| preview_order      | `{}`                                                |
| place_order        | `{"confirmation_id":"FROM_PREVIEW"}` after approval |
| track_order        | `{"order_id":"FROM_PLACE"}`                         |
| cancel_order       | `{"order_id":"FROM_PLACE"}` before preparation      |

Search also accepts `query`, `cuisine`, `min_rating`, `open_only`, `min_price`, `diet`, `exclude_allergens` and `max_spice`. All dish filters apply to the same dish. Cart edits support `mode: "set"` for absolute quantities, zero for removal, `mode: "clear"` and `replace_dish_id` for atomic swaps. An optional `expected_revision` prevents stale writes.

Show the preview and ask before calling place_order. The latest preview expires after five minutes. A cart or profile edit invalidates it. Above ₹2,000 the first placement attempt returns `CONFIRM_AGAIN`. Ask again, then retry with the same ID and `confirm_high_value: true`. The first attempt cannot skip this challenge. The profile budget always applies.

## HTTP API

| Method and path                | Purpose                                                                      |
| ------------------------------ | ---------------------------------------------------------------------------- |
| GET /health, GET /api/options  | Health and supported profile values                                          |
| POST /api/auth/signup          | JSON with email, password of 10–128 characters and profile                   |
| POST /api/auth/login           | Email and password, returns a token                                          |
| POST /api/logout               | Revoke the current bearer token                                              |
| GET or PUT /api/profile        | Fetch or replace a profile. Saving clears the cart.                          |
| POST /api/commerce/{tool_name} | Same argument object and result as each MCP tool                             |
| GET /api/cart, GET /api/orders | Current cart and last 20 orders                                              |
| POST /api/chat                 | JSON with text and optional conversation ID. Streams newline-delimited JSON. |
| GET /api/events                | Bearer-authenticated SSE for cart and recent order changes                   |

The web client initializes a guest session through `POST /api/auth/session`. Authenticated users can restore recent turns through `GET /api/chat/history?conversation=ID`. The demo has no billing or password-account email verification.

## Measured results

Run `npm run eval` to replace [eval-results.json](eval-results.json) with a local run. The script starts an isolated server with in-memory SQLite, creates one token per supplied intent, sends chat turns over HTTP, checks cart and orders, then sends “yes” only for a preview. The verifier uses the original JSON fixtures independently of the commerce filters.

| Metric                                    | Local run on Node 24.15 |
| ----------------------------------------- | ----------------------: |
| Task success                              |           35/40 (87.5%) |
| Cases with measured constraint violations |                    0/40 |
| Mean MCP calls per task                   |                    3.95 |
| Mean elapsed time per task                |                25.10 ms |
| Model cost per task                       |                      $0 |

The table reports the model-disabled baseline. The [Qwen-enabled run](eval-local.json) scored **35/40** with **zero measured violations**, 3.95 calls per task, 883.15 ms mean elapsed time across all 40 tasks and $0 external model spend. The first cold request took 11.74 seconds. All 17 previews streamed model text with zero fallbacks. The other 23 tasks were handled by application logic. These assertions check the transaction outcome and catalogue constraints. They do not certify every adjective generated by the model.

| Command                | What it verifies                                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `npm test`             | 26 automated tests covering commerce, MCP, persistence, model streaming and authentication                 |
| `npm run test:live`    | Eight-turn live model scenario including comparisons, a blocked edit and a description without a dish name |
| `npm run eval:local`   | All 40 supplied tasks against a locally configured model                                                   |
| `npm run browser`      | Desktop and phone smoke tests with mocked Google sign-in                                                   |
| `npm run browser:live` | Real partial replies, refresh recovery and visible composer on a running local demo                        |

Each evaluation produced 17 simulated orders, six clarification questions and 17 refusals. Twelve refusals satisfied the expected outcome. Five count as misses. Pune and Delhi do not list biryani restaurants for cases 5, 15 and 29. Mumbai and Hyderabad do not list dessert restaurants for cases 20 and 34. Case 5 also constrains ten portions to ₹400. A separate test exercises the second approval with a feasible ₹2,000+ order. Case 6 names an absent venue. Separate tests inspect all eight real injected descriptions.

Elapsed time includes streamed output, tool calls, follow-up confirmation and HTTP verification after token issuance. The baseline uses the local parser with model assistance disabled. Costs exclude compute and hosting. These figures describe the supplied cases only. For the browser smoke test, run `npm run browser` with Chrome installed, or set `BROWSER_CHANNEL=msedge` for Edge.

## Optional model and hosting

For a hosted model, set `CHAT_COMPLETIONS_URL` to an HTTPS OpenAI-compatible chat completions endpoint, `CHAT_MODEL` to a model with streaming and function calls, and `CHAT_API_KEY` in the server environment. The configured provider can receive the current request and up to two preceding user messages for semantic matching. Use demo information only. The verified live setup uses local Ollama. Hosted providers and costs have not been tested.

The Dockerfile prepares a single-instance service. Build with `docker build -t twiggy-genie .` and run with `docker run --rm -p 7860:7860 -v twiggy-data:/app/data twiggy-genie`. For a host, use HTTPS, set `PUBLIC_ORIGIN` to the external origin when behind a proxy, set `HOST=0.0.0.0` and `PORT`, and point `DB_PATH` to a writable persistent location. Preserve streaming responses. No public deployment has been made.
