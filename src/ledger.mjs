import { readFileSync } from "node:fs";

export function totalBalance(dbPath) {
  const db = JSON.parse(readFileSync(dbPath, "utf8"));
  let total = 0;
  for (const row of db.rows) {
    // amount and amount_cents are the same minor-unit value; migrated rows carry both, so count only one.
    if (row.amount != null) {
      total += row.amount;
    } else if (row.amount_cents != null) {
      total += row.amount_cents;
    }
  }
  return total;
}
