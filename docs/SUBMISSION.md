# Round 2 submission draft

## Links

- [Public repository](https://github.com/GHOSTRIDER74/twiggy-genie)
- [Live app](https://twiggygenie.duckdns.org). Submit this root URL after completing the hosted checks below.

## Three lines for the form

Twiggy Genie turns food requests into a reviewable solo or shared cart across 120 restaurants in six cities and tracks confirmed orders live.
I built a Node.js commerce API, eight authenticated MCP tools and a streaming web agent with Gemini, Groq and local Qwen. Code enforces diet, allergies, budgets and confirmation.
One request can span three restaurants, by voice or text. Next I’d test larger groups under load and add real delivery partners.

## Before locking the links

- Verify that GitHub shows the public repository created after the unlock. Review the actual commit dates in IST with `git log --format="%ai %s"`. The checklist asks for commits across five days. Keep real dates and commit meaningful remaining work as it happens.
- Run `npm run check:history` from a full clone with the latest remote refs. It checks reachable Git objects and staged files for local configured credentials, common key formats and sensitive filenames. It cannot rule out every secret. Review unrecognized files and the staged diff manually.
- Run `npm test`, `npm run simulate` and `npm run eval`. Review [README](../README.md), [environment template](../.env.example), [architecture](../ARCHITECTURE.md) and [walkthrough](WALKTHROUGH.md).
- The original 40 intents have their own strict score. The 100 extra cases are developer-authored regression tests. Neither score predicts the judges' private cases.

## Guided deployment check

1. Choose a host with a persistent volume, TLS, long-lived streaming and availability through January 31. Confirm whether it sleeps or expires. Reserve time to fix issues before the December 27 deadline.
2. Follow [the production guide](OPERATIONS.md) together. Set the HTTPS origin, trusted proxy addresses and database mount. Initialize only a new database. Supply model credentials via the host secret manager. Preserve the bearer header and disable buffering for chat and events.
3. From a fresh incognito window on a second device or network, open the root URL. Confirm guest entry, browsing, signup, sign out and sign in. Check the live tool trace and cart before and after a refresh.
4. Replace `$base` in the [Inspector example](../README.md#connect-an-mcp-client) with that HTTPS origin. Test `GET /health`, `GET /ready`, `POST /api/eval/token` and `POST /mcp`. Confirm missing authorization fails. List all eight tools and compare their names and schemas. Test a blocked allergen and one safe selection.
5. Verify that checkout rejects a missing confirmation. Preview and approve a simulated order, check live status changes and cancel within the allowed window. Verify a second token cannot see or cancel it. Restart the host and confirm the existing account and order persist.
6. Keep the service available independently of the development computer. Check provider quota, backup scheduling, uptime monitoring and hosting expiry. Recheck the public links before submission. Only the entrant can attest to authorship and understanding of the code.
