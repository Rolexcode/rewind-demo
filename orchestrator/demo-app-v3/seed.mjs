import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
// Rebuilds the prepared-machine state from scratch: imports 120k ledger
// rows, applies the half-finished migration, builds per-account rollups
// and a tamper-evident audit hash-chain index. This derived state lives
// only on the prepared Sprite (gitignored) -- rebuilding it is the cost
// a checkpoint fork avoids.
const ROWS = 120000;
let s = 42;
const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
mkdirSync(new URL("./data/", import.meta.url), { recursive: true });
const rows = [];
const rollups = {};
let expected = 0, chain = "rewind-audit-genesis";
for (let i = 1; i <= ROWS; i++) {
  const value = 100 + Math.floor(rnd() * 9900);
  const account = "acct-" + (i % 500);
  const kind = i % 5; // 0,1,2 migrated (both fields); 3 legacy-only; 4 new-only
  const row = { id: i, account };
  if (kind <= 2) { row.amount = value; row.amount_cents = value; row.migrated = true; }
  else if (kind === 3) { row.amount_cents = value; row.migrated = false; }
  else { row.amount = value; row.migrated = true; }
  rows.push(row);
  expected += value;
  rollups[account] = (rollups[account] || 0) + value;
  for (let r = 0; r < 25; r++)
    chain = createHash("sha256").update(chain + ":" + i + ":" + value).digest("hex");
}
writeFileSync(new URL("./data/db.json", import.meta.url),
  JSON.stringify({ migration: "v2-half-applied", rows }));
writeFileSync(new URL("./data/index.json", import.meta.url),
  JSON.stringify({ rollups, auditChainHead: chain, rows: ROWS }));
writeFileSync(new URL("./data/expected.json", import.meta.url),
  JSON.stringify({ total: expected, rows: ROWS }));
console.log(`seeded rows=${ROWS} expected=${expected} chain=${chain.slice(0, 12)}`);
