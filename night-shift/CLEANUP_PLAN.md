# Cleanup plan — rewind-demo PRs #1–#6 and the v4 consolidation

**Status: SUPERSEDED (2026-12-28).** This plan's main steps have
already happened and its framing is stale; it is kept only as a
record of the earlier iterations. Per `EVIDENCE.md` (v4 general +
v4 merged): the consolidated v4 PR #7 was merged to `rewind-demo`
`main` (`721f4fd`), `nightshift-demo-2` exists with setup PR #1
merged to `main` (`09427c0`), and the general agent's approval-gated
fix PRs are `rewind-demo` #9 and `nightshift-demo-2` #3. The current
agent is config-allowlist / exact-commit / model-fix-in-allowed-paths
/ test re-run / approval PR with only the fix — **no candidate race,
no Sprite fork**; every race/fork mention below is historical
(v1–v3), not a claim about the current agent. Remaining items from
this plan (e.g. closing PRs #1–#6, CI relay workflow add) still need
Olaleye's explicit approval naming that step; nothing below should
be executed from this file without re-checking current state.
Current docs: `DESCRIPTION.md`, `README.md`, `DEMO_SCRIPT.md`,
`EVIDENCE.md`.

## Where things stand

Six PRs are open on `Rolexcode/rewind-demo`, each a superseded
iteration of the same story:

| PR | What it was | Superseded by |
| -- | ----------- | ------------- |
| #1 | Fork-race proof of concept | #2, then night-shift |
| #2 | Fork-race demo polish | #3, then night-shift |
| #3 | Fork race 3 (120k-row ledger, winner PR from inside Sprite) | night-shift v1–v3 |
| #4 | Night-shift v1 (deterministic candidates, approval PR) | #5 |
| #5 | Night-shift v2 (separate approval secret, external signed POST) | #6 |
| #6 | Night-shift v3 (live model repair via OpenRouter gateway) | v4 consolidation |

The evidence for all of them is already recorded locally
(`fork-race/RUN_RECORD*.md`, `night-shift/EVIDENCE.md`), so closing
them loses no proof — the PRs themselves stay readable after closing.

Locally prepared and ready to land (this task, no GitHub writes made):

- `night-shift/demo-repos/rewind-demo/` — evidence-matching demo app:
  `seed.mjs` (120k rows, identical to `fork-race/demo-app-v3`),
  buggy `src/ledger.mjs`, 4 tests, CI workflow (push +
  workflow_dispatch, Node 22, `npm test`), `.gitignore` for `data/`.
  Verified: red on the bug (960211502 vs 600291771), 4/4 green with
  the count-once fix in a temp copy.
- `night-shift/demo-repos/nightshift-demo-2/` — second repo, different
  bug (tiered-discount `>` vs `>=` boundary), 4 tests, same CI,
  README. Verified: 2 boundary tests red on the bug, 4/4 green with
  the `>=` fix in a temp copy.

## The plan, in order

1. 🔒 **Create the v4 PR** on `rewind-demo` from a fresh branch off
   `main`, containing the consolidated final state and nothing else:
   - demo app at repo root (`package.json`, `seed.mjs`, `src/`,
     `test/`, `.github/workflows/test.yml`, `.gitignore`, `README.md`
     from `demo-repos/rewind-demo/`),
   - `night-shift/` (`agent.mjs`, `README.md`, `EVIDENCE.md`,
     `DEMO_SCRIPT.md`, `DESCRIPTION.md`, this plan),
   - README top section rewritten as the night-shift story (agent on
     Sprite `rewind`, signed relay webhook, config allowlist,
     exact-commit pull, model fix in allowed paths, test re-run,
     approval-gated PR with only the fix) — replacing the
     fork-race-era framing, with the fork race kept only as
     "earlier iteration" history in `EVIDENCE.md`. (Superseded
     wording fixed 2026-12-28; the original step described an
     isolated candidate race, which is not the current agent.)
   - PR body: what v4 consolidates, links to #1–#6 as superseded
     iterations, evidence summary, and the explicit note that CI on
     this branch is **red by design** (buggy ledger on purpose — that
     red run is the demo trigger).
2. **Verify the v4 PR before merge** (read-only): diff matches the
   local files, CI ran and failed only on the two ledger assertions
   (960211502 vs 600291771; 1700 vs 1000), no secrets in the diff,
   README renders correctly.
3. 🔒 **Merge the v4 PR to `main`** — only on Olaleye's named go-ahead
   after he's seen the diff. Note the consequence to confirm with him
   at merge time: `main` stays deliberately buggy so CI stays red and
   the demo can re-trigger; the agent's fix PR is the demo outcome and
   is merged by him only when he decides the demo no longer needs a
   live red `main`.
4. 🔒 **Close PRs #1–#6 as superseded** — only after the v4 merge, and
   only with Olaleye's explicit approval (one approval can name the
   batch, but it must name it). Each gets a closing comment linking
   the merged v4 PR and its evidence file, e.g. "Superseded by #<v4>
   (night-shift consolidation); run evidence preserved in
   `night-shift/EVIDENCE.md`." Do not delete the branches in the same
   step; branch deletion is a separate 🔒 decision after the
   submission is in.
5. 🔒 **Create `nightshift-demo-2`** as its own repo from
   `demo-repos/nightshift-demo-2/`, push `main` (buggy, CI red by
   design), and confirm the first CI run fails only on the two
   boundary tests (5000 vs 4750; 9500 vs 9000). This is the encore /
   generalisation demo — create it only if Olaleye wants the second
   live run; the files are ready either way.
6. **Final check** (read-only): `main` tree matches the plan, exactly
   one open PR story (none, or the fresh agent fix PR from a demo
   run), README night-shift framing live, submission description
   (`DESCRIPTION.md`) links updated to the merged v4 PR.

## Explicitly not doing without approval

- Closing or commenting on any of #1–#6.
- Merging anything to `main`, including a winning agent fix.
- Creating the `nightshift-demo-2` repo or pushing to any repo.
- Deleting branches, posting publicly, or submitting the entry.
