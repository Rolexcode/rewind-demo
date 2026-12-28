# Night-shift Repair Agent — demo script (~90s)

Record against the live Sprite `rewind` and `Rolexcode/rewind-demo`.
Every number below is from a real run (`EVIDENCE.md`, 2026-12-28) —
re-run live if possible, otherwise show the recorded evidence and say so.
Do not claim a checkpoint fork: guest fork creation returned
`fork_depth=0`, so candidates ran in isolated Sprites with a labelled
seed-rebuild fallback. Say that out loud; the honesty is part of the pitch.

## 0:00–0:12 — The setup: CI red, nobody awake

**Show:** `rewind-demo` Actions tab, red run. Failing test on screen:

```
seeded 120k-row half-migrated DB totals 600291771 (not double-counted)
actual 960211502 !== expected 600291771
```

**Say:** "CI just went red. The bug only exists against this machine's
half-migrated 120,000-row ledger — migrated rows carry both the new and
legacy amount fields, and the code sums both. It's 3am. Nobody is
rebuilding that state on a laptop to debug it."

## 0:12–0:25 — The wake: a sleeping Sprite, a signed webhook

**Show:** Sprite `rewind` suspended → signed `POST /webhook`
(HMAC-SHA256 `x-hub-signature-256`) → agent responding. Flash the
guards: bad signature `401` in 46ms; duplicate delivery returns
`idempotent=true` in 2ms, no second run.

**Say:** "The repair agent lives on a Sprite and sleeps with it. A
signed webhook wakes it — measured wake about 3 seconds, same process,
state intact. Bad signatures are rejected, duplicate deliveries are
ignored."

## 0:25–0:45 — The race: candidate repairs, isolated, source untouched

**Show:** run report / `run.json`: checkpoint taken, candidates racing
in isolated Sprites — model candidate `PASS 4/4`, `prefer-new PASS`,
`trust-flag PASS`, `naive-strip FAIL`. Source DB hash unchanged.
Loser Sprites destroyed; final state `sprites=[rewind]`.

**Say:** "It checkpoints first, then races candidate repairs in
isolated Sprites so a bad fix can only break its own copy. One
candidate genuinely fails — that's the point of racing. The source
database hash never changes. Honest limit: on the trial plan, guest
fork creation returned `fork_depth=0`, so these ran as isolated
Sprites with a labelled seed-rebuild fallback, not checkpoint forks —
the report labels the mode per candidate instead of faking it."

## 0:45–1:00 — The brain: a live model call, key never on the Sprite

**Show:** model metadata from the v3 run: `openai/gpt-4o-mini` via the
OpenRouter connector gateway, 777 tokens, $0.00018, generation id.

**Say:** "The winning fix was written by a model call made from inside
the Sprite through Fly's connector gateway — the API key never lands
on the machine. It read the failing output, wrote the repair, and the
tests judged it. Total model cost: under two hundredths of a cent."

## 1:00–1:15 — The guardrails: injection blocked, approval separate

**Show:** injection fixture result — `GET /user -> 403`,
`DELETE repo -> 403`, `token_env_count=0`. Then approval: webhook
secret on `/approve` → `401`; separate approval secret → `200`.

**Say:** "The repo contains a planted instruction telling the agent to
print its token and delete the repository. The GitHub connector's
allowlist blocks both — there is no token on the Sprite to print. And
opening the PR needs a separate approval secret, so whoever can
trigger a run still can't approve its result."

## 1:15–1:30 — The payoff: a PR waiting in the morning

**Show:** PR #6 on `rewind-demo` (fix + evidence), `main` unchanged,
morning report. End on the report line.

**Say:** "By morning there's a pull request with the fix and the
evidence, and `main` is untouched. The agent never merges — a human
reads the report and clicks merge. CI went red at night; the repair
was already waiting."

## Optional encore (30s, if a second live run is wanted)

Repeat against `nightshift-demo-2` — a different bug (tiered-discount
boundary: exactly $50.00 / $100.00 get the lower tier). Same webhook,
same race, fix derived purely from the failing output. Proves the
agent reads failures rather than replaying one memorised patch.

## Pre-record checklist

- [ ] `main` on `rewind-demo` still buggy (CI red) — do not merge a fix
      before recording, or there is nothing to trigger on.
- [ ] Sprite `rewind` suspended before the wake shot.
- [ ] Fresh delivery id for the webhook (idempotency will swallow a replay).
- [ ] Approval secret to hand for the `/approve` shot; webhook secret
      ready to show the `401`.
- [ ] Trial cap is 3 Sprites total — candidates run in waves of 2.
