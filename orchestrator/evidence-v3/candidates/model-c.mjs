import { readFileSync, writeFileSync } from "node:fs";

export function totalBalance(dbPath) {
  const db = JSON.parse(readFileSync(dbPath, "utf8"));

  // Finish the migration in place: amount and amount_cents hold the same
  // minor-unit value, so promote legacy-only values and strip the old field.
  let total = 0;
  for (const row of db.rows) {
    if (row.amount == null && row.amount_cents != null) {
      row.amount = row.amount_cents;
    }
    delete row.amount_cents;
    if (row.amount != null) total += row.amount;
  }

  writeFileSync(dbPath, JSON.stringify(db, null, 2) + "\n", "utf8");
  return total;
}
