import { mkdirSync, writeFileSync } from "node:fs";
// Seeded local DB: state that lives on the prepared machine, not in git.
mkdirSync(new URL("./data/", import.meta.url), { recursive: true });
const db = { migration: "v2-half-applied", rows: [
  { id: 1, amount: 1000, amount_cents: 1000, migrated: true },
  { id: 2, amount: 2500, amount_cents: 2500, migrated: true },
  { id: 3, amount_cents: 700, migrated: false },
]};
writeFileSync(new URL("./data/db.json", import.meta.url), JSON.stringify(db, null, 2));
console.log("seeded data/db.json rows=3 migration=v2-half-applied");
