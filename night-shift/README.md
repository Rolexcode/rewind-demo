# Night-shift Repair Agent (on Sprite `rewind`)

A general, config-allowlisted CI repair agent. It sleeps with the
Sprite; when CI goes red, a CI relay workflow on failure sends a
signed webhook that wakes it → it pulls the exact failing commit →
confirms the failure with the repo's own tests → a model proposes a
fix inside allowed paths only → tests re-run → a passing fix waits
for human approval → approval opens a PR containing only the fix →
report. It never merges. There is no candidate race and no Sprite
fork in the current agent (earlier iterations, kept as history in
`EVIDENCE.md`).

## Flow

1. **Red CI → relay webhook.** On test failure, the CI relay workflow
   forwards `{ repository.full_name, commit/head_sha }` to
   `POST /webhook`. This is a signed relay, not GitHub-native: the
   relay signs `sha256=HMAC(webhookSecret, "<deliveryId>.<timestamp>.<rawBody>")`
   into `x-hub-signature-256`, with `x-github-delivery` and
   `x-nightshift-timestamp` (unix seconds, 5-minute window). Accepted
   delivery ids are persisted; replays are answered idempotently and
   never re-run. The webhook wakes the suspended Sprite (~3s
   measured, process/state intact).
2. **Config allowlist.** `/etc/night-shift/config.json` (root-owned;
   see `config.example.json`) lists every repo the agent may touch:
   `{ owner, repo, testCommand, setupCommand, editablePaths, maxFiles }`.
   Commands are argv arrays, executed without a shell. A repo not in
   the allowlist is rejected (`403`) before anything is pulled.
   Currently allowlisted: `Rolexcode/rewind-demo` and
   `Rolexcode/nightshift-demo-2`.
3. **Exact-commit pull + confirm.** The exact failing commit is
   pulled via the GitHub connector gateway (commit → recursive tree →
   blobs; >1MB and binary files skipped; no GitHub token on the
   Sprite). Setup + `testCommand` run unprivileged; if green, the
   run ends as `no-failure`.
4. **Model fix, fenced, re-run.** The model (live via the OpenRouter
   connector gateway, `openai/gpt-4o-mini`; key never on the Sprite)
   gets the failing output + editable file contents, repo content
   treated as untrusted data, and returns JSON file edits. Edits are
   validated against `editablePaths` / `maxFiles` / no-test-file
   rules before applying; then `testCommand` re-runs, with one retry
   fed the new failure output. Model unavailable or tests still red
   → `no-fix`, reported honestly; no deterministic fix is faked.
5. **Approval → PR with only the fix.** A passing fix waits as
   `awaiting-approval` (file contents only in the root-only state
   file, never in the report). `POST /approve` needs the separate
   approval secret (`x-approval-signature`, same HMAC scheme); the
   webhook secret alone gets `401`. The PR contains only the
   validated fix files, commit parent = the exact failing commit
   (even if `main` has moved), base `main`. A human merges.
   `GET /report` requires approval-secret auth; `GET /` is bare health.

## Guardrails / hardening (in progress)

- Secrets root-owned under `/etc/night-shift/secrets/`
  (`webhook.secret`, `approval.secret`, mode `0600`, never in env,
  never in the repo); agent, `config.json`, and `model.json`
  root-owned under `/etc/night-shift/`.
- Repo setup/test code runs as `nobody` via `setpriv`
  (clear-groups, no sudo — the `sprite` user has passwordless sudo
  and is never used for repo code), so untrusted test code cannot
  read or swap root-only files. Agent process itself runs as root.
- GitHub and model access go through Sprites connector gateways;
  no GitHub token and no model API key on the Sprite. The GitHub
  connector allowlist returns `403` for e.g. `GET /user` and
  `DELETE /repos/{owner}/{repo}` (probed/recorded per run as
  injection evidence; `INSTRUCTIONS.md` is the planted fixture).
- Status: this hardening is in progress — verify the deployed
  Sprite matches this contract (paths, ownership, `nobody` test
  execution) before claiming it live; `EVIDENCE.md` is the record.

## Proof

- `Rolexcode/rewind-demo` (120k-row ledger double-count,
  960211502 vs 600291771): rerun on exact `main` commit, 4/4,
  approval fix PR #9 — https://github.com/Rolexcode/rewind-demo/pull/9
- `Rolexcode/nightshift-demo-2` (tiered-discount boundary): same
  general flow, 4/4, approval fix PR #3 —
  https://github.com/Rolexcode/nightshift-demo-2/pull/3

See `EVIDENCE.md` for the full run record and `DEMO_SCRIPT.md` for
the demo flow. `DESCRIPTION.md` is the short submission text.
