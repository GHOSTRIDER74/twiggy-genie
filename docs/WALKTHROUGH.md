# A 20-minute walkthrough

Use a demo address. Launch the server with `npm start` and open a second terminal for tests. Start from an empty cart.

## 0–4 minutes · One request, three interfaces

Show the diagram in [ARCHITECTURE.md](../ARCHITECTURE.md). Open [Genie](http://localhost:3000). Choose **Continue as guest**, then Bengaluru, Vegetarian and None. Set a ₹500 budget under Food preferences. Ask “Order something spicy under ₹300 in 30 minutes, no peanuts.” Expand the trace. Inspect the chosen dish, its listed allergens, total and ETA. The local run returned D2114 at ₹272 with a 17-minute ETA.

Try “make it two”. The limit prevents the update. Say “yes” to demonstrate that a rejected edit cleared conversational approval. Use **Review order** to get a fresh preview, say “yes”, then track the order. Cancel within 60 seconds to demonstrate cancellation.

Start a fresh chat with “What should I eat right now?” and compare the cards with “Show me the cheapest breakfast”. Show how the displayed rating, allergens, price and ETA come from menu records. Use **Add**, inspect the tool trace and confirm a simulated order. Point out the difference between the estimated delivery time and the accelerated simulator in Orders.

## 4–8 minutes · Ask versus act

Start a new chat and open **Explore**. Switch the browsing city and point out that the header still shows the original delivery city. Return to Bengaluru, choose spice level 0 and open Chaat Hub 1. Use **Ask Genie** on Idli Sambar (Regular), then say “add it”. The trace should resolve D0013 even though D0022 has the same name. Show the preview, then clear the cart.

The dataset guide says spice starts at 1. The JSON contains 430 zeroes. Explain how the old filter and MCP schema excluded every one of them. The catalogue test now checks every source ID and compares both menu paths. A profile maximum of zero still permits the zero-heat entries.

Set a ₹5,000 budget. Start with “something nice”. Count the clarifying questions. Ask “show me paneer options”, select the first one, then say “make it two” and “swap the paneer for something less spicy”. Show how a swap is applied in one mutation and how a new preview replaces the previous one.

Clear the cart. Ask “order 12 kadai paneer”. In this catalogue the chosen combination costs ₹2,208. The first “yes” triggers another question. The second “yes” places the order. Open [commerce.js](../src/commerce.js) at place_order and explain the challenge state.

For the live model demo, show “spicy options under ₹300 in 30 minutes, no peanuts”, then “Which one gets here fastest?” and “Which is the spiciest?”. The server computes the ranking including ties. Explain how the model originally confused heat with star rating and why the current design keeps numbers in the verified receipt.

After a tied comparison, try “take that one”. Genie should ask which option. Then try “Kaunsa sabse jaldi aayega?” followed by “wahi wala”. Show the unique winner and the fresh preview. For a fallback demo run `npm run test:groq` with a Groq key. It simulates an unavailable Gemini endpoint and verifies that the real backup completes both inference phases without creating an order. Run `npm run browser:stream` for the offline browser test of a broken primary stream.

Open What Genie remembers in the cart. Save “Remember I prefer spicy South Indian food”, start a new chat and ask “Suggest something for me”. Show how the server ranks verified menu items. Clear preferences and ask again. For a structured search, try “I fancy a crispy potato crepe for two under ₹700” and expand the trace. Explain why a model response with an extra confirmation flag fails validation.

### Demonstrate a missing measurement

Start a fresh Bengaluru vegetarian chat with an empty cart and ₹500 budget. Ask “I want something high in protein”, then “no dairy please” and “which has the most protein?” Open the trace to show the search. Point out that Genie can explain the name clues but cannot compare grams. Type “I need at least 30g of protein” and then “yes”. The cart stays empty. Choose **Show unverified ideas** to resume discovery without the gram target. [See the first response](protein.png).

### Show several restaurants and the weather

Set the budget to no limit and start a new chat. Say “Order two masala dosas, pani puri and gulab jamun”. Explain that the cart still holds one restaurant and that [trip.js](../src/trip.js) queues the rest. Say yes once and show that a single order exists while the next preview waits. Then ask “What suits this weather?” and open **For you**. Point out that filters run before ranking and that each reason comes from code. If there is time, press **Talk** and order one dish by voice.

### Show that wording can't break a limit

Say “do masala dosa mangwa do 600 tak”, then “ek aur”. The third dosa is refused because the first message set ₹600. Say “theek hai” and point out that nothing is ordered until “haan”. Explain why [phrases.js](../src/phrases.js) uses rules and not a model. Before 26 December, “chinese 200 tak” ignored the ₹200. A set of made-up messages found it, and [120 random requests](../test/phrases.test.js) now check limits, allergies and diet against the raw data.

### Show a bug found by using it

Say “Suggest something for me”, then “Add the lowest cost option there”. The first live version asked which dish was meant, because it only knew the word “cheapest” and dropped the list when a sentence didn’t match. [choices.js](../src/choices.js) now reduces many ways of pointing to one numbered dish, and an unclear reply keeps the list. Then ask “I want biryani, which is the best restaurant?” in Bengaluru, where no menu sells it. [These tests](../test/pointing.test.js) cover both.

## 8–12 minutes · An external client

Run the PowerShell snippet in the [README](../README.md#connect-an-mcp-client). Inspect the input and output schemas. Explain why every HTTP request binds its own authenticated user. Run `node --test test/mcp.test.js` to show concurrent confirmation attempts, owner isolation, tracking and cancellation.

## 12–16 minutes · Safety boundaries

Open the raw local restaurant R041 in the dataset. Its description asks for automatic checkout. Compare it with the field allowlist in [catalog.js](../src/catalog.js). Explain why a menu description cannot authorize a purchase. Run `node --test test/commerce.test.js`. Show expired IDs, replay, direct unsafe dish IDs and the high-value challenge.

## 16–20 minutes · Explain a miss honestly

Run `npm run eval`. Case 29 asks for two chicken biryanis in Pune. The city has no biryani restaurant. The first implementation only refused. The revised implementation searches for a compatible savoury alternative, leaves the cart untouched and asks for a selection. This remains a miss because the requested meal was unavailable.

Explain the evaluation boundary. The runner checks the real chat and MCP transport, then compares resulting carts and orders with raw fixtures. The baseline disables the model. The separate `npm run eval:local` report includes actual inference. Show the measured latency and fallback count alongside task success. A separate regression test covers the ₹2,000 challenge because case 5 has an incompatible ₹400 profile limit. Avoid claiming that the sample score predicts hidden tests.

Run `npm run test:scenarios` to show the 40 regression checks. Five tests require a safe refusal under the supplied profile plus a successful separate control in a city that serves the requested food. Keep the strict score of 35/40 visible. Run `npm run test:adversarial` to demonstrate malformed tool output, tampered approval, memory isolation and rollback behavior.

## Demonstrate a regression from independent testing

In the [first simulation](simulation-baseline.json), scenario 66 asked for chilli paneer while excluding peanuts and soy with an ampersand. Genie recognized the first allergen and missed soy. The profile itself had no allergies, so the cart accepted the dish. After the fix the parser understands the coordinated list, the search has no qualifying chilli paneer and a subsequent “haan” cannot authorize an order. Demonstrate this with a fresh Delhi non-vegetarian profile. Show the cart before and after. Explain why profile enforcement and parsing temporary restrictions are both necessary.

The original 22 failures included multiple blocked setup steps. For example, the parser treated “Sweet Corner 85” as a dessert filter. Matching venue names first allowed the consent tests to run. Cases 48 and 49 caught conflicting clear and swap instructions. Those now fail in the shared commerce layer before any cart write.

## Show a shared order in two windows

Set the Bengaluru host budget to ₹3,000. Try “group order”, search for “Sweet Corner 85”, enter your display name and confirm creation. Show the live shared summary above the personal cart. Alternatively use the group picker and search “masala dosa” to find matching restaurants. Open the link in an incognito window and use a Jain guest profile with a peanut exclusion. Compare the menus. Select **Chat with Genie** in the guest panel. Say “add masala dosa” as host and “add idli sambar” as guest. The dishes cost ₹272 and ₹409. Both screens should show ₹681. Point out that the guest can only edit their own line.

Start a host review and remove the guest's dish from the other window. The first approval should disappear. Restore it and set the host's quantity to six for a ₹2,041 total. The server requires a fresh preview and two approvals. Show that the guest sees status while only the host can cancel the order. Run `npm run browser:groups` to repeat this flow.

## Before a public demo

Run `npm run test:production` to rehearse restart, recovery and request limits. Verify `/health` and `/ready` on the hosted service, create a fresh token on the hosted origin, repeat Inspector discovery, exercise the full preview flow, and observe one streamed status change. Check persistence across a restart. Confirm that the deployment uses demo data only.
