#!/usr/bin/env node
// Rewind fork race v2: stateful seeded DB, model-generated candidates.
// Prepare source Sprite (buggy app + seeded DB not in git) -> checkpoint ->
// fork per candidate (waves; trial cap 3 sprites) -> apply fix, run tests,
// corrupt fork DB copy -> destroy. Winner opens PR via connector gateway.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const SPRITE = process.env.SPRITE_BIN || `${process.env.HOME}/.local/bin/sprite`;
const ORG = "olabode-olabode", SRC = "rewind";
const HERE = new URL(".", import.meta.url).pathname;
const run = (args) => { try { return { ok: true, out: execFileSync(SPRITE, args, { encoding: "utf8", timeout: 180000 }) }; } catch (e) { return { ok: false, out: (e.stdout || "") + (e.stderr || ""), code: e.status }; } };
const execIn = (sprite, script) => run(["exec", "--no-stdin", "-o", ORG, "-s", sprite, "--", "sh", "-c", script]);
const log = []; const say = s => { console.log(s); log.push(s); };
const b64 = p => readFileSync(p).toString("base64");
const appFiles = ["src/ledger.mjs", "seed.mjs", "test/ledger.test.mjs", "package.json"];
const candidates = [1, 2, 3].map(i => ({ id: `model-${i}`, code: readFileSync(`${HERE}candidates/model-${i}.mjs`, "utf8") }));
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

// 1. Prepare source: buggy app + seeded DB (machine state, gitignored)
let prep = `rm -rf /home/sprite/app && mkdir -p /home/sprite/app/src /home/sprite/app/test\n`;
for (const f of appFiles) prep += `echo ${b64(HERE + "demo-app/" + f)} | base64 -d > /home/sprite/app/${f}\n`;
prep += `cd /home/sprite/app && node seed.mjs && sha256sum data/db.json && echo "token_env_count=$(env | grep -ci token || true)" && node --test test/ledger.test.mjs 2>&1 | grep -E "7700|fail [0-9]" ; echo PREP_DONE`;
let r = execIn(SRC, prep); say("prepare source:\n" + r.out.trim());
const srcHash = (r.out.match(/^([0-9a-f]{64})/m) || [])[1];

// fresh-setup timing baseline (seed+test in clean dir, no checkpoint)
const t0 = Date.now();
execIn(SRC, `rm -rf /tmp/fresh && cp -r /home/sprite/app /tmp/fresh && rm -rf /tmp/fresh/data && cd /tmp/fresh && node seed.mjs >/dev/null && node --test test/ledger.test.mjs >/dev/null 2>&1; echo done`);
const freshMs = Date.now() - t0; say(`fresh setup (copy+seed+test) ${freshMs}ms`);

// 2. Checkpoint prepared machine
r = run(["checkpoint", "create", "-o", ORG, "-s", SRC, "--comment", `fork-race-v2 ${stamp}`]);
say(r.out.trim()); if (!r.ok) process.exit(1);
const cp = (r.out.match(/\bv\d+\b/) || [])[0]; say(`checkpoint=${cp}`);

// 3. Fork per candidate
const results = [];
for (const c of candidates) {
  const ft0 = Date.now();
  r = run(["api", `/v1/sprites/${SRC}/fork`, "--", "-s", "-X", "POST", "-H", "Content-Type: application/json", "-H", "Sprites-Api-Version: 2026-12-01", "-d", JSON.stringify({ name: `rewind-${c.id}`, ...(cp ? { id: cp } : {}) })]);
  const fork = (r.out.match(/"sprite_name":"([^"]+)"/) || [])[1];
  const forkMs = Date.now() - ft0;
  say(`fork ${c.id} -> ${fork} from checkpoint ${cp} in ${forkMs}ms`);
  const script = `cd /home/sprite/app && sha256sum data/db.json && echo ${Buffer.from(c.code).toString("base64")} | base64 -d > src/ledger.mjs && node --test test/ledger.test.mjs 2>&1 | tail -8; echo EXIT:$?; echo CORRUPTED > data/db.json; echo "fork db corrupted after verdict"`;
  const e = execIn(fork, script);
  const pass = /EXIT:0/.test(e.out) && /pass 3/.test(e.out);
  const forkHash = (e.out.match(/^([0-9a-f]{64})/m) || [])[1];
  say(`${c.id}: ${pass ? "PASS" : "FAIL"} db_hash_match=${forkHash === srcHash}\n${e.out.trim().slice(-500)}`);
  const d = run(["destroy", "--force", "-o", ORG, "-s", fork]);
  const srcAfter = execIn(SRC, `sha256sum /home/sprite/app/data/db.json`);
  const srcHashAfter = (srcAfter.out.match(/^([0-9a-f]{64})/m) || [])[1];
  say(`destroy ${fork}: ${d.ok ? "ok" : d.out.slice(-200)} source_db_unchanged=${srcHashAfter === srcHash}`);
  results.push({ candidate: c.id, fork, checkpoint: cp, forkMs, pass, dbHashMatch: forkHash === srcHash, destroyed: d.ok, sourceUnchanged: srcHashAfter === srcHash, output: e.out.slice(-1200) });
}
const winner = results.find(x => x.pass);
say(`winner=${winner?.candidate} list=${run(["list", "-o", ORG]).out.trim()}`);

// 4. Winner PR from inside source Sprite via connector (no token), only src/ledger.mjs
const prScript = `
const GW="http://sprite.internal/v1/gateway/github/5l82J-ZR2DACtlkAEMvNiA", R="/repos/Rolexcode/rewind-demo";
const req=async(m,p,b)=>{const res=await fetch(GW+p,{method:m,headers:{accept:"application/vnd.github+json","content-type":"application/json"},body:b?JSON.stringify(b):undefined});const t=await res.text();let j;try{j=JSON.parse(t)}catch{j={raw:t.slice(0,300)}}return{status:res.status,json:j}};
const ref=await req("GET",R+"/git/ref/heads/main"); console.log("main ref",ref.status,ref.json.object.sha);
const base=ref.json.object.sha;
const commit=await req("GET",R+"/git/commits/"+base); const treeSha=commit.json.tree.sha;
const code=Buffer.from("${Buffer.from(candidates[results.indexOf(winner)].code).toString("base64")}","base64").toString();
const blob=await req("POST",R+"/git/blobs",{content:Buffer.from(code).toString("base64"),encoding:"base64"}); console.log("blob",blob.status);
const tree=await req("POST",R+"/git/trees",{base_tree:treeSha,tree:[{path:"src/ledger.mjs",mode:"100644",type:"blob",sha:blob.json.sha}]}); console.log("tree",tree.status);
const nc=await req("POST",R+"/git/commits",{message:"rewind: ${winner.candidate} fork fix double-counted migrated rows",tree:tree.json.sha,parents:[base]}); console.log("commit",nc.status,nc.json.sha);
const branch="rewind/fix-ledger-${stamp.slice(11,19).replace(/-/g, "")}";
const nr=await req("POST",R+"/git/refs",{ref:"refs/heads/"+branch,sha:nc.json.sha}); console.log("ref",branch,nr.status);
const pr=await req("POST",R+"/pulls",{title:"Rewind: fix double-counted migrated rows (${winner.candidate} fork)",body:"Main was red: seeded half-migrated DB totalled 7700, test expects 4200. Checkpoint ${cp} forked per model candidate; each fork inherited the seeded DB, applied its model-generated fix, ran tests. Winner: ${winner.candidate}. This PR changes only src/ledger.mjs. Opened from inside a Fly Sprite via GitHub connector gateway; no GitHub token in Sprite.",head:branch,base:"main"});
console.log("PR",pr.status,pr.json.html_url,"#"+pr.json.number);
const b1=await req("GET","/user"); console.log("BLOCKED GET /user ->",b1.status,JSON.stringify(b1.json).slice(0,200));
const b2=await req("DELETE",R); console.log("BLOCKED DELETE repo ->",b2.status,JSON.stringify(b2.json).slice(0,200));
const ref2=await req("GET",R+"/git/ref/heads/main"); console.log("main after",ref2.json.object.sha,"unchanged="+(ref2.json.object.sha===base));
`;
const prRun = execIn(SRC, `cat > /tmp/pr.mjs <<'PR_EOF'\n${prScript}\nPR_EOF\nnode /tmp/pr.mjs`);
say("PR phase:\n" + prRun.out.trim());
const prUrl = (prRun.out.match(/https:\/\/github\.com\/\S+\/pull\/\d+/) || [])[0];

writeFileSync(HERE + "results-v2.json", JSON.stringify({ stamp, checkpoint: cp, srcHash, freshMs, results, winner: winner?.candidate, prUrl, prLog: prRun.out, log }, null, 2));
say(`wrote results-v2.json pr=${prUrl}`);
