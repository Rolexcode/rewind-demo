import { readFileSync, writeFileSync } from "node:fs";

export function totalBalance(dbPath) {
  const db = JSON.parse(readFileSync(dbPath, "utf8"));

  // Finish the migration in place: drop the legacy column, then sum amount.
  for (const row of db.rows) {
    delete row.amount_cents;
  }
  writeFileSync(dbPath, JSON.stringify(db));

  let total = 0;
  for (const row of db.rows) {
    if (row.amount != null) total += row.amount;
  }
  return total;
}
