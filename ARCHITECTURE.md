# How Twiggy handles an order

One Node process serves three interfaces. The browser talks to Genie, Genie acts as an MCP client, and the MCP server invokes the same commerce functions as the HTTP API.

```mermaid
flowchart LR
  B[Browser] -->|POST chat| G[Genie]
  B -->|GET explore| T[Read-only city catalogue]
  T --> D
  T --> S
  G -->|Read-only suggestions and text| AI[Model router]
  AI -->|Hybrid| P[Gemini]
  AI -->|Hybrid retry| F[Groq]
  AI -->|Local mode| Q[Qwen via Ollama]
  G -->|SDK client over loopback HTTP| M[MCP server]
  X[External MCP client] -->|Bearer + POST /mcp| M
  M --> C[Commerce functions]
  R[REST client] -->|POST /api/commerce/tool| C
  C --> S[(SQLite)]
  C --> D[Catalogue in memory]
  S --> E[Status simulator]
  E -->|SSE| B
```

## Data model

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : authenticates
  USERS ||--o| PREVIEWS : reviews
  USERS ||--o{ ORDERS : places
  USERS ||--o{ GROUP_ROOMS : hosts
  USERS ||--o| GROUP_MEMBERS : joins
  GROUP_ROOMS ||--o{ GROUP_MEMBERS : contains
  PREVIEWS ||--o| GROUP_APPROVALS : scopes
  GROUP_ROOMS {
    text id PK
    text host FK
    text restaurant
    text invite_hash UK
    integer expires
    integer revision
    text order_id FK
  }
  GROUP_MEMBERS {
    text uid PK
    text room FK
    integer seat
    text label
    text cart
  }
  GROUP_APPROVALS {
    text token PK
    text room
  }
  USERS ||--o{ CONVERSATIONS : owns
  USERS ||--o| PREFERENCES : saves
  USERS ||--o| GOOGLE_IDENTITIES : links
  RESTAURANTS ||--|{ DISHES : lists
  USERS {
    text id PK
    text email UK
    text profile
    text cart
    integer revision
  }
  PREVIEWS {
    text uid PK
    text token UK
    integer revision
    integer expires
    integer high
  }
  ORDERS {
    text id PK
    text uid FK
    text snapshot
    integer placed
    integer cancelled
  }
```

Restaurants and dishes come from the pinned JSON catalogue. Cart lines reference dish IDs. At checkout, the service recalculates totals from the catalogue and records an order snapshot. SQLite stores profile and cart JSON on each user row. The revision binds checkout to a specific cart and profile. Conversations use the owner and conversation name as a composite key. Session rows store the token digest.

## Trade-offs

| Decision                                                       | Benefit                                                                       | Cost or limitation                                                                                                         |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Single SQLite instance with a durable volume                   | One transaction can validate a preview, place an order and clear the cart     | The service needs a persistent filesystem. Scaling to multiple replicas would require shared coordination and rate limits. |
| Shared Streamable HTTP MCP endpoint                            | An external client can independently inspect the same cart Genie just changed | Loopback HTTP adds calls. A third-party client must obtain human consent before using a preview.                           |
| Rules for mutations and optional models for matching and prose | Checkout still works during an inference outage                               | Unfamiliar phrasing can require clarification. Model output is limited to allowed fields and commentary.                   |
| Raw catalogue as the source of truth                           | Reproducible checks across all six cities                                     | Missing listings stay unavailable. Nutrition quantities and cross-contact cannot be verified.                              |
| Elapsed-time simulator with SSE                                | Restarts preserve order progress without a background queue                   | Status changes arrive on the next polling interval and there is no real dispatch.                                          |

## Where to read the code

| Module                               | Responsibility                                                                                         |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| [app.js](src/app.js)                 | Authentication, profile updates, public endpoints and HTTP errors                                      |
| [catalog.js](src/catalog.js)         | Field allowlist, user constraints, search and distance                                                 |
| [store.js](src/store.js)             | Accounts, sessions, transactions and simulated status                                                  |
| [commerce.js](src/commerce.js)       | Input and output schemas, invariants, checkout and cancellation                                        |
| [mcp.js](src/mcp.js)                 | Authenticated, stateless Streamable HTTP transport                                                     |
| [client.js](src/client.js)           | Official MCP client used by Genie                                                                      |
| [chat.js](src/chat.js)               | Conversation isolation, streamed messages and SSE                                                      |
| [intent.js](src/intent.js)           | Reads the dish, limits and quantity from a message                                                     |
| [genie.js](src/genie.js)             | Runs one chat turn as an ordered list of steps                                                         |
| [turn/](src/turn)                    | The steps: approval, order tracking, cart edits, picks, limits, search and results                     |
| [models.js](src/models.js)           | Cloud failover, time limits and local-only selection                                                   |
| [choices.js](src/choices.js)         | Follow-up references, option comparisons and quotes                                                    |
| [stream.js](public/stream.js)        | Browser buffering, cancellation and reduced motion                                                     |
| [food-intent.js](src/food-intent.js) | Typed discovery requests and intersection with chat restrictions                                       |
| [memory.js](src/memory.js)           | Saved tastes, recurring orders and ranking                                                             |
| [phrases.js](src/phrases.js)         | Rewrites everyday wording, Hinglish and misspellings into the plain English the parser reads           |
| [commands.js](src/commands.js)       | Finds a known command inside polite or spoken words, such as “I would like to order my usual”          |
| [guard.js](src/guard.js)             | Hears allergies, diets and rejected dishes in any wording, and spots tampering and impossible requests |
| [venues.js](src/venues.js)           | Lists restaurants and opens the one the diner picks                                                    |
| [trip.js](src/trip.js)               | Splits one request over up to three restaurants and tracks the linked orders                           |
| [weather.js](src/weather.js)         | Cached city forecast and dish-name hints                                                               |
| [speech.js](src/speech.js)           | Turns a reply into audio with Gemini, caches it and rests models that are out of quota                 |
| [foryou.js](src/foryou.js)           | Ranks the For you page and explains each pick                                                          |
| [recommender.js](src/recommender.js) | Optional, constrained dish suggestion                                                                  |
| [public/app.js](public/app.js)       | UI, account controls, cart and tracking                                                                |
| [public/talk.js](public/talk.js)     | Hands-free turns between the microphone and the speaker                                                |
| [public/voice.js](public/voice.js)   | Dictation, spoken replies and voice choice                                                             |

## One chat turn

`turn` in [genie.js](src/genie.js) runs a fixed list of small steps. Each step either answers the message, which ends the turn, or notes what it learned on a shared turn object and passes the message on. The order carries the safety rules. The saved preview is removed from the chat first, so only the message right after it can approve it. `approve` is the only step that calls `place_order`. Tracking and cancelling come next, then edits, then search.

| File in [turn/](src/turn)                                          | Steps                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------ |
| [approve.js](src/turn/approve.js)                                  | Yes, no, ok and skipping a linked order                      |
| [orders.js](src/turn/orders.js), [repeat.js](src/turn/repeat.js)   | Tracking, cancelling and ordering a usual again              |
| [cart.js](src/turn/cart.js), [basket.js](src/turn/basket.js)       | Reading and editing the cart, previews and linked orders     |
| [picks.js](src/turn/picks.js)                                      | Choices from the last list                                   |
| [limits.js](src/turn/limits.js), [request.js](src/turn/request.js) | Restrictions, then the dish and quantity asked for           |
| [several.js](src/turn/several.js), [places.js](src/turn/places.js) | Several foods in one message, comparisons and restaurants    |
| [mood.js](src/turn/mood.js), [target.js](src/turn/target.js)       | Cravings, weather and what an edit is about                  |
| [search.js](src/turn/search.js), [results.js](src/turn/results.js) | Menu search, ranking, the numbered list and explained misses |
| [talk.js](src/turn/talk.js), [replies.js](src/turn/replies.js)     | Greetings, side questions and shared wording                 |

## Identity and isolation

Each test token creates a user, including when two profiles are identical. A registered account stores a salt and scrypt password hash. Session records store a SHA-256 digest of a random 192-bit bearer token. The browser stores a conversation identifier in session storage and sends the session token in an HttpOnly, SameSite=Lax cookie scoped to /api. Cookie authentication requires the X-Twiggy-Web header. The external /mcp route accepts bearer authentication only. Logout revokes the server-side session.

The authenticated request supplies the owner. A tool cannot supply a user ID. Database lookups scope orders and previews to that owner. A profile replacement clears cart lines and bumps the revision. SQLite uses WAL and immediate transactions. A cart contains only dish IDs and quantities. The service resolves unit prices from the pinned catalogue on every mutation.

[identity.js](src/identity.js) verifies Google identity tokens with the official Google library and validates the nonce against a five-minute SQLite challenge bound to a random HttpOnly cookie in the same browser. No account exists until the token is verified. It then maps the verified Google subject to a local user. A new Google account stays closed to every route, including MCP, until its owner saves a food profile. Account rotation revokes the prior browser token. The Google mock lives in the test harness.

## What the catalogue guarantees

The source ZIP is checked against a pinned digest. Restaurant objects cross an explicit field allowlist. Descriptions are omitted entirely, including all eight injection strings. They never enter tool results, instructions, the optional model or the browser. Dish names are data. The UI escapes catalogue and user strings.

MCP search and ordering stay within the profile city. `get_menu` can read any city, filtered by the same profile, and estimates travel from that city's centre. Adding a remote dish fails with `LOCATION`. The profile and optional filters must both accept a dish. Jain requires vegetarian and Jain-friendly labels. Eggetarian permits vegetables and egg. Declared allergens veto every diet. The budget is a hard ceiling on the entire cart. Website accounts start without one. The API sends that as `null` and the server compares against Infinity. Evaluation tokens default to ₹500 when the field is omitted. A chat budget can make the ceiling lower. Closed venues use the supplied is_open flag, independently of wall time. The app permits a single restaurant per order. A request that needs more becomes linked orders.

Travel time is the ceiling of great-circle distance in kilometres multiplied by 60/25. The default origin is the arithmetic mean of restaurant coordinates in the selected city. A pair of profile coordinates overrides it. Text addresses are delivery labels. A single dish ETA is prep plus travel. Parallel kitchen preparation makes a cart ETA the longest prep plus one trip. No extra fees are simulated.

The parser operates on the dataset's vocabulary. Unusual phrasing can be misunderstood. This simulator relies on dataset allergen labels and has no cross-contact or kitchen verification.

## Catalogue coverage and unavailable requests

[Explore](src/explore.js) serves a read-only city snapshot. One request includes 20 venues with 25 structured dishes each. The browser applies search and filters to those rows. Switching the browsing city has no write path. For remote venues, the estimate uses the destination city centre. Each eligible recommendation fits the current restaurant, remaining order budget, user profile and active chat limits. The same preference ranker powers Genie and Explore.

The source JSON contains 430 records at spice level zero despite the documented 1–5 range. The schema, comparator, profile maximum and tool output all use inclusive 0–5. An omitted maximum means 5. An explicit zero stays zero throughout extraction and commerce. The profile limit is checked again for each cart line.

For a menu action the browser posts an optional `explore` object with `restaurant_id`, optional `dish_id`, and an `ask` or `add` action. The server checks the ID pair, re-reads the cart and obtains the current local MCP menu. Ask is read-only. Add requires a specific eligible listing, the observed cart revision and a fresh preview. The browser cannot supply a price or confirmation through this object.

When the search has no result, [availability.js](src/availability.js) checks the structured catalogue to explain which condition eliminated the last candidate. This can distinguish a missing dish from a closed venue, a diet conflict, a per-portion budget shortfall or an ETA miss. Only MCP results can become selectable alternatives. A refusal clears the pending chat approval. A follow-up search for other dishes preserves the active restrictions.

## Recommendations across turns

[goals.js](src/goals.js) detects food preferences from English and Hinglish and scores eligible dish names for clues about ingredients, texture, portion and occasion. The catalogue has no nutrition measurements. Genie explains which clues it used and declines comparisons by amount. A numeric nutrient target clears any pending approval and blocks edits through that chat, including selections from Explore. “Show unverified ideas” explicitly releases the target while preserving other filters. This state belongs to the conversation. It does not add nutritional data to the commerce API.

[dialogue.js](src/dialogue.js) handles follow-up questions, refusals and plans for two diners. A pair must come from one venue, fit the remaining budget and respect the same diet and allergen filters. With split heat preferences, one dish must be at most 2/5 and the other at least 4/5, both within the profile maximum. “Add both” checks the cart revision and submits a single atomic edit with `additional_items`. A fresh preview follows. Questions, hypothetical edits and quoted approval cannot place the order.

## When Genie asks

1. A standalone affirmative can use only the current conversation’s pending preview. An unrelated turn discards that pending approval.
2. Missing targets such as “make it two” with an empty cart trigger one clarifying question.
3. Browsing collects up to three compatible options. Selection checks the cart revision. An unavailable item can produce a suggested alternative. Neither step writes a substitution automatically.
4. For a direct request, Genie calls search and menu, ranks by dish rating and ETA, then edits and previews. It retains parsed budget and diet restrictions across follow-ups. The optional recommender has a single allowlisted function and cannot issue commerce calls.
5. Only a subsequent affirmative attempts placement. Above ₹2,000 the server requires a second exchange. A second affirmative sends the explicit flag.

Almost all actions flow through the same MCP client. Genie uses the authenticated profile and recent order history as context for preferences and “my usual”. The final cart payload and SSE snapshots are direct owner-scoped reads. No bearer token or confirmation ID appears in the chat trace.

### Time-based ranking and numbered cards

[Meal windows](src/meals.js) use the server clock in Asia/Kolkata. Explicit meal names take precedence over the current hour. A named meal narrows the already eligible set when there are matches. Otherwise the agent labels alternatives. For automatic picks the meal is a ranking hint after explicit priorities and personal preferences. The catalogue has no meal tags, so these rules use dish name families. Time of day never changes `is_open` or bypasses an MCP filter.

[Card data](src/cards.js) comes from the numbered choices and the pinned catalogue, independently of model prose. The final chat event contains the plain response for text clients and a structured list for the browser. A click sends the list ID and position with the same “Option N” turn as a typed choice. The server checks the list against the authenticated conversation before resolving the number. This prevents a stale tab from choosing a different dish at the same position. The personal and group paths still verify cart revisions, quantities and permission to write. The list ID cannot authorize checkout.

## Everyday wording

[phrases.js](src/phrases.js) runs before the parser. It turns “300 tak”, “300 max” and “for 300 or less” into “under 300”, reads an intolerance as an exclusion and maps Hinglish, common Hindi words and misspellings to menu words. Restaurant names are masked first, so “Dragon Hub 67” is never read as a price.

[guard.js](src/guard.js) reads what a diner rules out. It can only narrow a search or stop a turn. It never adds to a cart or approves an order. If a message names an allergen for no clear reason, Genie asks “Should I leave out dairy?” instead of guessing. “I don’t eat meat” and “I don’t eat chicken” last for the whole chat, like an allergy. The menu tools have no filter for a rejected dish, so `guarded` applies it to their results. A “yes” with a question mark or a time, such as “yes at 7 pm”, never places an order.

`agreed` in [phrases.js](src/phrases.js) decides whether a reply to a preview is a clear go-ahead. Every word has to fit, so “yeah, place the order” counts, while a question, a condition, a time or a change does not. An unclear reply keeps the preview and asks again. Group order uses the same check.

[commands.js](src/commands.js) does the same for commands like tracking, cancelling, the cart and “my usual”. Polite words may surround a command, but a “not”, an “if” or a dish name may not. If a preview is open, “cancel my order” stops that preview first. An order already on its way needs a second ask.

It is plain rules and not a model for one reason. A limit or an allergy must survive when the model is slow, wrong or out of quota. Three rules keep it safe. A phrase becomes “yes” only when it is the whole message, so “haan but no peanuts” is never an approval. “Ok” and “theek hai” ask again. A spelling is corrected only when one menu word is a single letter away, and “mustard” is protected because it is an allergen and “custard” is a dessert.

The rules cover the phrasings in [the tests](test/phrases.test.js). Anything else goes to the model for a read-only search, or Genie asks.

## Linked orders

The cart invariant stays: one user, one cart, one restaurant. A trip is conversation state on top of it. [trip.js](src/trip.js) reads eligible dishes for every requested food through `search_restaurants`, then repeatedly takes the restaurant that covers the most remaining foods. Ties go to the restaurant already in the cart, then to the ranker. If the total passes a limit in the message, it plans again with the cheapest dishes and refuses if that still does not fit.

Only the current stop enters the cart. It gets a normal preview, so placement keeps the same revision, expiry and approval checks. After an order is placed the next stop is added to the empty cart and previewed again, which catches anything that changed. One yes can never place two orders. Commerce challenges each order above ₹2,000. Genie adds a challenge when the orders pass that amount together. That second check is a courtesy of the agent, because an MCP client places independent orders.

## Weather, favourites and For you

Weather is a ranking hint like the time of day. The server asks for a forecast by city centre rounded to two decimals, waits at most two seconds and caches the answer for 30 minutes, or five after a failure. What the diner says about the weather wins over the forecast. Favourites are restaurant IDs in the preferences row and are validated against the catalogue. The For you page and chat use one ranking function. The reason shown for a dish comes from the signals that ranked it, never from a model.

## Hands-free voice

The browser recognizes speech. Gemini speaks when a key is set, through an authenticated and rate-limited route, and the device speaks otherwise. Audio is output only, so a wrong or missing clip can’t change a cart. The server sees ordinary chat text, so voice adds no new authority: a spoken yes goes through the same preview check as a typed one. [talk.js](public/talk.js) is a small state machine that never has the microphone and the speaker open together. Its labels follow the browser’s own events, so “Listening” means the microphone is capturing and “Genie is speaking” means sound is playing. Three waits used to add up: the recognizer’s pause, the model’s opening line and the whole audio clip. Finished phrases are now sent after 0.6 seconds, a spoken turn sets `aloud` to skip the opening line, and [speech.js](src/speech.js) streams Gemini’s audio with a two-second limit on the first sound. A refusal carries `Retry-After`, so the page goes straight to the device while the models rest. Spoken replies are built from the structured cart and cards in the response.

## Model routing and streaming

Each matching or writing phase starts with Gemini. A failed request, invalid tool response, disallowed prose or broken stream can trigger one Groq attempt. A valid abstention ends the search. Cancelling the browser request stops failover. The router only retries inference. All cart writes, preview IDs, high-value challenges and order placement stay in the commerce path. Local mode has its own loopback-only transport and uses no cloud credentials.

Gemini uses up to 256 tokens for structured extraction and 90 for commentary. In early tests GPT-OSS 120B twice failed to call the required tool at 90 tokens. Groq uses low reasoning effort and up to 512 tokens, including reasoning. Only visible text deltas are forwarded. The UI records provider attempts separately from MCP calls.

A retry emits a model event with `retry: true`. On a writing retry the browser discards both queued and visible provisional prose. A final fallback leaves the commerce receipt intact. The animation uses grapheme boundaries, adapts to bursts and flushes for hidden tabs or reduced motion. Only the successful reply and authoritative receipt enter history.

## What the model does

Explicit selections, quantity changes and approvals run through local code. For unfamiliar cravings, Gemini or Groq can return one `extract_food_intent` call. Local Qwen receives the catalogue vocabulary and a JSON schema. Both paths use the same strict Zod validator. The only intents are discovery and clarification. The remaining fields are a dish family, cuisine, servings, total price cap, ETA limit, spice, diet, excluded allergens, ranking priority and optional goals and occasion. Goals and occasions come from fixed lists. Extra fields, unknown values, multiple calls and invalid quantities fail validation. A failed extraction or abstention asks a question without modifying the cart.

The application intersects price and ETA caps, retains the stricter diet and unions exclusions. The profile remains a separate hard check in commerce. An extracted request can only return suggestions. Before any later selection the application checks cart revision and total. The trace contains the applied search parameters, never provider reasoning or account identifiers. Memory commands and refusal turns are filtered out of the model’s recent-message context.

For displayed recommendations, the model receives dish labels and qualitative facts. For follow-up comparisons, the server determines winners and ties and preserves original option numbering. Genie forwards the provider’s SSE text deltas through the newline-delimited chat response. An interrupted or rejected model stream clears partial commentary and keeps the verified receipt. Approval, order status, numeric totals and refusal logic remain server-owned. Descriptive prose is generated and can still be imprecise.

Combined orders use one add_to_cart call with additional_items. The service computes a candidate cart, checks every line and the whole total, then saves once. A failure preserves the previous cart and revision.

## Persistent taste memory

The SQLite preferences table is keyed by authenticated user ID. It contains only validated dish, cuisine, spice, ranking and favourite restaurant values plus an order-history cutoff. The command parser accepts complete vocabulary matches. It has no field for addresses, diet, budget, allergy overrides, instructions or authorization. Only explicit preferences are saved to this table. Ordinary chat text follows the separate conversation retention policy.

Genie derives a recurring dish from up to 20 recent orders placed after the cutoff. Cancelled orders are ignored, each order contributes at most one vote per dish family and a family needs two votes. An explicit favorite takes precedence. Forgetting clears the saved values and advances the cutoff. It keeps the user's orders, profile and cart.

When personalizing a search, Genie ranks the current MCP menu results by the current request's explicit sort, then preferred dish, cuisine, spice and saved sort. Ties use dish rating, ETA and price. Saved tastes cannot introduce unavailable dishes. Genie can request `include_dishes` on `search_restaurants` to compare structured matches across venues in a single MCP read. Commerce applies the eligibility filters before returning those rows and omits raw restaurant descriptions. The shortlist shows up to three choices.

## Why the preview lives in code

A confirmation is a random capability indexed by owner, cart revision and expiration. At most one exists per owner. Another preview replaces it. Every accepted edit revokes it. The server rechecks diet, allergens, price, city, open state and quantity before writing an immutable order snapshot.

```mermaid
sequenceDiagram
  participant U as User
  participant G as Genie
  participant C as Commerce via MCP
  G->>C: preview_order(expected_revision)
  C-->>G: items, total, ETA, address, ID, expiry
  G-->>U: Display preview
  U->>G: yes
  G->>C: place_order(ID)
  opt Total above ₹2,000
    C-->>G: CONFIRM_AGAIN
    G-->>U: Display amount again
  U->>G: yes
    G->>C: place_order(ID, confirm_high_value=true)
  end
  C-->>G: PLACED
```

The first high-value request commits a challenge transition without creating an order. The order insert, cart clear and preview deletion share one transaction. Two simultaneous placement calls can produce only one order. The server enforces this sequence for every client. External clients are responsible for displaying the preview and obtaining human consent. The bearer protocol cannot attest to a human click in another application.

## Shared orders

[Group chat](src/group-chat.js) runs before the personal agent. Each conversation holds either a setup draft or an active room ID. The browser sends its expected context with each turn. A mismatch after a timeout or a change of membership stops the action. The personal sidebar and Explore explicitly leave group mode. The shared sidebar reads a membership-scoped snapshot when an SSE marker changes.

Group commands use deterministic parsing. The agent asks for a restaurant, display name and confirmation. The same validated management functions handle chat and HTTP requests. Catalogue search, group menu reads, cart edits, preview, placement and cancellation go through the authenticated MCP client. A numbered selection uses the displayed dish ID and revision. A removal uses a seat number confirmed against that revision. The host can approve only a current preview in the same conversation. A different turn consumes the previous approval prompt.

Group replies skip cloud generation. Group turns are excluded from model history. The browser hands pasted same-origin invitation URLs to the join panel and sends a generic chat message. New invite secrets travel in a separate response field for copying and are excluded from conversation history. Returning to personal mode leaves the group membership intact.

[Group routes](src/groups.js) resolve each seat from the authenticated user. A random invite travels in the URL fragment. The app removes it from the address bar and sends it in an authenticated POST body. SQLite stores only its SHA-256 digest. A member can occupy one active room. Each room has one venue, ten seats at most and a two-hour lifetime. A nickname is display text only.

The [commerce tools](src/commerce.js) read the caller's own group lines for edits. A single SQLite transaction checks the revision, updates the seat and reconstructs the cart from catalogue IDs and current profiles. It checks each diner's limits, the union of all declared allergens, the host's profile, the venue and the total. Failed checks roll back all writes. Locking profile changes until departure or checkout avoids changing eligibility under another diner's review. The host's restrictions can narrow a guest's choices even when that guest could order the same dish alone.

One preview can be active per user. A group preview has a separate scope row linking its token to a room. Placement verifies host ownership, scope, revision, expiry and any high-value challenge. A personal preview with the same revision cannot authorize a group order. Edits, roster changes and invite rotation invalidate the group preview. Placement freezes the order under the host, revokes the invite and preserves personal cart lines. Group orders are excluded from personal reorder suggestions and taste memory.

On a change, the server wakes each affected member's event stream. The group field carries only ID, revision and status. The client fetches a fresh authorized view, which limits profile data and hides the host address and confirmation tokens from guests. The regular 2.5-second stream tick catches missed changes and lifecycle transitions. Immediate notifications are process-local, consistent with this app's single SQLite service.

Placement also writes one `group_orders` row for each guest. Their event stream, order list and “track my order” read the shared order through it, with the items, total and status only. The order ID, address and host account stay out, and the MCP order tools still refuse a guest.

## Lifecycle and operating limits

Order status advances by elapsed time since placement. Every 30 seconds it progresses from PLACED through ACCEPTED, PREPARING and OUT_FOR_DELIVERY to DELIVERED. Cancellation is allowed only in the first two phases. A persisted cancellation overrides the clock. An authenticated event stream checks for changes every 2.5 seconds and pushes updates to chat and cart.

SQLite preserves conversation state and the last 12 turns across restarts, keyed by user and conversation. It retains up to 12 conversations per user. Reads stop after 30 minutes of inactivity and subsequent writes prune expired records. Browser history exposes turn text only. Saving a profile clears that user’s chat records and cart. An in-process lock allows one active chat turn per user. A horizontally scaled service would require shared conversation state and coordinated storage. A wider rollout also needs guest retention limits, monitoring and a policy for real identity and payment verification.

[Configuration](src/config.js) checks the public origin, database location, trusted proxy addresses and request budgets. [Limits](src/limits.js) cap incoming traffic by IP before parsing JSON. Once authenticated, the owner ID selects the user quota, including calls through Genie’s loopback MCP connection. Chat and tracking have separate concurrency limits. Counters are local to the process and reset on restart. [Error handling](src/errors.js) exposes a request ID for unexpected failures and excludes raw exception messages from request logs.

[Runtime](src/runtime.js) checks the database at startup, prunes expired records and drains active turns at shutdown. Production requires a pre-initialized database. Foreign keys and full synchronous writes are enabled. Registration and session creation use one transaction. [Backup and recovery](scripts/database.js) copy a consistent snapshot with SQLite's backup API and validate it before publication. Restoring to a new path clears stale authorizations. See [operations](docs/OPERATIONS.md) for the single-instance limits and recovery procedure.
