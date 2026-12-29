# Night-shift Repair Agent — demo script (~90s, payoff-first)

Corrections applied (Claude review, 29 Dec): payoff first; no staged
"malicious instruction in the repo" claim — the 403s are a connector
allowlist probe, nothing more; no fork/race numbers (earlier
iterations, not this agent). Every number from a real run
(`EVIDENCE.md`). If showing recorded evidence, say so.

## 0:00–0:15 — Payoff first

**Show:** fix-only PR diff (one file, `src/ledger.mjs`) beside the
red Actions run that caused it.

**Say:** "CI went red at night. By morning this pull request was
waiting — one file changed, parented on the exact commit that
failed, opened only after a human approved it. Nobody was awake
when it was written. Here's how."

## 0:15–0:35 — Red build wakes the Sprite

**Show:** red run → relay step → Sprite suspended → wake.
120k-row half-migrated ledger: actual 960211502, expected 600291771.

**Say:** "On failure, CI sends a signed webhook — delivery id,
timestamp and body inside the signature. It wakes the sleeping
Sprite hosting the agent. Bad signatures and stale timestamps get
401; a replayed delivery runs nothing twice."

## 0:35–1:00 — Repair, judged by tests

**Show:** run report: exact SHA, setup seeds 120k rows, tests red
2/4, model fix inside `src/` only, tests green 4/4.

**Say:** "It only touches repos in its config allowlist, pulls the
exact failing commit, re-seeds the state, and confirms the failure
with the repo's own tests. A model call from inside the Sprite —
key held by Fly's connector, never on the machine — proposes a
fix. Every edited path is validated; the tests judge it, not the
model. If they stay red, it reports no-fix."

## 1:00–1:15 — Connector limits + isolation

**Show:** probe results `GET /user -> 403`, `DELETE repo -> 403`,
`token_env=0`; 21/21 tests incl. malicious symlink regression.

**Say:** "The GitHub connector only allows the paths the agent
needs — account and delete calls are refused at the gateway, and
there's no token on the Sprite at all. Secrets are root-owned,
repo code runs as nobody with no network, and a symlink-escape
attack is covered by malicious regression tests, 21 of 21."

## 1:15–1:30 — Approval, second repo, close

**Show:** `approve.mjs --dry-run` → awaiting-approval → PR; demo-2
PR beside it.

**Say:** "A passing fix still isn't a PR — a separate approval
secret opens it, one command, and whoever triggers a run can't
approve it. Same general agent, second repo, different bug, woken
from suspension. It never merges itself. CI red at night; repair
waiting by morning."

## Pre-record checklist

- [ ] Rotate webhook secret before recording (pending Olaleye);
      never show secret values.
- [ ] Do not merge fix PRs before recording — main stays red.
- [ ] Sprite suspended before the wake shot.
- [ ] Tabs: red Actions run, PR diff, run report, 403 probe, 21/21.
- [ ] Say plainly if any shot is recorded evidence, not live.
