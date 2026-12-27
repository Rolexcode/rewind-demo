import { readFileSync } from "node:fs";
export function totalBalance(dbPath) {
  const db = JSON.parse(readFileSync(dbPath, "utf8"));
  const rows = Array.isArray(db?.rows) ? db.rows : [];
  let total = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const value = row.amount_cents ?? row.amount ?? 0;
    if (typeof value === "number" && Number.isFinite(value)) total += value;
  }
  return total;
}
