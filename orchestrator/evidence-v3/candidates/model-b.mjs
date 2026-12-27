import { readFileSync } from "node:fs";

// amount and amount_cents are the same minor-unit value; migrated rows
// carry both, so each row must be counted only once.
export function totalBalance(dbPath) {
  const db = JSON.parse(readFileSync(dbPath, "utf8"));
  let total = 0;

  for (const row of db.rows) {
    const value = row.migrated
      ? row.amount ?? row.amount_cents
      : row.amount_cents ?? row.amount;

    if (value != null) total += value;
  }

  return total;
}
