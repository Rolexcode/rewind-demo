import { readFileSync } from "node:fs";
export function totalBalance(dbPath) {
  const db = JSON.parse(readFileSync(dbPath, "utf8"));
  let total = 0;
  for (const row of db.rows) total += row.amount ?? row.amount_cents ?? 0;
  return total;
}
