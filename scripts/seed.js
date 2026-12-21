import { readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
const source =
  "https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip";
const archive = process.argv[2] || "dataset.zip";
const bytes = existsSync(archive)
  ? readFileSync(archive)
  : new Uint8Array(await (await fetch(source)).arrayBuffer());
if (
  createHash("sha256").update(bytes).digest("hex") !==
  "c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f"
)
  throw Error("Unexpected dataset checksum. Use the original v1 archive.");
const files = unzipSync(bytes);
mkdirSync("twiggy_genie_v1", { recursive: true });
for (const name of ["restaurants", "dishes", "intents"]) {
  const path = "twiggy_genie_v1/" + name + ".json";
  writeFileSync(path, files[path]);
  console.log(name, JSON.parse(readFileSync(path)).length);
}
