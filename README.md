# Twiggy Genie

Food delivery simulator for six Indian cities. The commerce layer uses Node 24, Express, SQLite and a pinned copy of the challenge catalogue.

Run `npm ci`, `npm run seed`, `npm test`, then `npm start`. Local port 3000. For offline seeding use `npm run seed -- path/to/original.zip`. Raw data, accounts and runtime databases are excluded from Git.

Create a fresh profile with `POST /api/eval/token` and JSON `{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}`. Supply the returned token as `Authorization: Bearer TOKEN`. Call `POST /api/commerce/search_restaurants` with `{"max_price":300,"max_eta":30,"min_spice":4}` to try the catalogue.

