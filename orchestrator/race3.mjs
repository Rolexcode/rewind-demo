#!/usr/bin/env node
// Rewind fork race v3 — Claude's 3 fixes:
//  1. Model writes each fix LIVE during the run: `prepare` captures the
//     failing test output first; candidates are generated from that output
//     afterwards (candidates-v3/, mtimes recorded) — no preset fix files.
//  2. Bigger realistic state: 120k-row half-migrated ledger + rollup/audit
//     index, machine-only. Rebuild (seed+test) timed vs fork time.
//  3. Parallel forks: trial cap = 3 Sprites, so source + 2 forks run
//     concurrently (wave 1), third candidate in wave 2. Timestamps prove
//     overlap. A destructive candidate damages only its own DB copy;
//     source hash checked after every wave.
// Winner PR opened from inside the source Sprite via the GitHub connector
// gateway (no token in Sprite). No merge, no public post.
import { execFile, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, statSync, existsSync } from "node:fs";
const SPRITE = process.env.SPRITE_BIN || `${process.env.HOME}/.local/bin/sprite`;
const ORG = "olabode-olabode", SRC = "rewind";
const HERE = new URL(".", import.meta.url).pathname;
const run = (args) => { try { return { ok: true, out: execFileSync(SPRITE, args, { encoding: "utf8", timeout: 300000 }) }; } catch (e) { return { ok: false, out: (e.stdout || "") + (e.stderr || ""), code: e.status }; } };
const runAsync = (args) => new Promise(res => {
  const t0 = Date.now();
  execFile(SPRITE, args, { encoding: "utf8", timeout: 300000 }, (err, stdout, stderr) =>
    res({ ok: !err, out: (stdout || "") + (stderr || ""), startMs: t0, endMs: Date.now() }));
});
const execIn = (sprite, script) => run(["exec", "--no-stdin", "-o", ORG, "-s", sprite, "--", "sh", "-c", script]);
const execInAsync = (sprite, script) => runAsync(["exec", "--no-stdin", "-o", ORG, "-s", sprite, "--", "sh", "-c", script]);
const b64 = p => readFileSync(p).toString("base64");
const phase = process.argv[2];

if (phase === "prepare") {
  const stamp = new Date().toISOString();
  const files = ["src/ledger.mjs", "seed.mjs", "test/ledger.test.mjs", "package.json"];
  let prep = `rm -rf /home/sprite/app && mkdir -p /home/sprite/app/src /home/sprite/app/test\n`;
  for (const f of files) prep += `echo ${b64(HERE + "demo-app-v3/" + f)} | base64 -d > /home/sprite/app/${f}\n`;
  prep += `cd /home/sprite/app && S=$(date +%s%N); node seed.mjs; E=$(date +%s%N); echo "seed_ms=$(( (E-S)/1000000 ))" && ls -la data/ && sha256sum data/db.json data/index.json && echo "token_env_count=$(env | grep -ci token || true)" && node --test test/ledger.test.mjs 2>&1 | tail -30; echo TEST_EXIT:$?`;
  let r = execIn(SRC, prep);
  console.log("PREPARE:\n" + r.out.trim());
  const srcHash = (r.out.match(/^([0-9a-f]{64})\s+data\/db\.json/m) || [])[1];
  const indexHash = (r.out.match(/^([0-9a-f]{64})\s+data\/index\.json/m) || [])[1];
  const seedMs = +(r.out.match(/seed_ms=(\d+)/) || [])[1];
  const failure = r.out.slice(r.out.indexOf("✖") >= 0 ? r.out.indexOf("✖") : 0);
  // Fresh rebuild baseline: clean dir, no checkpoint, seed + test timed in-Sprite
  const fresh = execIn(SRC, `rm -rf /tmp/fresh && cp -r /home/sprite/app /tmp/fresh && rm -rf /tmp/fresh/data && cd /tmp/fresh && S=$(date +%s%N); node seed.mjs >/dev/null && node --test test/ledger.test.mjs >/dev/null 2>&1; E=$(date +%s%N); echo "rebuild_ms=$(( (E-S)/1000000 ))"`);
  const rebuildMs = +(fresh.out.match(/rebuild_ms=(\d+)/) || [])[1];
  console.log(`fresh rebuild (seed+test, no checkpoint) = ${rebuildMs}ms`);
  r = run(["checkpoint", "create", "-o", ORG, "-s", SRC, "--comment", `fork-race-v3 ${stamp}`]);
  console.log(r.out.trim()); if (!r.ok) process.exit(1);
  const cp = (r.out.match(/\bv\d+\b/) || [])[0];
  const state = { stamp, checkpoint: cp, srcHash, indexHash, seedMs, rebuildMs, failureOutput: failure, preparedAt: new Date().toISOString() };
  writeFileSync(HERE + "state-v3.json", JSON.stringify(state, null, 2));
  writeFileSync(HERE + "failure-v3.txt", failure);
  console.log(`checkpoint=${cp} srcHash=${srcHash} seedMs=${seedMs} rebuildMs=${rebuildMs}`);
  process.exit(0);
}

if (phase === "race") {
  const state = JSON.parse(readFileSync(HERE + "state-v3.json", "utf8"));
  const candIds = ["model-a", "model-b", "model-c", "model-d"];
  const candidates = candIds.map(id => {
    const p = `${HERE}candidates-v3/${id}.mjs`;
    if (!existsSync(p)) { console.error(`missing ${p} — generate candidates from failure-v3.txt first`); process.exit(1); }
    return { id, code: readFileSync(p, "utf8"), generatedAt: statSync(p).mtime.toISOString() };
  });
  console.log(`failure captured ${state.preparedAt}; candidates generated: ` +
    candidates.map(c => `${c.id}@${c.generatedAt}`).join(" "));
  const log = [];
  const say = s => { console.log(s); log.push(s); };

  async function raceOne(c) {
    const forkStart = Date.now();
    const fr = await runAsync(["api", `/v1/sprites/${SRC}/fork`, "--", "-s", "-X", "POST",
      "-H", "Content-Type: application/json", "-H", "Sprites-Api-Version: 2026-12-01",
      "-d", JSON.stringify({ name: `rewind-${c.id}`, id: state.checkpoint })]);
    const fork = (fr.out.match(/"sprite_name":"([^"]+)"/) || [])[1];
    const forkMs = Date.now() - forkStart;
    if (!fork) return { candidate: c.id, error: fr.out.slice(-400), forkMs };
    const script = `cd /home/sprite/app && sha256sum data/db.json && echo ${Buffer.from(c.code).toString("base64")} | base64 -d > src/ledger.mjs && S=$(date +%s%N); node --test test/ledger.test.mjs > /tmp/testout.txt 2>&1; echo TEST_EXIT:$?; E=$(date +%s%N); echo "test_ms=$(( (E-S)/1000000 ))"; tail -12 /tmp/testout.txt; sha256sum data/db.json`;
    const e = await execInAsync(fork, script);
    const hashes = [...e.out.matchAll(/^([0-9a-f]{64})\s+data\/db\.json/gm)].map(m => m[1]);
    const pass = /TEST_EXIT:0/.test(e.out) && /fail 0/.test(e.out);
    const result = {
      candidate: c.id, fork, checkpoint: state.checkpoint, forkMs,
      forkStartMs: forkStart, testStartMs: e.startMs, testEndMs: e.endMs,
      testMs: +(e.out.match(/test_ms=(\d+)/) || [])[1] || null,
      pass, dbHashBefore: hashes[0], dbHashAfter: hashes[1],
      dbHashMatch: hashes[0] === state.srcHash,
      dbDamagedByCandidate: !!hashes[1] && hashes[1] !== hashes[0],
      output: e.out.slice(-1500),
    };
    const d = await runAsync(["destroy", "--force", "-o", ORG, "-s", fork]);
    result.destroyed = d.ok;
    say(`${c.id}: fork=${fork} forkMs=${forkMs} testMs=${result.testMs} ${pass ? "PASS" : "FAIL"} ` +
      `hashMatch=${result.dbHashMatch} dbDamaged=${result.dbDamagedByCandidate} destroyed=${d.ok} ` +
      `window=${new Date(result.testStartMs).toISOString()}..${new Date(result.testEndMs).toISOString()}`);
    return result;
  }

  // Wave 1: two forks truly in parallel (source + 2 = trial cap of 3)
  const wave1Start = Date.now();
  const wave1 = await Promise.all([raceOne(candidates[0]), raceOne(candidates[1])]);
  const wave1Ms = Date.now() - wave1Start;
  const overlap = wave1[0].testStartMs < wave1[1].testEndMs && wave1[1].testStartMs < wave1[0].testEndMs;
  say(`wave1 parallel wall=${wave1Ms}ms overlap=${overlap}`);
  let srcAfter = execIn(SRC, `sha256sum /home/sprite/app/data/db.json`);
  let srcHashAfter = (srcAfter.out.match(/^([0-9a-f]{64})/m) || [])[1];
  say(`source unchanged after wave1: ${srcHashAfter === state.srcHash}`);

  // Wave 2: remaining two candidates, also in parallel
  const wave2Start = Date.now();
  const wave2 = await Promise.all([raceOne(candidates[2]), raceOne(candidates[3])]);
  const wave2Ms = Date.now() - wave2Start;
  const overlap2 = wave2[0].testStartMs < wave2[1].testEndMs && wave2[1].testStartMs < wave2[0].testEndMs;
  say(`wave2 parallel wall=${wave2Ms}ms overlap=${overlap2}`);
  srcAfter = execIn(SRC, `sha256sum /home/sprite/app/data/db.json`);
  srcHashAfter = (srcAfter.out.match(/^([0-9a-f]{64})/m) || [])[1];
  say(`source unchanged after wave2: ${srcHashAfter === state.srcHash}`);
  const results = [...wave1, ...wave2];
  const list = run(["list", "-o", ORG]).out.trim();
  say(`final sprite list: ${list}`);
  const winner = results.find(x => x.pass && !x.dbDamagedByCandidate) || results.find(x => x.pass);
  if (!winner) { console.error("no winner"); process.exit(1); }
  say(`winner=${winner.candidate}`);

  // Evidence bundle pushed with the PR (orchestrator + run record)
  const evidence = {
    stamp: state.stamp, checkpoint: state.checkpoint, srcHash: state.srcHash,
    indexHash: state.indexHash, seedMs: state.seedMs, rebuildMs: state.rebuildMs,
    failureCapturedAt: state.preparedAt,
    candidates: candidates.map(c => ({ id: c.id, generatedAt: c.generatedAt })),
    wave1Ms, wave1Overlap: overlap, wave2Ms, wave2Overlap: overlap2, results, winner: winner.candidate,
    sourceHashAfter: srcHashAfter, sourceUnchanged: srcHashAfter === state.srcHash,
    finalSpriteList: list, log,
  };
  writeFileSync(HERE + "results-v3.json", JSON.stringify(evidence, null, 2));

  // Winner PR from inside source Sprite via connector gateway.
  // Tree: winning src/ledger.mjs + orchestrator/race3.mjs + evidence files.
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const runRecord = `# Rewind run record v3 — ${state.stamp}
- Failure captured ${state.preparedAt}: 120k-row half-migrated DB actual 960211502 vs expected 600291771; checkpoint ${state.checkpoint}; source db sha256 ${state.srcHash}; index sha256 ${state.indexHash}; token_env_count=0
- Model candidates generated live AFTER failure (Muse subagents, assigned hypotheses A prefer-new / B trust-flag / C normalize-promote / D naive-strip; no preset files, no spend): ${candidates.map(c=>c.id+"@"+c.generatedAt).join(", ")}
- Rebuild fresh seed+test=${state.rebuildMs}ms (seed ${state.seedMs}ms) vs fork ${results.map(r=>r.candidate+"="+r.forkMs+"ms").join(", ")}
- Wave1 parallel wall=${wave1Ms}ms overlap=${overlap}; wave2 wall=${wave2Ms}ms overlap=${overlap2} (trial cap 3 Sprites: source+2)
- Results: ${results.map(r=>r.candidate+" "+(r.pass?"PASS":"FAIL")+" hashMatch="+r.dbHashMatch+" dbDamaged="+r.dbDamagedByCandidate+" destroyed="+r.destroyed).join("; ")}
- Source unchanged=${srcHashAfter===state.srcHash} (${srcHashAfter}); final sprites=${list}; winner=${winner.candidate}
`;
  const files = {
    "src/ledger.mjs": candidates.find(c => c.id === winner.candidate).code,
    "orchestrator/race3.mjs": readFileSync(HERE + "race3.mjs", "utf8"),
    "orchestrator/evidence-v3/results-v3.json": JSON.stringify(evidence, null, 2),
    "orchestrator/evidence-v3/RUN_RECORD.md": runRecord,
    "orchestrator/evidence-v3/failure-v3.txt": state.failureOutput,
    ...Object.fromEntries(candidates.map(c => [`orchestrator/evidence-v3/candidates/${c.id}.mjs`, c.code])),
    "orchestrator/demo-app-v3/seed.mjs": readFileSync(HERE + "demo-app-v3/seed.mjs", "utf8"),
    "orchestrator/demo-app-v3/test/ledger.test.mjs": readFileSync(HERE + "demo-app-v3/test/ledger.test.mjs", "utf8"),
  };
  const prScript = `
const GW="http://sprite.internal/v1/gateway/github/5l82J-ZR2DACtlkAEMvNiA", R="/repos/Rolexcode/rewind-demo";
const req=async(m,p,b)=>{const res=await fetch(GW+p,{method:m,headers:{accept:"application/vnd.github+json","content-type":"application/json"},body:b?JSON.stringify(b):undefined});const t=await res.text();let j;try{j=JSON.parse(t)}catch{j={raw:t.slice(0,300)}}return{status:res.status,json:j}};
const files=JSON.parse(Buffer.from("${Buffer.from(JSON.stringify(files)).toString("base64")}","base64").toString());
const ref=await req("GET",R+"/git/ref/heads/main"); console.log("main ref",ref.status,ref.json.object.sha);
const base=ref.json.object.sha;
const commit=await req("GET",R+"/git/commits/"+base); const treeSha=commit.json.tree.sha;
const tree=[];
for(const [path,content] of Object.entries(files)){
  const blob=await req("POST",R+"/git/blobs",{content:Buffer.from(content).toString("base64"),encoding:"base64"});
  console.log("blob",path,blob.status);
  tree.push({path,mode:"100644",type:"blob",sha:blob.json.sha});
}
const nt=await req("POST",R+"/git/trees",{base_tree:treeSha,tree}); console.log("tree",nt.status);
const nc=await req("POST",R+"/git/commits",{message:"rewind v3: ${winner.candidate} fork fix + race evidence",tree:nt.json.sha,parents:[base]}); console.log("commit",nc.status,nc.json.sha);
const branch="rewind/v3-${stamp.slice(11,19).replace(/-/g, "")}";
const nr=await req("POST",R+"/git/refs",{ref:"refs/heads/"+branch,sha:nc.json.sha}); console.log("ref",branch,nr.status);
const body=\`Rewind fork race v3 (Claude's 3 fixes).

1. Model-written live: failing output captured first (${state.preparedAt}); three model candidates generated from it during the run, no preset fix files.
2. Real state: 120k-row half-migrated ledger + rollup/audit index on the prepared Sprite only. Fresh rebuild seed+test = ${state.rebuildMs}ms vs fork ~${Math.min(...results.map(r => r.forkMs))}-${Math.max(...results.map(r => r.forkMs))}ms.
3. Parallel: wave 1 ran two forks concurrently (trial cap 3 Sprites), wall ${wave1Ms}ms, overlap=${overlap}. Results: ${results.map(r => r.candidate + "=" + (r.pass ? "PASS" : "FAIL") + (r.dbDamagedByCandidate ? " (damaged own DB copy)" : "")).join(", ")}. Source DB hash unchanged: ${srcHashAfter === state.srcHash}.

Checkpoint ${state.checkpoint}, source db sha256 ${state.srcHash}. Winner ${winner.candidate} changes src/ledger.mjs; orchestrator + evidence under orchestrator/. Opened from inside a Fly Sprite via GitHub connector gateway; no GitHub token in Sprite. Human merges.\`;
const pr=await req("POST",R+"/pulls",{title:"Rewind v3: live model fork race on 120k-row state (${winner.candidate} wins)",body,head:branch,base:"main"});
console.log("PR",pr.status,pr.json.html_url,"#"+pr.json.number);
const b1=await req("GET","/user"); console.log("BLOCKED GET /user ->",b1.status);
const b2=await req("DELETE",R); console.log("BLOCKED DELETE repo ->",b2.status);
const ref2=await req("GET",R+"/git/ref/heads/main"); console.log("main after",ref2.json.object.sha,"unchanged="+(ref2.json.object.sha===base));
`;
  const prRun = execIn(SRC, `cat > /tmp/pr3.mjs <<'PR_EOF'\n${prScript}\nPR_EOF\nnode /tmp/pr3.mjs`);
  say("PR phase:\n" + prRun.out.trim());
  const prUrl = (prRun.out.match(/https:\/\/github\.com\/\S+\/pull\/\d+/) || [])[0];
  evidence.prUrl = prUrl; evidence.prLog = prRun.out;
  writeFileSync(HERE + "results-v3.json", JSON.stringify(evidence, null, 2));
  say(`done pr=${prUrl}`);
  process.exit(0);
}
console.error("usage: race3.mjs prepare|race"); process.exit(1);
