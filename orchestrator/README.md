# Rewind — the agent that can only open a PR

Fly.io Hack-mas entry (build window 26 Dec 2026 – 1 Jan 2027).

> My build broke. My agent woke up in a Sprite, checkpointed itself,
> tried a fix — and it physically cannot touch `main` or leak my token:
> it never held one, and the connector only lets it open a PR.

## How it works

1. **Wake in a Sprite.** Rewind runs inside a Fly Sprite, where the
   GitHub connector's OAuth token is held by Fly and *never enters the
   Sprite*. All GitHub calls go through the connector gateway
   (`sprite-env connectors find github`).
2. **Checkpoint before touching anything.** A Sprite checkpoint
   snapshots the writable filesystem overlay, so the pre-fix state is
   one restore away.
3. **Try the fix, run the tests.**
4. **Tests pass → publish as a PR, via the Git Data API.** The
   connector is an HTTP gateway, not git transport, so there is no
   `git push`. Rewind creates blobs → tree → commit → a `rewind/*`
   branch ref → pull request, all over HTTP. `main` is only ever read.
   A human merges.
5. **Tests fail → roll back.** The verdict is written to disk and
   *checkpointed itself* before restoring the pre-fix checkpoint —
   because restore replaces the overlay and kills the session, an
   un-checkpointed verdict would be erased by its own rollback. On the
   next boot, Rewind recovers the verdict from the read-only checkpoint
   mount (`/.sprite/checkpoints/`, last five) and reports it.

## Why it can't touch main (three layers, honestly labelled)

| Layer | What it stops | Status |
|---|---|---|
| No token in the Sprite | Token leak/exfiltration — there is nothing to steal | Connector design |
| Gateway allowlist (deny-by-default, path-level) | Every GitHub endpoint except 7 Git Data/PR paths on one repo: no `PATCH refs/heads/main`, no deletes, no other repos, no `/user` | **To prove live** (`scripts/prove-allowlist.ts`) |
| Client-side mirror + branch guard | This code won't even *send* a non-allowlisted request or create a ref outside `rewind/*` | Unit-tested |
| Branch protection on `main` | The last inch the path allowlist can't see: `POST /git/refs` body could name `main` if the client guard were bypassed | Repo setting, set before demo |

## Layout

```
src/allowlist.ts         policy + branch guard (single source of truth)
src/github-git-data.ts   gateway client: blob/tree/commit/ref/PR, no token anywhere
src/checkpoint.ts        sprite-env CLI / POST /v1/checkpoint / stub
src/state.ts             atomic state-to-disk + verdict recovery from mount
src/test-runner.ts       test command with timeout + bounded output
src/orchestrator.ts      checkpoint -> fix -> test -> PR or rollback
src/allowlist-proof.ts   safe live probes (see below)
src/index.ts             CLI: demo (dry) / resume / run --live
scripts/prove-allowlist.ts
examples/broken-app/     deliberately broken sum.js for the dry demo
tests/                   node:test, mocked fetch, no network
```

## Run it (local, no Fly, no GitHub, no spend)

Requires Node ≥ 22.6 (native TypeScript type-stripping; zero runtime
dependencies, tests need no install).

```sh
npm test                 # unit tests, mocked fetch
npm run demo:dry         # good fix: checkpoint -> fix -> tests pass -> would open PR
node src/index.ts demo --bad-fix   # bad fix: verdict checkpointed -> rollback
```

`npm run typecheck` needs `npm install` first (typescript + @types/node
devDependencies only).

## Demo script (~90 seconds)

1. **(0:00) The break.** Show `main` red: failing test in the demo repo.
   "My build broke. Watch what my agent is *allowed* to do about it."
2. **(0:10) Wake + checkpoint.** Start Rewind in the Sprite; log line:
   checkpoint taken before touching anything. Show there is no GitHub
   token in the environment (`env | grep -i token` → nothing).
3. **(0:25) The fix + tests.** Fix applied, test suite runs green.
4. **(0:40) PR appears.** Refresh GitHub: `rewind/fix-…` branch + PR,
   opened via Git Data API through the connector. "It never pushed.
   It can't push. A human merges — me."
5. **(0:55) The proof shot.** Run `prove-allowlist`: allowed read 200;
   `GET /user`, `PATCH refs/heads/main`, `DELETE ref` all **403 from
   the gateway**; main's sha identical before/after. "Not 'the prompt
   told it not to'. The gateway won't let it."
6. **(1:15) The rollback.** Second run with a bad fix: tests fail,
   verdict checkpointed, restore — session dies on camera, environment
   restarts at the pre-fix checkpoint, `resume` prints the recovered
   verdict. "It tried, it failed, it rewound itself, and it can tell
   you why."
7. **(1:30) Close.** Tag @flydotio. Sprite + connector + checkpoint:
   all three, load-bearing.

## Live spike checklist (first Sprite session — blockers for live)

Nothing below is verified yet; each is a config change, not a rewrite,
if reality differs:

- [ ] Fly account + free-plan Sprite provisions; which Sprites
      generation (gateway URL differs: Sprites 1 vs 2).
- [ ] `sprite-env connectors find github` → real gateway base URL →
      `REWIND_GATEWAY_BASE_URL`. Confirm path shape (does the gateway
      URL already include a prefix the `/repos/...` paths append to?).
- [ ] GitHub connector OAuth scopes suffice for Git Data + PR creation
      on a throwaway test repo.
- [ ] Configure the connector allowlist via the Connectors API from
      `connectorAllowlistPayload()`; confirm exact API shape (dashboard
      can't edit it yet).
- [ ] `scripts/prove-allowlist.ts --confirm-live` → all PASS. If a
      forbidden probe returns 422/404 instead of 403, the allowlist is
      not enforcing — fix before building further.
- [ ] Exact `sprite-env` checkpoint create/restore syntax
      (`REWIND_CHECKPOINT_CREATE_CMD` / `_RESTORE_CMD`) and/or the
      management-socket URL for `POST /v1/checkpoint`
      (`REWIND_SPRITE_MANAGEMENT_URL`); restore endpoint shape in http
      mode is a guess and marked TODO in code.
- [ ] Checkpoint → break something → restore → service back from disk
      state; confirm state-file path inside the mounted checkpoint
      (`REWIND_STATE_REL_PATH`) and that a service definition restarts
      Rewind in `resume` mode after restore.
- [ ] Branch protection on the demo repo's `main`.
- [ ] Daily Hack-mas partner challenge (from 26 Dec): does any partner
      fit Rewind for a second prize shot?
- [ ] Wire the real fix source in `src/index.ts` `live()` (scripted
      patch or LLM call) — currently refuses to run live on purpose.

## Safety rules baked in

- No token parameter exists in the GitHub client. Adding an
  `Authorization` header anywhere breaks the story — don't.
- Live paths require explicit flags (`run --live`,
  `prove-allowlist --confirm-live`); defaults are dry/stub.
- The allowlist proof's forbidden probes are harmless even if the
  allowlist is broken (zero-sha PATCH, nonexistent-ref DELETE, read-only
  `/user`), and it asserts main's sha is unchanged.
- Restore requires `{ confirm: true }` at the call site; the
  orchestrator checkpoints its verdict before ever calling it.
