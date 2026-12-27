import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { totalBalance } from "../src/ledger.mjs";
const seeded = new URL("../data/db.json", import.meta.url).pathname;
const expected = JSON.parse(
  readFileSync(new URL("../data/expected.json", import.meta.url), "utf8"));
test(`seeded 120k-row half-migrated DB totals ${expected.total} (not double-counted)`, () => {
  assert.equal(totalBalance(seeded), expected.total);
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
test("new-only + migrated rows counted once each", () => {
  const p = join(mkdtempSync(join(tmpdir(), "db-")), "db.json");
  writeFileSync(p, JSON.stringify({ rows: [
    { id: 1, amount: 300, migrated: true },
    { id: 2, amount: 700, amount_cents: 700, migrated: true },
  ] }));
  assert.equal(totalBalance(p), 1000);
});
