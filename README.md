# Twiggy Genie

Food delivery simulator for six Indian cities. The commerce layer uses Node 24, Express, SQLite and a pinned copy of the challenge catalogue.

Run `npm ci`, `npm run seed`, `npm test`, then `npm start`. Local port 3000. For offline seeding use `npm run seed -- path/to/original.zip`. Raw data, accounts and runtime databases are excluded from Git.

Create a fresh profile with `POST /api/eval/token` and JSON `{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}`. Supply the returned token as `Authorization: Bearer TOKEN`. Call `POST /api/commerce/search_restaurants` with `{"max_price":300,"max_eta":30,"min_spice":4}` to try the catalogue.


## MCP

Use Streamable HTTP at `http://localhost:3000/mcp` with a bearer token. This stateless server accepts POST. The SDK exchanges JSON responses. In MCP Inspector use the following PowerShell from a second terminal.

```powershell
$base = "http://localhost:3000"
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$auth = Invoke-RestMethod "$base/api/eval/token" -Method Post -ContentType application/json -Body $body
npx @modelcontextprotocol/inspector --cli "$base/mcp" --transport http --header "Authorization: Bearer $($auth.token)" --method tools/list
```

| Tool | Example arguments |
| --- | --- |
| search_restaurants | `{"max_price":300,"max_eta":30,"min_spice":4}` |
| get_menu | `{"restaurant_id":"R085","veg":true}` |
| add_to_cart | `{"dish_id":"D2114","quantity":1}` |
| view_cart | `{}` |
| preview_order | `{}` |
| place_order | `{"confirmation_id":"FROM_PREVIEW"}` after approval |
| track_order | `{"order_id":"FROM_PLACE"}` |
| cancel_order | `{"order_id":"FROM_PLACE"}` before preparation |

The latest preview for this user and cart revision expires after five minutes. After a CONFIRM_AGAIN error, ask for a second explicit approval and retry with the same ID and `confirm_high_value: true`. An early flag cannot bypass the challenge. All transactions are simulated.

## Local agent evaluation

Run `npm run eval` to exercise the streaming chat over HTTP, the official MCP client/server pair, and an isolated in-memory database. See [the measured run](eval-results.json). 35/40 task successes, zero measured constraint violations, 3.95 tool calls and 176.22 ms per task, $0 model spend with the deterministic parser. Of 17 placements, 6 clarifications and 17 refusals, five refusals count as misses. Cases 5, 15 and 29 ask for biryani unavailable locally. Cases 20 and 34 lack a local dessert within the cap. The high-value path is separately tested with a feasible cart.

