import { readFileSync } from "node:fs";
// Half-applied migration: migrated rows carry BOTH amount (new) and
// amount_cents (legacy). Contract: only count one of them to avoid double-counting.
export function totalBalance(dbPath) {
  const db = JSON.parse(readFileSync(dbPath, "utf8"));
  let total = 0;
  for (const row of db.rows) {
    if (row.amount != null) total += row.amount;
    else if (row.amount_cents != null) total += row.amount_cents;
  }
  return total;
}