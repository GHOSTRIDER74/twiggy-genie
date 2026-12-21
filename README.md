# Twiggy Genie

Order from 120 simulated restaurants across six Indian cities. Try “Something spicy under ₹300 in 30 minutes, no peanuts” in Genie or connect an MCP client directly. Both use the same eight tools and the same checkout rules.

![Genie on desktop with the chat composer, food suggestions and empty cart](docs/genie.png)

[Architecture](ARCHITECTURE.md) · [Demo and walkthrough](docs/WALKTHROUGH.md) · [Hybrid results](eval-hybrid.json) · [Local LLM results](eval-local.json) · [Rules-only baseline](eval-results.json)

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

## Configure Genie

Copy [.env.example](.env.example) to `.env` if you have no local configuration. Keep keys on the server. Restart after changing settings.

| Setting | Behavior |
| --- | --- |
| `GENIE_MODE=hybrid` | Uses Gemini 3.5 Flash-Lite first, then GPT-OSS 120B on Groq for failed inference. Missing keys skip that service. |
| `GENIE_MODE=local` | Sends model traffic only to Qwen on Ollama at 127.0.0.1:11434. |
| `GENIE_MODE=off` | Runs the parser, verified menu and checkout without model calls. |
| `GENIE_MODE=custom` | Uses the single OpenAI-compatible endpoint configured in `CHAT_*`. |

Add `GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/apikey) and `GROQ_API_KEY` from [Groq Console](https://console.groq.com/keys) for hybrid mode. Run `npm start`. With no mode set, a cloud key selects hybrid. Otherwise Genie checks for an existing custom configuration. With no usable models, menu search and checkout still work.

Cloud matching can send the current message and two preceding user messages to the primary provider and, on failure, the backup. Use synthetic details. Genie sends qualitative dish facts for generated commentary. The browser displays the final writer and the trace shows provider attempts. Each attempt is bounded to seven seconds for Gemini and 6.5 seconds for Groq. Timers apply separately to matching and writing. Selecting `unsure` ends matching without another model guessing.

## Run a real model locally

The app works with no model configured. To enable [Qwen3 4B Instruct](https://ollama.com/library/qwen3:4b-instruct), install Ollama. If an Ollama server is already running, use that instance. Otherwise run `npm run model` in its own terminal. This starts a loopback service and reuses the project’s `.tmp/models` cache if present. In another terminal, run `ollama pull qwen3:4b-instruct` once, then copy [.env.example](.env.example) to `.env` if you have no local settings. Launch with `npm run start:local` to force local inference even if `.env` also contains cloud keys.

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

After browsing, try “Tell me about the second one”, “How much for two of the second one?” or “Only under ₹250”. Quotes and details leave the cart alone. “Kaunsa sabse jaldi aayega?” compares delivery times. “Wahi wala” selects the unique winner. If several options tie, Genie asks for the option number. Any new question invalidates earlier checkout consent.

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
| Mean elapsed time per task                |                35.63 ms |
| Model cost per task                       |                      $0 |

The table reports the model-disabled baseline. The [Qwen-enabled run](eval-local.json) scored **35/40** with **zero measured violations**, 3.95 calls per task, 637.70 ms mean elapsed time across all 40 tasks and $0 external model spend. The first request took 2.15 seconds. All 17 previews streamed model text with zero fallbacks. The other 23 tasks were handled by application logic. These assertions check the transaction outcome and catalogue constraints. They do not certify every adjective generated by the model.

The [hybrid run](eval-hybrid.json) scored **35/40** with **zero measured violations**, 3.95 MCP calls per task and a mean of 1,555.45 ms across 40 tasks. Gemini supplied 15 of the 17 streamed introductions. Groq completed cases 23 and 27 after the first provider failed. Both still returned one verified receipt. The estimated cost of reported usage was $0.00179715. The two failed attempts lacked usage reports, so the full cost and average cost are unknown.

| Command                | What it verifies                                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `npm test`             | 38 automated tests covering commerce, MCP, persistence, model streaming and authentication                 |
| `npm run test:live`    | Eight-turn live model scenario including comparisons, a blocked edit and a description without a dish name |
| `npm run eval:local`   | All 40 supplied tasks against a locally configured model                                                   |
| `npm run test:groq` | Simulates a Google outage and verifies matching and streaming using a live Groq key |
| `npm run test:qwen` | Checks the local-only route against a running Ollama instance |
| `npm run eval:hybrid` | Runs all 40 cases with configured cloud providers, logs usage and may incur API charges |
| `npm run browser:stream` | Tests a partial reply, a single-burst retry, history and reduced motion in headless Chrome |
| `npm run browser`      | Desktop and phone smoke tests with mocked Google sign-in                                                   |
| `npm run browser:live` | Real partial replies, refresh recovery and visible composer on a running local demo                        |

Each evaluation produced 17 simulated orders, six clarification questions and 17 refusals. Twelve refusals satisfied the expected outcome. Five count as misses. Pune and Delhi do not list biryani restaurants for cases 5, 15 and 29. Mumbai and Hyderabad do not list dessert restaurants for cases 20 and 34. Case 5 also constrains ten portions to ₹400. A separate test exercises the second approval with a feasible ₹2,000+ order. Case 6 names an absent venue. Separate tests inspect all eight real injected descriptions.

Elapsed time includes streamed output, tool calls, follow-up confirmation and HTTP verification after token issuance. The baseline uses the local parser with model assistance disabled. Costs exclude compute and hosting. These figures describe the supplied cases only. For the browser smoke test, run `npm run browser` with Chrome installed, or set `BROWSER_CHANNEL=msedge` for Edge.

## Cost and streaming notes

`npm run eval:hybrid` runs the same in-memory test with live model calls. It counts the final cumulative usage report once per request and prices known models using standard USD rates per million tokens. The estimates use [Google pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite) at $0.30 input and $2.50 output and [Groq pricing](https://console.groq.com/docs/model/openai/gpt-oss-120b) at $0.33 input, $0.17 cached input and $0.71 output. Free tiers and billing adjustments may change actual charges. A task with missing usage or unknown pricing gets a null cost. In that case see `reportedUsageUSD` for the measured portion. The short wait between cloud requests is excluded from per-task latency.

The chat endpoint emits newline-delimited JSON. A `model` event names the matching or writing attempt. A writing retry clears provisional text. A final `fallback` clears it and retains the verified menu or receipt. The browser buffers fast bursts, follows grapheme boundaries and shows text immediately when reduced motion is enabled. The trace records model attempts separately from MCP calls.

## Optional model and hosting

For a hosted model, set `CHAT_COMPLETIONS_URL` to an HTTPS OpenAI-compatible chat completions endpoint, `CHAT_MODEL` to a model with streaming and function calls, and `CHAT_API_KEY` in the server environment. The configured provider can receive the current request and up to two preceding user messages for semantic matching. Use demo information only. Set `GENIE_MODE=custom` when using this configuration alongside cloud keys.

The Dockerfile prepares a single-instance service. Build with `docker build -t twiggy-genie .` and run with `docker run --rm -p 7860:7860 -v twiggy-data:/app/data twiggy-genie`. For a host, use HTTPS, set `PUBLIC_ORIGIN` to the external origin when behind a proxy, set `HOST=0.0.0.0` and `PORT`, and point `DB_PATH` to a writable persistent location. Preserve streaming responses. No public deployment has been made.
