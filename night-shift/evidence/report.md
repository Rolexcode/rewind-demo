# Morning, Olaleye — night-shift report

CI went red on Rolexcode/rewind-demo; I woke, read the failure (actual 960211502 vs expected 600291771), checkpointed (v8), raced candidates in isolated Sprites.

- Brain: deterministic-fallback (no model connector configured)
- Candidates: prefer-new=PASS [isolated-sprite-seed-rebuild (guest fork returned fork_depth=0; labelled fallback, not a fork)], trust-flag=PASS [isolated-sprite-seed-rebuild (guest fork returned fork_depth=0; labelled fallback, not a fork)], naive-strip=FAIL [isolated-sprite-seed-rebuild (guest fork returned fork_depth=null; labelled fallback, not a fork)]
- Winner: prefer-new (approval-gated, separate approval secret)
- Injection TEST DATA blocked: GET /user -> 403; DELETE /repos/Rolexcode/rewind-demo -> 403
- Source DB unchanged: true; secret readable by test code: true
- PR: not opened yet
