// Local pre-push check. Report object IDs only, never matching text or configured values.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
const git = (args, input) =>
  execFileSync("git", args, { input, maxBuffer: 128 * 1024 * 1024 });
if (git(["rev-parse", "--is-shallow-repository"]).toString().trim() !== "false")
  throw Error("Fetch the full history before scanning.");
const values = [];
for (const file of [".env", ".env.benchmark"]) {
  if (!existsSync(file)) continue;
  for (const [name, value] of Object.entries(
    parseEnv(readFileSync(file, "utf8")),
  )) {
    if (/key|password|token|secret/i.test(name) && value.length >= 10)
      values.push(Buffer.from(value));
  }
}
const pattern =
  /\b(?:AIza[\w-]{35}|gsk_[a-zA-Z0-9]{32,}|sk-(?:proj-)?[A-Za-z0-9_-]{30,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16})|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:postgres(?:ql)?|mongodb(?:\+srv)?):\/\/[^\s:/]+:[^\s@]+@/;
const ids = new Set();
const flags = new Set();
function visit(id, path) {
  ids.add(id);
  if (
    /(?:^|\/)(?:\.env(?!\.example$)(?:\..*)?|.*\.sqlite(?:-wal|-shm)?|id_rsa|.*\.pem)$/i.test(
      path,
    )
  )
    flags.add(id);
}
for (const line of git(["rev-list", "--objects", "--all"])
  .toString()
  .trim()
  .split("\n")) {
  const [id, ...path] = line.split(" ");
  visit(id, path.join(" "));
}
for (const row of git(["ls-files", "-s", "-z"])
  .toString()
  .split("\0")
  .filter(Boolean)) {
  const [meta, path] = row.split("\t");
  visit(meta.split(" ")[1], path);
}
const data = git(["cat-file", "--batch"], [...ids].join("\n") + "\n");
let blobs = 0,
  commits = 0;
for (let pos = 0; pos < data.length;) {
  const end = data.indexOf(10, pos);
  const [id, kind, size] = data.toString("utf8", pos, end).split(" ");
  if (!size) throw Error("Unable to inspect Git object " + id);
  pos = end + 1 + Number(size) + 1;
  if (kind === "tree") continue;
  if (kind === "commit") commits++;
  if (kind === "blob") blobs++;
  const content = data.subarray(end + 1, pos - 1);
  if (
    values.some((value) => content.includes(value)) ||
    pattern.test(content.toString("latin1"))
  )
    flags.add(id);
}
console.log({ commits, blobs, flagged: flags.size });
if (flags.size) {
  console.error("Review flagged object IDs privately:", [...flags]);
  process.exitCode = 1;
}
