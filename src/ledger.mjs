import { readFileSync } from "node:fs";
// Half-applied migration: migrated rows carry BOTH amount (new) and
// amount_cents (legacy). Summing both double-counts migrated rows.
export function totalBalance(dbPath) {
  const db = JSON.parse(readFileSync(dbPath, "utf8"));
  let total = 0;
  for (const row of db.rows) {
    if (row.amount != null) total += row.amount;
    if (row.amount_cents != null) total += row.amount_cents;
  }
  return total;
}
