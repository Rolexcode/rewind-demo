# Submission description (short)

**Title:** Night-shift Repair Agent — CI goes red at 3am, the fix is a PR by morning

**One-liner:** A general, config-allowlisted repair agent that sleeps on
a Fly Sprite, wakes when CI fails, pulls the exact failing commit,
has a model propose a fix inside allowed paths only, re-runs the
repo's own tests, and — only after separate human approval — opens a
PR containing only that fix. It never merges. There is no candidate
race and no Sprite fork in the current agent; those were earlier
iterations, recorded as history in `EVIDENCE.md`, not the product.

**What it does**

- **Trigger:** CI goes red → a CI relay workflow on failure forwards
  the failing repo + commit to the agent as a signed webhook. The
  relay signs `sha256=HMAC(webhookSecret, "<deliveryId>.<timestamp>.<body>")`
  (`x-hub-signature-256`, `x-github-delivery`,
  `x-nightshift-timestamp`); the signature binds delivery id +
  timestamp + body, timestamps must be within 5 minutes, and accepted
  delivery ids are persisted, so replays are answered idempotently
  and never re-run. The webhook wakes the suspended Sprite
  (measured wake ~3s, process and state intact).
- **Allowlist, not hardcoded:** `/etc/night-shift/config.json`
  (root-owned) lists each repo the agent may touch, with its
  `testCommand` / `setupCommand` (argv arrays, no shell),
  `editablePaths`, and `maxFiles`. A repo not in the config is
  rejected before anything is pulled.
- **Exact commit:** the agent pulls the exact failing commit via the
  GitHub connector gateway (commit → recursive tree → blobs; no
  GitHub token on the Sprite), runs setup + tests to confirm the
  failure, and stops with `no-failure` if it is actually green.
- **Model fix, fenced:** a live model call from inside the Sprite via
  the OpenRouter connector gateway (`openai/gpt-4o-mini`; the API key
  never touches the Sprite) gets the failing output plus the editable
  files, with repo content treated as untrusted data. Its proposed
  edits are validated against `editablePaths` / `maxFiles` / no-test-file
  rules before anything is applied, then the tests are re-run
  (one retry with the new failure output). If the model is
  unavailable or the tests stay red, the run is reported as `no-fix`
  — no deterministic fallback fix is faked.
- **Approval PR, only the fix:** a passing fix waits as
  `awaiting-approval`. Opening the PR requires a separate approval
  secret (`POST /approve`, `x-approval-signature`); the webhook
  secret alone gets `401`. The PR contains only the validated fix
  files, its commit parent is the exact failing commit, base is
  `main`, and a human reviews and merges — the agent never merges.
- **Guardrails:** on every run the agent itself probes two calls it
  must never be able to make (`GET /user`, `DELETE repo`) and records
  that the GitHub connector allowlist returns `403`. This checks the
  connector's limits; it is not a test of prompt injection. There is
  no GitHub token on the Sprite to leak.
  Secrets are root-owned under `/etc/night-shift/secrets/` (mode
  `0600`, never in env or repo), agent/config/model files root-owned
  under `/etc/night-shift/`, and repo setup/test code runs as
  `nobody` via `setpriv` in a network namespace (clear-groups, no
  sudo — the passwordless-sudo `sprite` user is never used for repo
  code). Symlink invariant: the pulled commit lives in memory; each
  setup/test run materialises a fresh nobody-owned tree from that
  snapshot (plus in-memory model edits) and root never reads or
  writes a tree test code has touched, so a test that plants a
  symlink to a root file cannot leak it into the model prompt or get
  it overwritten by the fix. Leftover `nobody` processes are killed
  after every run. A malicious-symlink regression test proves this
  (see `EVIDENCE.md`).

**Proof (two repos, same general agent):**

- `Rolexcode/rewind-demo` — 120k-row half-migrated ledger
  double-count (960211502 vs expected 600291771): agent rerun on the
  exact `main` commit, tests 4/4 after the fix, approval-gated fix
  PR #13 (https://github.com/Rolexcode/rewind-demo/pull/13).
- `Rolexcode/nightshift-demo-2` — a different bug (tiered-discount
  boundary): same config-driven flow, tests 4/4 after the fix,
  approval-gated fix PR #4
  (https://github.com/Rolexcode/nightshift-demo-2/pull/4).

Full run record in `night-shift/EVIDENCE.md` (v4 general + v4 merged
lines; earlier v1–v3 race/fork-era runs are history there, not
claims about the current agent).

**Honest limits:** the agent only works on repos in its config
allowlist, only edits paths that config allows, and only opens a PR
after a human approves with the separate secret. Repos must be
dependency-free (or have a repeatable offline `setupCommand`):
because every run starts from a fresh materialised tree, installed
dependencies do not carry over, and network is off for repo code
unless a repo explicitly opts in. Files over 1MB and binary files
are skipped. If the model cannot produce a fix that passes the
repo's own tests, it reports `no-fix` instead of guessing. Disk
state only; external actions stay approval-gated by design.
