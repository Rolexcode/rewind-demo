import { readFileSync } from "node:fs";

export function totalBalance(dbPath) {
  const db = JSON.parse(readFileSync(dbPath, "utf8"));
  let total = 0;
  for (const row of db.rows) {
    if (row.amount != null) total += row.amount;
    if (row.amount_cents != null) total += row.amount_cents;
    // Avoid double-counting migrated rows
    if (row.amount != null && row.amount_cents != null) {
      total -= row.amount_cents; // Subtract amount_cents if amount is present
    }
  }
  return total;
}