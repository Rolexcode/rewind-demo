# Night-shift Repair Agent

A personal agent that lives on a Fly Sprite. When CI goes red on one of my
small Node repos, a signed webhook wakes it. It pulls the exact failing
commit through Fly's GitHub connector (no GitHub token ever enters the
Sprite), reproduces the failure, asks a model — via the OpenRouter
connector, key also never on the Sprite — for a bounded fix, reruns the
tests, and waits for my approval before opening a PR containing only the fix.

- Agent: `night-shift/agent.mjs` (config-driven repo allowlist,
  editable-path bounds, replay-protected signed webhook: signature covers
  delivery id + timestamp + body, 5-minute window, persisted delivery ids;
  separate approval secret; authenticated report)
- Demo app in this repo: a half-migrated 120,000-row ledger
  (`node seed.mjs && node --test`, 4 tests) that double-counts migrated
  rows on `main` — CI is red by design until the agent's fix PR merges.
- Second demo repo: `Rolexcode/nightshift-demo-2` (different bug:
  discount tier boundaries), same agent, config only.
- Evidence, demo script, description: `night-shift/EVIDENCE.md`,
  `night-shift/DEMO_SCRIPT.md`, `night-shift/DESCRIPTION.md`.

Built during Fly Hack-mas (26 Dec 2026 – 1 Jan 2027) on a Sprite with
GitHub + OpenRouter connectors. A human merges every PR.
