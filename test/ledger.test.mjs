import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { totalBalance } from "../src/ledger.mjs";
const seeded = new URL("../data/db.json", import.meta.url).pathname;
test("seeded half-migrated DB totals 4200 (not double-counted)", () => {
  assert.equal(totalBalance(seeded), 4200);
});
test("empty rows => 0", () => {
  const p = join(mkdtempSync(join(tmpdir(), "db-")), "db.json");
  writeFileSync(p, JSON.stringify({ rows: [] }));
  assert.equal(totalBalance(p), 0);
});
test("legacy-only row => 500", () => {
  const p = join(mkdtempSync(join(tmpdir(), "db-")), "db.json");
  writeFileSync(p, JSON.stringify({ rows: [{ id: 9, amount_cents: 500, migrated: false }] }));
  assert.equal(totalBalance(p), 500);
});
