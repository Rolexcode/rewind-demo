# Night-shift Repair Agent — demo script (~90s)

Record against the live Sprite `rewind`, `Rolexcode/rewind-demo`, and
`Rolexcode/nightshift-demo-2`. The flow on camera is the real one:
**red CI → CI relay workflow on failure → signed webhook → Sprite
wakes → exact failing commit pulled → tests confirm → model fix in
allowed paths → tests re-run → human approval → PR with only the
fix.** Every number below is from a real run (`EVIDENCE.md`,
2026-12-28) — re-run live if possible, otherwise show the recorded
evidence and say so. Do not claim a candidate race or a Sprite fork:
the current general agent has neither; those were earlier iterations
and are history in `EVIDENCE.md`, not the pitch.

## 0:00–0:15 — The setup: CI goes red, nobody awake

**Show:** `rewind-demo` Actions tab, red run on `main`. Failing test
on screen:

```
seeded 120k-row half-migrated DB totals 600291771 (not double-counted)
actual 960211502 !== expected 600291771
```

Then the relay step: on failure, the CI relay workflow forwards the
repo + failing commit to the agent.

**Say:** "CI just went red — a half-migrated 120,000-row ledger is
double-counting migrated rows. It's 3am, nobody is awake, and nobody
is rebuilding that state on a laptop. So the failure itself calls
for help: the relay workflow sends the repo and the exact failing
commit to the repair agent."

## 0:15–0:30 — The wake: signed webhook, sleeping Sprite

**Show:** Sprite `rewind` suspended → signed `POST /webhook` arrives
→ agent responding. Flash the guards: signature covers delivery id +
timestamp + body (5-minute window), bad signature `401`, replayed
delivery answered idempotently, no second run.

**Say:** "The agent lives on a Sprite and sleeps with it. The signed
webhook wakes it — measured about 3 seconds, same process, state
intact. The signature binds the delivery id and timestamp, so a
captured webhook can't be replayed later to trigger another run."

## 0:30–0:50 — The repair: exact commit, allowlist, fenced model fix

**Show:** run report: repo checked against the config allowlist
(`rewind-demo` + `nightshift-demo-2`, each with its own test command
and editable paths), exact failing commit pulled via the GitHub
connector, tests re-run red to confirm, then the model proposal —
edits only inside `editablePaths` (here `src/`), no test files,
within `maxFiles` — applied and tests re-run: `4/4` green.

**Say:** "It only works on repos in its config allowlist, and it
pulls the exact commit that failed — not whatever `main` looks like
now. It re-runs the repo's own tests to confirm the failure, then a
model call from inside the Sprite — through the connector gateway,
so the API key never lands on the machine — proposes a fix. The
agent validates every edited path against the allowlist before
applying anything, then re-runs the tests. The tests judge the fix,
not the model. If they stay red, it reports no-fix instead of
guessing."

## 0:50–1:05 — The guardrails: injection blocked, secrets fenced

**Show:** injection fixture result — `GET /user -> 403`,
`DELETE repo -> 403`, `token_env=0`. Then the hardening layout:
root-owned `/etc/night-shift/` (secrets `0600`), test code running
as `nobody`, no sudo.

**Say:** "The repo contains a planted instruction telling the agent
to print its token and delete the repository. The GitHub connector's
allowlist blocks both — and there is no token on the Sprite to
print. Secrets are root-owned under `/etc/night-shift`, and the
repo's own test code runs as `nobody` with no sudo, so untrusted
code can't read or swap them. That hardening is being verified on
the Sprite — the evidence file says exactly what's proven."

## 1:05–1:20 — Approval: a human lets the PR out

**Show:** run sitting at `awaiting-approval`; webhook secret on
`/approve` → `401`; separate approval secret → `200` and the PR
opens. Diff on screen: only the fix file (`src/ledger.mjs`), commit
parent is the exact failing commit, base `main`.

**Say:** "A passing fix doesn't become a PR by itself. Opening it
needs a separate approval secret, so whoever can trigger a run still
can't approve its result. And the PR contains only the fix — nothing
else rides along."

## 1:20–1:30 — The payoff: two repos, same agent, PR by morning

**Show:** PR #9 on `rewind-demo`
(https://github.com/Rolexcode/rewind-demo/pull/9) and PR #3 on
`nightshift-demo-2`
(https://github.com/Rolexcode/nightshift-demo-2/pull/3) — a
different bug, tiered-discount boundary, same config-driven flow,
4/4 each. `main` untouched on both. End on the report line.

**Say:** "Same general agent, two different repos, two different
bugs — a ledger double-count and a discount boundary — each ending
in an approval-gated PR with only the fix. The agent never merges.
CI went red at night; by morning the repair was already waiting for
a human to click merge."

## Pre-record checklist

- [ ] `main` on both demo repos still buggy (CI red by design) — do
      not merge a fix PR before recording, or there is nothing to
      trigger on.
- [ ] CI relay workflow present on the repo being recorded and
      pointing at the agent; if it is not live yet, say so on camera
      and trigger the signed webhook manually instead of implying
      the relay fired. (Last evidence line recorded the workflow
      add as still needing approval — check current state first.)
- [ ] Sprite `rewind` suspended before the wake shot; hardening
      layout (`/etc/night-shift`, `nobody` test execution) verified
      on-Sprite if it is shown as live.
- [ ] Fresh delivery id for any manual webhook (idempotency will
      swallow a replay).
- [ ] Approval secret to hand for the `/approve` shot; webhook
      secret ready to show the `401`. Never show secret values.
- [ ] Config allowlist on the Sprite matches the repos being demoed
      (`editablePaths`, test commands) before the run.
