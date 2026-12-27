# rewind-demo

Stateful bug demo for Rewind fork race. `main` is red: a half-applied
migration left migrated rows with both `amount` and `amount_cents`, and
`totalBalance` sums both. Seeded DB (`node seed.mjs` -> `data/db.json`,
gitignored) is machine state a Sprite checkpoint/fork inherits.
