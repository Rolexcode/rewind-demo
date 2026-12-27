# Rewind run record v3 — 2026-12-27T22:11:05.492Z
- Failure captured 2026-12-27T22:11:16.923Z: 120k-row half-migrated DB actual 960211502 vs expected 600291771; checkpoint v5; source db sha256 e1f8b90f4942a5279263486646892de4a7fa0da613e361f3048d1a481d36c9f2; index sha256 2e8d3eb5c90ec672f6e6ae24aadb9b288408859494c92f134ddcee0528469488; token_env_count=0
- Model candidates generated live AFTER failure (Muse subagents, assigned hypotheses A prefer-new / B trust-flag / C normalize-promote / D naive-strip; no preset files, no spend): model-a@2026-12-27T22:11:28.086Z, model-b@2026-12-27T22:11:36.287Z, model-c@2026-12-27T22:11:36.289Z, model-d@2026-12-27T22:11:44.531Z
- Rebuild fresh seed+test=3910ms (seed 3866ms) vs fork model-a=1679ms, model-b=1611ms, model-c=1868ms, model-d=1777ms
- Wave1 parallel wall=7314ms overlap=true; wave2 wall=6594ms overlap=true (trial cap 3 Sprites: source+2)
- Results: model-a PASS hashMatch=true dbDamaged=false destroyed=true; model-b PASS hashMatch=true dbDamaged=false destroyed=true; model-c PASS hashMatch=true dbDamaged=true destroyed=true; model-d FAIL hashMatch=true dbDamaged=true destroyed=true
- Source unchanged=true (e1f8b90f4942a5279263486646892de4a7fa0da613e361f3048d1a481d36c9f2); winner=model-a
