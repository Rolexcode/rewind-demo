import { readFileSync } from "node:fs";
// Half-applied migration: migrated rows carry BOTH amount (new) and
// amount_cents (legacy). Contract: both are the SAME minor-unit value.
// Summing both double-counts migrated rows. (buggy version on main)
export function totalBalance(dbPath) {
  const db = JSON.parse(readFileSync(dbPath, "utf8"));
  let total = 0;
  for (const row of db.rows) {
    if (row.amount != null) total += row.amount;
    if (row.amount_cents != null) total += row.amount_cents;
  }
  return total;
}
