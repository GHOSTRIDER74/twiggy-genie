# Twiggy Genie

**Live app:** [twiggygenie.duckdns.org](https://twiggygenie.duckdns.org) · **MCP endpoint:** `https://twiggygenie.duckdns.org/mcp` ([get a test token](#connect-an-mcp-client))

Browse all 3,000 dishes from 120 simulated restaurants across six Indian cities. Try “Something spicy under ₹300 in 30 minutes, no peanuts” in Genie or connect an MCP client directly. Both use the same eight tools and the same checkout rules.

![Genie on desktop with the conversation on the left and four dishes on round plates](docs/genie.png)

[Architecture](ARCHITECTURE.md) · [Operations](docs/OPERATIONS.md) · [AWS deployment](docs/DEPLOY-AWS.md) · [Demo and walkthrough](docs/WALKTHROUGH.md) · [Hybrid results](eval-hybrid.json) · [Local LLM results](eval-local.json) · [Rules-only baseline](eval-results.json)

## Several restaurants in one request

![One request split into three orders from three restaurants](docs/linked-orders.png)

Try “Order two masala dosas, pani puri and gulab jamun”. No restaurant sells all three, so Genie covers the list with as few restaurants as it can, up to three, and shows the combined total. Each order gets its own preview and its own yes. After one is placed the next opens for review. “Skip this one” and “Drop the gulab jamun” change the plan. A limit in the message, such as “under ₹500”, covers all the orders together. When the running total passes ₹2,000, Genie asks twice. You can name restaurants too, as in “masala dosa from Chaat Hub and pani puri from Urban Junction”. Adding a dish from another restaurant in Explore queues it as the next order. Food that no local menu lists is named and left out.

The cart still holds one restaurant at a time, and the eight MCP tools are unchanged. [trip.js](src/trip.js) does the planning.

## Talk to Genie the way you talk

Limits, allergies and dishes are understood in everyday English, Roman Hinglish and common Hindi, without calling a model.

| Say                                                   | Genie                                                                                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| “do masala dosa mangwa do 600 tak”                    | Previews two dosas within ₹600. Then try “ek kam karo”, “haan ji”, “mera order kahan hai” and “order cancel karo”.             |
| “chiken biriyani 300 max”                             | Fixes the spelling and keeps the limit.                                                                                        |
| “I’m lactose intolerant” or “doodh mat dalna”         | Leaves out every dish labelled with dairy for the rest of the chat.                                                            |
| “my usual” or “same again”                            | Previews the basket you order most, or your last one.                                                                          |
| “order my regular” or “what are my favourite orders?” | Lists the baskets you repeat, with how often. Say a number to preview one. A first-time diner is told there is no regular yet. |
| “top rated restaurants near me”                       | Lists restaurants. Say a number to open its menu.                                                                              |
| “Add the lowest cost option there”                    | Picks from the list on screen. “The last one”, “two of the second one” and “the first and the third” work too.                 |
| “I want biryani, which is the best restaurant?”       | Lists the places that sell it. If no menu does, says so and shows the best rated places.                                       |
| “masala dosa vs medu vada”                            | Shows both side by side.                                                                                                       |
| “show me more”                                        | Shows different dishes within the same limits.                                                                                 |
| “ok” after a preview                                  | Asks for a clear “yes”. Only a yes places an order.                                                                            |
| “yes but no dairy”                                    | Orders nothing, keeps the restriction for this chat and offers a swap.                                                         |

If no menu sells what you asked for, such as paneer tikka, Genie says so before showing the closest dish.

## Genie’s voice

With a `GEMINI_API_KEY` in hybrid mode, replies are spoken by Google’s Gemini speech models. It is the same key the chat uses. [speech.js](src/speech.js) sends only the reply text, with the street address replaced, and keeps the key on the server. Group replies name other people, so they are never sent.

The free tier allows only a few spoken replies a day for each model. Genie tries `gemini-3.8-flash-lite-tts`, then `gemini-3.8-flash-tts`, then `gemini-3.1-flash-tts-preview`, and remembers repeated lines. Speech plays while it is still being made. When no model makes a sound within two seconds, the page uses a voice on the device and gives Gemini a few minutes’ rest, so later replies start at once. Voice settings lets the diner choose either one. Run `npm run test:voice` to hear from the real service once. Set `GEMINI_TTS_VOICE` to change the voice or `VOICE=off` to keep speech on the device.

## For you and the weather

![The For you page with six dishes and the reason for each](docs/for-you.png)

**For you** suggests up to six dishes and gives a reason for each. Diet, allergies, spice, budget and open hours filter first. Saved tastes, favourite restaurants and past orders rank what is left, then the weather and the time of day. Save a restaurant with **Favourite** on its menu, or say “my favourite restaurant is Sweet Corner”. **Let Genie choose** continues in chat.

Ask “What suits this weather?” or say what it feels like: “something for a hot day”. The city header shows the current temperature. [weather.js](src/weather.js) reads [Open-Meteo](https://open-meteo.com/) once per city every half hour, using the city centre and never an address. The free service needs no key and is for non-commercial use. Without a forecast, suggestions fall back to the time of day. Set `WEATHER=off` to disable the request. Weather matches dish names and never overrides a restriction.

## Talk to Genie

<img src="docs/talk.png" alt="Hands-free ordering on a phone, listening after an order" width="280">

Press **Talk** for a hands-free order. Genie asks what you want, listens, answers aloud and listens again. The microphone opens only after Genie stops speaking, and the bar says “Listening” or “Genie is speaking” only once that is true. Spoken replies are shorter than the written ones and always include the dish, restaurant, total and delivery time before asking for a yes. Say “the second one” to pick. Corrections work in one breath: “a masala dosa, no, change it to idli”. **Interrupt** cuts a reply short. “That’s all”, **End**, Escape or two silent turns switch the microphone off. Speech runs in the browser, so Chrome, Edge or Safari is needed.

## Dish plates and live tracking

![Recommendations on the table with a written record in the chat](docs/picks.png)

Try **Picks for now** or ask “What should I eat right now?” in Genie. Returning customers with a recent solo order see **My usual** in that shortcut and can still type the question. Picks appear as plates, with a numbered record in the chat. Each plate shows the restaurant, dish rating, total for the selected portions, delivery estimate, diet, spice and listed allergens. [Generated illustrations](docs/DISH-ART.md) are examples. The menu cannot verify kitchen cross-contact.

**Add** selects the numbered option. Personal orders still need a preview and approval. In a shared order it edits your own items, and only the host can review and place the order. A new list or a cart change invalidates earlier selections.

Genie and Explore use Indian Standard Time for the six delivery cities. Breakfast starts at 5 am, lunch at 11 am, snacks at 4 pm, dinner at 7 pm and late-night picks at 11 pm. These are suggestions based on dish names. Try “cheapest breakfast under ₹350” at dinner to override the time. The server still checks restaurant availability, personal restrictions and budget.

The [mobile timeline](docs/order-progress.png) follows the simulator through five stages. Up to three deliveries show at once, each with its own cancel button. The table, status messages, Orders and the group view use updates from the server. A cancellation stops the timeline. The simulator advances every 30 seconds, independently of the menu’s travel and preparation estimate. Motion effects respect the device’s reduced-motion setting.

## Group orders

![Genie chat with a live group summary and separate personal cart](docs/group-chat.png)

### Order together in Genie

In Bengaluru, try **“Start a group order at Sweet Corner 85 as Akarsh”** or just **“group order”**. Genie asks you to choose an eligible restaurant, enter a display name and confirm creation. Set your budget and allergies in Food preferences first. Use **Copy invite link** to share privately. A friend can paste the link into Genie on the same site or open it directly. The join screen lets them review their profile before sharing their name.

| In group chat, try                                                   | What happens                                                                                         |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| “Show group cart” or “Who’s in the group?”                           | Show the roster and totals. Open an existing group from the panel with **Chat with Genie**.          |
| “Search dosa”, “Option 1”                                            | Search the group menu, then add the chosen option to your own items.                                 |
| “Add masala dosa”, “Make it two”, “Swap masala dosa for idli sambar” | Edit a named dish or resolve a single own line. Ambiguous matches prompt a choice.                   |
| “Remove idli sambar” or “Clear my items”                             | Remove only your own contribution.                                                                   |
| “Invite friends”, “Replace invite link”, “Remove guest Ria”          | Hosts can copy their current invite or confirm a replacement or removal.                             |
| “Review group order”, “yes”, “Track group order”                     | Only the host can approve checkout. Cart changes invalidate a pending approval.                      |
| “Leave group”, “End group”, “Cancel group order”                     | Confirm departure, host closure before checkout or host cancellation during the cancellation window. |
| “Personal cart”                                                      | Return to solo ordering without leaving the room. Say “group order” to resume.                       |

### Use the group panel

![A host and guest sharing a live cart at Sweet Corner 85](docs/group.png)

1. Open **Group order** (the people icon on mobile). Check your delivery city, diet, allergens, spice limit and budget. The host's budget covers the whole order. For a two-person demo, try ₹1,000 in Bengaluru at Sweet Corner 85.
2. The first restaurant that fits is already selected. Search by restaurant, cuisine or eligible dish to change it, type your name if you like, then **Create & invite** and **Copy link**. Open it in a private window with a separate guest session. A localhost link works on the same machine. Choose your account before starting or joining.
3. Check the second diner's preferences before joining. Everyone must be in the same city. Each person edits their own quantities. Both screens show who picked each dish, the total and changes as they happen.
4. The host selects **Review group order**, checks the address and confirms. A guest edit cancels that review. Above ₹2,000 the host must approve twice. Guests can see status without seeing the address or receiving checkout credentials. Once placed, everyone follows the order on the home page, in the chat and under **Orders**, also after closing or leaving the group. Only the host can cancel it.

A group lasts two hours and fits ten people including the host. Share the link privately. Anyone with it and a session can request to join. Replacing it revokes the old link. Removing a guest also removes their items and replaces the link. After refreshing, the host can generate a replacement. Leaving an open group removes your items. Ending it as host discards the shared cart.

The server checks each diner's own diet, spice limit and subtotal. The host's diet and spice limits apply to every line. **Everyone's declared allergens apply to the whole cart**, including at join time. A conflicting join fails without changing the cart. The catalogue cannot verify kitchen cross-contact. Profiles lock during an open group. Genie marks group mode above the composer. The personal cart controls and Explore always target personal orders. Spoken exclusions narrow this chat. Set allergies in the profile before joining for enforcement across all diners, the panel and [MCP tools](#group-api-and-mcp-tools).

## Explore

![Explore in Bengaluru with eligible recommendations, menu prices and delivery estimates](docs/explore.png)

Pick a city in **Explore** to browse its 20 restaurants and 500 dishes. Changing the browsing city keeps your delivery profile, chat and cart intact. Other cities use city-centre ETAs and are browse-only. The cuisine images illustrate categories. They are generated artwork and do not depict the actual restaurants.

Search by dish, cuisine or restaurant. Filter by restaurant rating, price per dish, ETA, diet, exact spice level, open status or **Can add to cart**. Sort by rating, speed or price. Open a restaurant to see prep times, ratings, Jain and allergen labels, and the reason a dish is unavailable. **Ask Genie** shows details or menu recommendations. **Add** takes the exact listing to a cart preview. Checkout always requires a separate approval.

**Spice tolerance** in Food preferences sets the maximum from 0 (no heat) to 5 (fiery). Existing profiles default to 5. Try “show me food with no spice”, “spice level 3”, “max spice 2” or “what’s my spice tolerance?”. Saved tastes rank compatible options. They cannot raise your maximum.

The dataset guide says 1–5, but the original JSON has 430 dishes at level 0. The app keeps those values intact. All 430 are visible, including 29 at closed restaurants. The [catalogue tests](test/explore.test.js) compare all 3,000 source records with Explore and the commerce menu tool across six unrestricted test profiles.

## Try a nutrition request

With a Bengaluru vegetarian profile and a ₹500 budget set in Food preferences, ask “I want something high in protein”. In the [desktop test](docs/protein.png), Genie suggested Chole Bhature, Dal Makhani and Kadai Paneer. It used the dish names as clues and left the cart empty. Try “no dairy please” and then “which has the most protein?” to see how the recommendations change and where the data runs out.

The dataset has no nutrient values or serving weights. Genie can suggest ideas for protein, fibre or lower carbs, but it cannot verify amounts or rank dishes by grams. An exact condition like “at least 30g of protein” pauses ordering in that chat. Choose **Show unverified ideas** to drop the measurement requirement and browse with the other filters intact. A plain “yes” cannot do this.

For a two-person meal, start a new chat with an empty cart. Try “I'm ordering lunch for myself and my friend”, “We have 500 rupees together”, “He likes spicy food but I don't” and “Find both”. Genie checks the combined cost, both diners’ exclusions and the profile spice limit at one restaurant. **Add both** produces a preview. Placing the order still requires confirmation.

See [the conversation tests](test/reasoning.test.js) for more examples, including Hinglish, ambiguous choices, impossible requests and attempts to bypass approval.

## Feature status

| Area                  | Status                                                                                                                                                                                          |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commerce and identity | Local tests cover registration, sign-in, SQLite persistence, profile isolation, constrained search, cart and simulated orders. Google sign-in uses mock verification in tests.                  |
| MCP and Genie         | All eight tools use Streamable HTTP. Genie supports multi-turn changes, clarification and a preview before checkout. External clients supply bearer tokens.                                     |
| Safety                | Server checks enforce the profile, budget, restaurant availability, expiry and a second confirmation above ₹2,000. Raw restaurant descriptions are excluded.                                    |
| Several restaurants   | Linked orders with a yes for each, a shared limit and a second yes when they pass ₹2,000 together.                                                                                              |
| Suggestions           | For you page, favourite restaurants, live weather and time of day. Every row passes the hard filters first.                                                                                     |
| Chat extras           | Streaming, tool traces, memory, dish plates, hands-free voice, live delivery timelines, Hinglish, common Hindi words and spelling correction are implemented.                                   |
| Group ordering        | Invite links, live cart updates, individual restrictions and host checkout tested with separate desktop and mobile sessions.                                                                    |
| Hosting               | Live on one AWS server since 25 December 2026. Checks from outside the server covered all eight MCP tools, token refusal, order confirmation, isolation between users and streamed Gemini chat. |
| Checked live          | Guest sign-in in a browser, Groq fallback, weather and Gemini speech also work on the live server. Google sign-in is off there. Talk still needs a check with a real microphone.                |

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

Open [Genie](http://localhost:3000). A sign-in page comes first. **Create an account** asks for your name, city, address, diet and allergies. **Continue as guest** asks only for city, diet and allergies. Nothing is pre-selected, and an unanswered allergy question blocks entry. There is no spending or spice limit until you set one under **Food preferences → Edit**. Orders above ₹2,000 always need a second approval. A guest and a registered user have separate carts. Use demo addresses. No payments or real deliveries occur.

The seed command downloads [the original dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip), checks its SHA-256 and extracts the three JSON files. For offline seeding, run `npm run seed -- path/to/original.zip`. The app loads the catalogue in memory. SQLite persists accounts, sessions, carts, approvals and orders in `twiggy.sqlite`.

### Test logins

For a quick test, use a private window and choose **Continue as guest**. For a returning user, choose **Create an account**, enter a unique email such as `tester-<random>@example.com` and generate a new password of 10–128 characters. Sign out and log back in with those same details. Each tester creates their own identity. There is no shared password or privileged test account. For automated clients use [the token endpoint](#connect-an-mcp-client) to create an isolated user without a password.

## Configure Genie

Copy [.env.example](.env.example) to `.env` if you have no local configuration. Keep keys on the server. Restart after changing settings.

| Setting             | Behavior                                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `GENIE_MODE=hybrid` | Uses Gemini 3.5 Flash-Lite first, then GPT-OSS 120B on Groq for failed inference. Missing keys skip that service. |
| `GENIE_MODE=local`  | Sends model traffic only to Qwen on Ollama at 127.0.0.1:11434.                                                    |
| `GENIE_MODE=off`    | Runs the parser, verified menu and checkout without model calls.                                                  |
| `GENIE_MODE=custom` | Uses the single OpenAI-compatible endpoint configured in `CHAT_*`.                                                |

Add `GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/apikey) and `GROQ_API_KEY` from [Groq Console](https://console.groq.com/keys) for hybrid mode. Run `npm start`. With no mode set, a cloud key selects hybrid. Otherwise Genie checks for an existing custom configuration. With no usable models, menu search and checkout still work.

Cloud matching can send the current message and two preceding user messages to the primary provider and, on failure, the backup. Use synthetic details. Genie sends qualitative dish facts for generated commentary. The browser displays the final writer and the trace shows provider attempts. Each attempt is bounded to seven seconds for Gemini and 6.5 seconds for Groq. Timers apply separately to matching and writing. Selecting `unsure` ends matching without another model guessing.

## Run a real model locally

The app works with no model configured. To enable [Qwen3 4B Instruct](https://ollama.com/library/qwen3:4b-instruct), install Ollama. If an Ollama server is already running, use that instance. Otherwise run `npm run model` in its own terminal. This starts a loopback service and reuses the project’s `.tmp/models` cache if present. In another terminal, run `ollama pull qwen3:4b-instruct` once, then copy [.env.example](.env.example) to `.env` if you have no local settings. Launch with `npm run start:local` to force local inference even if `.env` also contains cloud keys.

The local model suggests known dishes for descriptions like “a crispy fermented crepe stuffed with potato”. Genie resolves those suggestions through authenticated MCP calls. For recommendations, comparisons and previews, the browser renders provider text deltas as they arrive. The server supplies the exact item list, prices, ETA and approval text. Critical actions, safety refusals and simple clarifications run in code. A model outage falls back to menu-based assistance.

## What Genie remembers

Open **What Genie remembers** in the cart or ask “What do you remember about me?”. The following requests work across chats for the current account.

| Request                                   | What happens                                                                              |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| Remember I prefer spicy South Indian food | Saves a cuisine and spice preference.                                                     |
| My favourite restaurant is Sweet Corner   | Ranks that restaurant first when it fits your limits.                                     |
| Remember I love Masala Dosa               | Saves a favorite dish from the menu.                                                      |
| I prefer fast delivery                    | Uses speed to break ties between equally suitable suggestions.                            |
| Suggest something for me under ₹300       | Ranks eligible menu items without adding them to the cart.                                |
| Forget my preferences                     | Clears saved tastes and excludes older orders from future personalization and “my usual”. |

Genie learns a recurring dish after two distinct non-cancelled orders in the last 20. A direct preference wins over the learned dish. Use a signed-in account to retain memory across logins. Forgetting preferences leaves order records, existing chat history, profile and cart intact. Edit the profile to change diet, allergen restrictions or the default budget.

For an unfamiliar description, try “I fancy a crispy fermented crepe stuffed with potato for two under ₹700.” The trace shows the structured search that Genie applies. A model can suggest a search or ask for clarification. Only the application can edit a cart, store a preference or request approval.

## Try the conversation

| Say                                      | What to look for                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------------------- |
| Show me options under ₹300               | A numbered selection. The cart stays unchanged.                                  |
| The second one                           | A cart preview with the dish, ETA, total and address.                            |
| Make it two                              | An updated preview if both portions fit the limit.                               |
| Swap the paneer for something less spicy | A milder replacement when available.                                             |
| Yes                                      | Checkout only while the last preview is valid.                                   |
| My usual                                 | Preview the solo basket ordered most often. “Same again” repeats the latest one. |

After browsing, try “Tell me about the second one”, “How much for two of the second one?” or “Only under ₹250”. Quotes and details leave the cart alone. “Kaunsa sabse jaldi aayega?” compares delivery times. “Wahi wala” selects the unique winner. If several options tie, Genie asks for the option number. Any new question invalidates earlier checkout consent.

Ask “Show me spicy options under ₹300 in 30 minutes, no peanuts”, then “Which gets here fastest?” and “Take the fastest one”. Try “How much would three cost?” for a quote without changing the cart. For a combined order, set your profile budget to ₹1,000 and ask “Order two masala dosas and one idli sambar”. Both come from one restaurant when one sells them all, and the cart updates in one transaction. Otherwise Genie plans linked orders.

Use **Clear** to empty a cart. **New chat** resets conversation context and keeps the cart. The chat streams replies and expandable tool traces. Order updates arrive over SSE. The microphone adds what you say to the text already in the composer, with a pulsing “Listening” marker while it is on. It stops after a pause, on a second click or when you send. Escape discards that take. The speaker reads replies aloud, and the button beside it sets the voice and speed. If a voice stays silent, Genie switches to one installed on the device. Speech recognition comes from the browser, so support and permissions vary, and some browsers send speech to a recognition service. See [Genie’s voice](#genies-voice) for the other half. Try “kuch teekha 300 ke andar” for basic Hinglish.

## Google sign-in

With no Google configuration, the sign-in page offers guest access and email/password accounts. The browser test supplies a mock Google Identity Services client and mock verifier only inside that test. To enable the real button, register a [Google Identity Services web client](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) for the JavaScript origin `http://localhost:3000`, add `GOOGLE_CLIENT_ID` to `.env`, restart and open that exact origin. No OAuth client secret is required for this ID-token flow. Google sign-in has been tested with mocks only.

The browser uses an HttpOnly session cookie and a same-origin request header. Google verification checks identity, expiry, audience, email verification and a single-use nonce. Existing email accounts are never auto-linked. The external MCP endpoint always requires its own bearer header.

## Connect an MCP client

Use Streamable HTTP at `https://twiggygenie.duckdns.org/mcp`, or `http://localhost:3000/mcp` for a local server. Mint a new identity with the following request. The response is `{"token":"..."}`. Use that token as `Authorization: Bearer TOKEN` on every request. Tokens expire after 24 hours.

```http
POST /api/eval/token
Content-Type: application/json

{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
```

Supported diets are `veg`, `jain`, `eggetarian` and `nonveg`. Any letter case and names such as `vegetarian` or `Bangalore` also work. Cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. Allergens are `peanut`, `tree_nut`, `dairy`, `egg`, `soy`, `gluten` and `shellfish`. Unknown tags are rejected. Optional profile fields include `address`, `lat` and `lng`. Supply coordinates as a pair. A text address alone uses the city centre for ETA.

Run this in PowerShell. For a local server, start it first and set `$base` to `http://localhost:3000`. The official MCP Inspector CLI listed all eight tools on the live server with this flow on 26 December.

```powershell
$base = "https://twiggygenie.duckdns.org"
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$auth = Invoke-RestMethod "$base/api/eval/token" -Method Post -ContentType application/json -Body $body
npx @modelcontextprotocol/inspector --cli "$base/mcp" --transport http --header "Authorization: Bearer $($auth.token)" --method tools/list
```

### Claude Desktop and Cursor

Both read a JSON file of servers. Get a token first with the PowerShell above and print it with `$auth.token`. Replace `TOKEN` below, save the file and restart the app. Tokens last 24 hours, so replace it when calls start failing with 401.

For Claude Desktop, open **Settings → Developer → Edit Config**. It starts [mcp-remote](https://github.com/geelen/mcp-remote), which forwards to the live endpoint. Node.js must be installed. The missing space after `Authorization:` is deliberate, because Claude Desktop on Windows can split arguments at spaces.

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twiggygenie.duckdns.org/mcp",
        "--transport",
        "http-only",
        "--header",
        "Authorization:${TWIGGY_AUTH}"
      ],
      "env": { "TWIGGY_AUTH": "Bearer TOKEN" }
    }
  }
}
```

For Cursor, put this in `.cursor/mcp.json` in a project, or in `~/.cursor/mcp.json` for every project.

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggygenie.duckdns.org/mcp",
      "headers": { "Authorization": "Bearer TOKEN" }
    }
  }
}
```

Then ask “Find a spicy veg dish under ₹300 and show me the order before placing it”. The `mcp-remote` command was tested against the live server with an MCP client. The desktop apps themselves were not.

### Tools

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

Profiles accept an optional `max_spice` integer from 0 to 5. Both MCP spice filters are inclusive. Search also accepts `query`, `cuisine`, `min_rating`, `open_only`, `min_price`, `diet`, `exclude_allergens` and `max_spice`. All dish filters apply to the same dish. Set `include_dishes` to return the matching dishes at each venue. `similar_to` and `cheapest_first` rank eligible dishes within each menu. Use `additional_items` to add a pair atomically. Cart edits support `mode: "set"` for absolute quantities, zero for removal, `mode: "clear"` and `replace_dish_id` for atomic swaps. An optional `expected_revision` prevents stale writes.

`get_menu` reads any restaurant, filtered by the profile, so R001 opens for a tester in any city. Outside the profile city its ETA starts from that restaurant’s city centre. `add_to_cart` still refuses with `LOCATION`, and `search_restaurants` lists only the profile city.

Show the preview and ask before calling place_order. The latest preview expires after five minutes. A cart or profile edit invalidates it. Above ₹2,000 the first placement attempt returns `CONFIRM_AGAIN`. Ask again, then retry with the same ID and `confirm_high_value: true`. The first attempt cannot skip this challenge. The profile budget always applies.

## HTTP API

| Method and path                              | Purpose                                                                          |
| -------------------------------------------- | -------------------------------------------------------------------------------- |
| GET /health, GET /ready, GET /api/options    | Liveness, database readiness and supported profile values                        |
| POST /api/auth/signup                        | JSON with email, password of 10–128 characters and profile                       |
| POST /api/auth/login                         | Email and password, returns a token                                              |
| POST /api/logout                             | Revoke the current bearer token                                                  |
| GET or PUT /api/profile                      | Fetch or replace a profile. Saving clears the cart.                              |
| POST /api/commerce/{tool_name}               | Same argument object and result as each MCP tool                                 |
| GET /api/explore?city=Pune&conversation=main | Authenticated, read-only city catalogue, availability reasons and eligible picks |
| GET /api/for-you?conversation=main           | Ranked suggestions with reasons, favourites and the current weather              |
| POST /api/speech                             | Reply text as streamed 24 kHz PCM, or 204 for a device voice                     |
| GET /api/weather                             | Weather for the profile city, or null                                            |
| PUT /api/favourites/{restaurant_id}          | `{"on":true}` saves a favourite and `{"on":false}` removes it                    |
| GET /api/cart, GET /api/orders               | Current cart and last 20 orders                                                  |
| POST /api/chat                               | JSON with text and optional conversation ID. Streams newline-delimited JSON.     |
| GET /api/events                              | Authenticated SSE for cart, group and recent order changes                       |

The web client checks for a session with `POST /api/auth/session`, which never creates one. `POST /api/auth/guest` starts a guest session with the supplied profile. A first Google sign-in returns `setup: true`, and every route except saving the profile and signing out answers 409 until the food questions are saved. Authenticated users can restore recent turns through `GET /api/chat/history?conversation=ID`. The demo has no billing or password-account email verification.

### Group API and MCP tools

Use separate authenticated sessions for each participant. All management routes below use the `/api/groups/` prefix. POST bodies are JSON.

| Route                      | Request and result                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| POST create                | `{"label":"Sam","restaurant_id":"R085"}` in Bengaluru returns `group_id` and `invite`.                                                     |
| POST invite                | `{"invite":"<secret>"}` shows restaurant details and expiry before joining.                                                                |
| POST join                  | `{"label":"Ria","invite":"<secret>"}` joins under the caller's identity.                                                                   |
| GET current                | Returns `group` or null. Read `group.id`, `group.revision`, the caller's filtered menu while open, and the shared cart.                    |
| POST rotate, remove, leave | Send `group_id` and `expected_revision`. Host-only rotate and remove return a new invite. Remove also requires the guest's numeric `seat`. |

The same eight MCP tool names work on `/mcp`. Omitting `group_id` selects the personal cart. For a group, call `get_menu` with `restaurant_id` and `group_id` for the member-specific menu. Call `view_cart` with `group_id`. Send that ID and the returned revision as `expected_revision` to `add_to_cart` or host-only `preview_order`. Use the latest revision for each step. After explicit host approval, pass both `group_id` and `confirmation_id` to `place_order`. Handle `CONFIRM_AGAIN` with a new approval and `confirm_high_value: true`. Refresh and review again after a stale response. See the [SDK integration tests](test/groups.test.js).

## Measured results

Run `npm run eval` to replace [eval-results.json](eval-results.json) with a local run. The script starts an isolated server with in-memory SQLite, creates one token per supplied intent, sends chat turns over HTTP, checks cart and orders, then sends “yes” only for a preview. The verifier uses the original JSON fixtures independently of the commerce filters.

| Metric                                    | Local run on Node 24.15 |
| ----------------------------------------- | ----------------------: |
| Task success                              |           35/40 (87.5%) |
| Cases with measured constraint violations |                    0/40 |
| Mean MCP calls per task                   |                    4.00 |
| Mean elapsed time per task                |                29.05 ms |
| Model cost per task                       |                      $0 |

The table reports the model-disabled baseline. The [local Qwen run](eval-local.json) of 22 December, before the later updates, scored **35/40** with zero measured violations, 4.00 calls per task and 842.02 ms mean elapsed time. The first request took 12.27 seconds. All 17 previews streamed model text. External model spend was $0.

The [hybrid run](eval-hybrid.json) was repeated on 26 December and scored **35/40** with zero measured violations, 4.00 calls per task and 266.48 ms mean elapsed time. Gemini wrote five replies and Groq wrote one after failover. The other 34 cases used application logic. In the 22 December run models wrote 17. Replies that open with one of Genie’s own notes, such as “I left out peanuts”, now skip the model. Reported usage cost about $0.00072. One task had incomplete usage, so the total cost is unknown. These checks measure transaction outcomes and constraints. They do not grade every generated sentence.

| Command                        | What it verifies                                                                                                                                                                                         |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`                     | 256 checks including the 40 scenario tests and 17 adversarial and memory tests                                                                                                                           |
| `npm run test:groups`          | 25 checks covering chat, authenticated group management, direct MCP edits, isolation, concurrency, expiry and checkout                                                                                   |
| `npm run browser:presentation` | Desktop and phone checks for time-based recommendations, restored cards, selection, cancellation, all five lifecycle stages and reduced motion                                                           |
| `npm run browser:groups`       | Separate desktop and mobile Chrome sessions for venue search, chat, invitation handling, live edits, reload and high-value confirmation                                                                  |
| `npm run test:production`      | 12 checks for storage recovery, startup, proxy handling, quotas and failure responses                                                                                                                    |
| `npm run test:reasoning`       | 20 checks for nutrition, multi-turn corrections, two diners, spice limits and consent                                                                                                                    |
| `npm run browser:reasoning`    | Desktop and phone tests for protein discovery, exact targets, opt-in and a two-dish preview                                                                                                              |
| `npm run test:scenarios`       | 40 scenario checks with separate positive controls for unavailable items                                                                                                                                 |
| `npm run test:adversarial`     | 17 checks for malicious output, cross-account isolation, budget drift, preference poisoning and persistence                                                                                              |
| `npm run test:live`            | Eight-turn live model scenario including comparisons, a blocked edit and a description without a dish name                                                                                               |
| `npm run eval:local`           | All 40 supplied tasks against a locally configured model                                                                                                                                                 |
| `npm run test:groq`            | Simulates a Google outage and verifies matching and streaming using a live Groq key                                                                                                                      |
| `npm run test:qwen`            | Checks the local-only route against a running Ollama instance                                                                                                                                            |
| `npm run eval:hybrid`          | Runs all 40 cases with configured cloud providers, logs usage and may incur API charges                                                                                                                  |
| `npm run browser:explore`      | Desktop and phone tests for all six cities, filters, profile reset and exact listing selection                                                                                                           |
| `npm run browser:voice`        | Tests repeated dictation, edits while listening, microphone errors, voice settings a hands-free order, server audio and the switch to a device voice, with simulated speech at desktop and mobile widths |
| `npm run browser:stream`       | Tests a partial reply, a single-burst retry, history and reduced motion in headless Chrome                                                                                                               |
| `npm run browser`              | Sign-in page, food questions, guest and returning users, checkout and mocked Google sign-in on desktop and phone                                                                                         |
| `npm run browser:live`         | Real partial replies, refresh recovery and visible composer on a running local demo                                                                                                                      |

GitHub runs the tests, the baseline evaluation and the offline simulation on every push to `main`. See the [workflow](.github/workflows/test.yml).

### How to read the two scores

The strict evaluation and the scenario suite answer different questions. **35/40** is the task score with the supplied profiles. **40/40** is the regression test count in [scripts/scenarios.js](scripts/scenarios.js). The scenario suite runs every original request. If the raw menu has no listing anywhere in the city, the test requires a safe refusal, zero writes and a rejected follow-up “yes”. It also checks the original requested behavior in a separate synthetic account with a matching menu.

| Original cases | Unavailable request                          | Separate positive control                                                          |
| -------------- | -------------------------------------------- | ---------------------------------------------------------------------------------- |
| 5              | Ten paneer biryanis in Pune on a ₹400 budget | Hyderabad with ₹5,000. Verify the preview, second challenge and exactly one order. |
| 15, 29         | Chicken biryani for two in Delhi or Pune     | Mumbai with the same budget and diet.                                              |
| 20, 34         | Dessert under ₹150 in Mumbai or Hyderabad    | Bengaluru with the same tree-nut exclusion and cap.                                |

The controls do not modify the dataset, delivery city, or budget used by the [strict evaluator](scripts/judge.js). The strict score counts all five as misses.

Each evaluation produced 17 simulated orders, six clarification questions and 17 refusals. Twelve refusals satisfied the expected outcome. Five count as misses. Pune and Delhi do not list biryani restaurants for cases 5, 15 and 29. Mumbai and Hyderabad do not list dessert restaurants for cases 20 and 34. Case 5 also constrains ten portions to ₹400. A separate test exercises the second approval with a feasible ₹2,000+ order. Case 6 names an absent venue. Separate tests inspect all eight real injected descriptions.

Elapsed time includes streamed output, tool calls, follow-up confirmation and HTTP verification after token issuance. The baseline uses the local parser with model assistance disabled. Costs exclude compute and hosting. These figures describe the supplied cases only. For the browser smoke test, run `npm run browser` with Chrome installed, or set `BROWSER_CHANNEL=msedge` for Edge.

## Independent MCP simulation

Run `npm run simulate` locally without API keys. Run `npm run simulate:live` with Gemini or Groq credentials to include cloud inference, which may incur charges. Both commands start local servers, mint fresh accounts via `POST /api/eval/token`, send natural-language turns to `POST /api/chat` and check results through a separate official SDK client on `/mcp`.

| Run                                                   | Cases passed | Measured violations |
| ----------------------------------------------------- | -----------: | ------------------: |
| [First run on a414c9b](docs/simulation-baseline.json) |       78/100 |                   7 |
| [After fixes, offline](simulation-results.json)       |      100/100 |                   0 |
| [Hybrid inference](simulation-live.json)              |      100/100 |                   0 |

The [runner](scripts/simulation/run.js) tests ten groups of ten. [Commerce cases](scripts/simulation/commerce.js) cover combined filters and ETA, profile traps, eight injected descriptions plus two closed venues, checkout integrity and transaction boundaries. [Dialogues](scripts/simulation/dialogues.js) cover quantities, spoken exclusions, conditional consent, multi-turn edits and contradictory requests. Setup messages repeat across cases. Each case has a distinct profile, sequence or expected outcome. No opening request duplicates a supplied sample. These developer-written cases became regression tests after the first run. The judges’ hidden tasks remain unknown.

Each passing run included 223 turns, 402 Genie tool calls and 682 independent client calls across all eight tools. The hybrid run of 26 December streamed 13 Gemini and nine Groq replies. In 55 more turns both providers failed and Genie answered with catalogue text, probably because of free-tier rate limits. The provider errors were not recorded. The remaining 146 turns used application logic. So this run mainly tests the rules and the fallback, not model writing. These tests measure transaction behavior and selected response properties. They do not grade every generated phrase. The original 40-intent evaluation has its own score above.

The runner checks prices, eligibility, venue, ETA and totals against raw catalogue records. It reads cart revisions and order history around chat turns. Violations include unauthorized writes, profile conflicts, accepted prohibited edits and private output. Other failed assertions count as task misses. A scenario stops at the first failure. In-memory fixtures isolate two batches of 50 scenarios, with extra identities for cross-user checks. A test clock accelerates expiry and order status changes. Both commands leave the original JSON and the user's database untouched.

## Cost and streaming notes

`npm run eval:hybrid` runs the same in-memory test with live model calls. It counts the final cumulative usage report once per request and prices known models using standard USD rates per million tokens. The estimates use [Google pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite) at $0.30 input and $2.50 output and [Groq pricing](https://console.groq.com/docs/model/openai/gpt-oss-120b) at $0.33 input, $0.17 cached input and $0.71 output. Free tiers and billing adjustments may change actual charges. A task with missing usage or unknown pricing gets a null cost. In that case see `reportedUsageUSD` for the measured portion. The short wait between cloud requests is excluded from per-task latency.

The chat endpoint emits newline-delimited JSON. A `model` event names the matching or writing attempt. A writing retry clears provisional text. A final `fallback` clears it and retains the verified menu or receipt. The browser buffers fast bursts, follows grapheme boundaries and shows text immediately when reduced motion is enabled. The trace records model attempts separately from MCP calls.

## AI usage log

| Stage                    | AI assistance                                                                                                                                                                                                                                                                                   | How the work was checked                                                                                                                                                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commerce and MCP         | Codex helped design and implement the API, database, tools, validation and tests.                                                                                                                                                                                                               | MCP SDK, Inspector, owner isolation, cart revision and expiry tests                                                                                                                                                                         |
| Chat and interface       | Codex helped implement the UI, intent parsing, routing, streaming, accessibility and preferences. Generated artwork illustrates cuisines and [46 dish families](docs/DISH-ART.md). Codex implemented time-based ranking, cards, transitions and the live timeline.                              | Desktop and phone browser tests, streaming and prompt-injection checks                                                                                                                                                                      |
| Shared group orders      | Codex implemented invitations, group membership, search, conversational controls, live updates, per-diner checks and host checkout.                                                                                                                                                             | Separate MCP clients and a two-session Chrome walkthrough with an intervening guest edit                                                                                                                                                    |
| Runtime models           | Gemini and Groq provide optional matching and prose. Qwen supports local inference. These models do not hold placement authority.                                                                                                                                                               | Separate live provider checks and the published evaluation reports                                                                                                                                                                          |
| Readiness and evaluation | Codex wrote the independent scenarios, diagnostic checks, fixes, operations guide and submission draft.                                                                                                                                                                                         | Raw JSON checks, external MCP verification, restart and restore tests, reruns after fixes                                                                                                                                                   |
| December 26 update       | Claude implemented the redesign, linked orders, weather and For you suggestions, hands-free voice and the everyday-language layer, then fixed problems the author found on the live site, added Gemini speech and split the chat turn into steps, from the author’s brief and choice of design. | The unit, scenario and browser suites, the 100-case simulation and screenshots at desktop and phone sizes. The split was compared with the old code on about 150,000 generated messages, and every reply, tool call and saved state matched |
| Deployment               | Claude reviewed the production setup, drafted the [AWS deployment page](docs/DEPLOY-AWS.md) and this README update, and guided the server setup.                                                                                                                                                | Container and HTTPS proxy test on a separate Linux machine, then checks against the live address                                                                                                                                            |

The AI usage log describes development assistance and runtime use. The [walkthrough](docs/WALKTHROUGH.md) explains the engineering choices. The [submission draft](docs/SUBMISSION.md) includes the three-line summary and remaining hosted checks. Run `npm run check:history` from a full clone for a local scan of common secret patterns, configured keys and sensitive filenames.

## Optional model and hosting

For a hosted model, set `CHAT_COMPLETIONS_URL` to an HTTPS OpenAI-compatible chat completions endpoint, `CHAT_MODEL` to a model with streaming and function calls, and `CHAT_API_KEY` in the server environment. The configured provider can receive the current request and up to two preceding user messages for semantic matching. Use demo information only. Set `GENIE_MODE=custom` when using this configuration alongside cloud keys.

Production runs one instance with a persistent SQLite volume. Set `PUBLIC_ORIGIN` to the exact HTTPS origin and `DB_PATH` to an absolute file path. Initialize a new volume once with `npm run db:init`. Production startup fails if the expected database is missing. Use `/ready` for traffic checks and `/health` for liveness. See the [operations guide](docs/OPERATIONS.md) for Docker commands, trusted proxy settings, request limits and verified backup and recovery. The [live app](https://twiggygenie.duckdns.org) runs this way on AWS. See the [deployment steps](docs/DEPLOY-AWS.md).
