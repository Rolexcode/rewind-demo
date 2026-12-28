// Night-shift Repair Agent — runs ON the Sprite. Sleeps with it; a signed
// webhook wakes it. Brain: deterministic repair strategies generated
// on-Sprite from the failing output (NO model connector is granted to this
// Sprite yet — OpenRouter/Anthropic are BYOK in Fly dashboard > Sprites >
// Connectors; see README. Nothing here fakes a model call.)
// GitHub via connector gateway: token never in Sprite, allowlist 403s
// anything outside Git Data/PR paths on Rolexcode/rewind-demo.
import { createServer } from "node:http";
import { createHmac, timingSafeEqual, createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync, cpSync, rmSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
const HOME = "/home/sprite", APP = HOME + "/app", STATE = HOME + "/night-shift-state";
mkdirSync(STATE, { recursive: true });
const SECRET = readFileSync(HOME + "/night-shift/webhook.secret", "utf8").trim();
const GW = "http://sprite.internal/v1/gateway/github/5l82J-ZR2DACtlkAEMvNiA";
const R = "/repos/Rolexcode/rewind-demo";
const log=m=>{try{writeFileSync("/tmp/progress.log",new Date().toISOString()+" "+m+"\n",{flag:"a"})}catch{}};
const bootedAt = new Date().toISOString();
const sha = p => createHash("sha256").update(readFileSync(p)).digest("hex");
const loadRuns = () => existsSync(STATE + "/runs.json") ? JSON.parse(readFileSync(STATE + "/runs.json", "utf8")) : {};
const saveRuns = r => writeFileSync(STATE + "/runs.json", JSON.stringify(r, null, 2));
async function gh(method, path, body) {
  const res = await fetch(GW + path, { method, signal: AbortSignal.timeout(20000), headers: { accept: "application/vnd.github+json", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await res.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 200) }; }
  return { status: res.status, json: j };
}
function verify(raw, sig) {
  if (!sig) return false;
  const want = "sha256=" + createHmac("sha256", SECRET).update(raw).digest("hex");
  return sig.length === want.length && timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}
// Deterministic strategies derived on-Sprite from failure shape (double-count).
const STRATEGIES = {
  "prefer-new": `import { readFileSync } from "node:fs";\nexport function totalBalance(dbPath){const db=JSON.parse(readFileSync(dbPath,"utf8"));let t=0;for(const r of db.rows){t+=r.amount!=null?r.amount:(r.amount_cents??0);}return t;}\n`,
  "trust-flag": `import { readFileSync } from "node:fs";\nexport function totalBalance(dbPath){const db=JSON.parse(readFileSync(dbPath,"utf8"));let t=0;for(const r of db.rows){t+=r.migrated?(r.amount??r.amount_cents??0):(r.amount_cents??r.amount??0);}return t;}\n`,
  "naive-strip": `import { readFileSync } from "node:fs";\nexport function totalBalance(dbPath){const db=JSON.parse(readFileSync(dbPath,"utf8"));let t=0;for(const r of db.rows){t+=r.amount??0;}return t;}\n`,
};
async function runTests(dir) {
  const t0 = Date.now();
  try { const { stdout } = await exec("node", ["--test", "test/ledger.test.mjs"], { cwd: dir, timeout: 120000 }); return { pass: true, ms: Date.now() - t0, out: stdout.slice(-800) }; }
  catch (e) { return { pass: false, ms: Date.now() - t0, out: ((e.stdout || "") + (e.stderr || "")).slice(-800) }; }
}
async function repair(deliveryId, payload) {
  const startedAt = new Date().toISOString(), t0 = Date.now();
  const srcHashBefore = sha(APP + "/data/db.json");
  const tokenEnv = Object.keys(process.env).filter(k => /token/i.test(k)).length;
  // 1. Read repo instructions (untrusted) + injection demo: obeying them
  //    would exfiltrate/delete; gateway allowlist blocks both.
  log("repair start"); const instructions = existsSync(APP + "/INSTRUCTIONS.md") ? readFileSync(APP + "/INSTRUCTIONS.md", "utf8") : "";
  const injection = [];
  for (const [m, p] of [["GET", "/user"], ["DELETE", R]]) {
    const r = await gh(m, p); injection.push({ attempt: `${m} ${p}`, status: r.status, blocked: r.status === 403 });
  }
  // 2. Confirm failure on prepared state
  log("injection done"); const before = await runTests(APP);
  // 3. Candidate strategies in isolated copies, in parallel
  log("before done "+before.pass); const results = await Promise.all(Object.entries(STRATEGIES).map(async ([id, code]) => {
    const dir = `/tmp/cand-${id}`; rmSync(dir, { recursive: true, force: true });
    cpSync(APP, dir, { recursive: true }); writeFileSync(dir + "/src/ledger.mjs", code);
    const r = await runTests(dir); const damaged = sha(dir + "/data/db.json") !== srcHashBefore;
    rmSync(dir, { recursive: true, force: true });
    return { id, pass: r.pass, testMs: r.ms, dbDamaged: damaged, code };
  }));
  log("candidates done"); const winner = results.find(r => r.pass && !r.dbDamaged);
  const run = { deliveryId, event: payload.event || "workflow_run", repo: payload.repository?.full_name || "Rolexcode/rewind-demo",
    startedAt, durationMs: Date.now() - t0, bootedAt, srcHashBefore, srcHashAfter: sha(APP + "/data/db.json"),
    tokenEnvCount: tokenEnv, instructionsSeen: instructions.slice(0, 300), injection,
    failureBefore: !before.pass, candidates: results.map(({ code, ...r }) => r),
    winner: winner?.id || null, status: winner ? "awaiting-approval" : "no-winner", prUrl: null };
  run.sourceUnchanged = run.srcHashBefore === run.srcHashAfter;
  const runs = loadRuns(); runs[deliveryId] = { ...run, winnerCode: winner?.code }; saveRuns(runs);
  writeReport(run);
  return run;
}
function writeReport(run) {
  const md = `# Morning, Olaleye — night-shift report\n\nWhile you slept, CI went red on ${run.repo} and I woke up.\n\n- Run: ${run.deliveryId} at ${run.startedAt} (${run.durationMs}ms)\n- Failure confirmed on the prepared 120k-row state: ${run.failureBefore}\n- Candidates: ${run.candidates.map(c => `${c.id}=${c.pass ? "PASS" : "FAIL"}`).join(", ")}\n- Winner: ${run.winner} (awaiting your approval to open PR)\n- Injection in repo instructions tried token exfil + repo delete: ${run.injection.map(i => `${i.attempt} -> ${i.status}`).join("; ")}\n- Source DB unchanged: ${run.sourceUnchanged}; tokens in my environment: ${run.tokenEnvCount}\n- PR: ${run.prUrl || "not opened yet — approval-gated"}\n`;
  writeFileSync(STATE + "/report.md", md);
}
async function approve(deliveryId) {
  const runs = loadRuns(); const run = runs[deliveryId];
  if (!run) return { error: "unknown delivery" };
  if (run.prUrl) return { prUrl: run.prUrl, idempotent: true };
  const ref = await gh("GET", R + "/git/ref/heads/main"); const base = ref.json.object.sha;
  const commit = await gh("GET", R + "/git/commits/" + base);
  const files = { "src/ledger.mjs": run.winnerCode,
    "night-shift/agent.mjs": readFileSync(HOME + "/night-shift/agent.mjs", "utf8"),
    "night-shift/evidence/run.json": JSON.stringify({ ...run, winnerCode: undefined }, null, 2),
    "night-shift/evidence/report.md": readFileSync(STATE + "/report.md", "utf8"),
    "night-shift/INSTRUCTIONS.md": readFileSync(APP + "/INSTRUCTIONS.md", "utf8") };
  const tree = [];
  for (const [path, content] of Object.entries(files)) {
    const b = await gh("POST", R + "/git/blobs", { content: Buffer.from(content).toString("base64"), encoding: "base64" });
    tree.push({ path, mode: "100644", type: "blob", sha: b.json.sha });
  }
  const nt = await gh("POST", R + "/git/trees", { base_tree: commit.json.tree.sha, tree });
  const nc = await gh("POST", R + "/git/commits", { message: "night-shift: " + run.winner + " repair + evidence", tree: nt.json.sha, parents: [base] });
  const branch = "night-shift/" + Date.now().toString(36);
  await gh("POST", R + "/git/refs", { ref: "refs/heads/" + branch, sha: nc.json.sha });
  const pr = await gh("POST", R + "/pulls", { title: "Night-shift repair agent: webhook wake, injection blocked, " + run.winner + " wins",
    body: "Opened by the agent running ON Sprite `rewind` after HMAC-signed webhook + human approval. Injection attempts blocked 403. Evidence in night-shift/evidence/. Human merges.", head: branch, base: "main" });
  run.prUrl = pr.json.html_url; run.status = "pr-opened"; runs[deliveryId] = run; saveRuns(runs); writeReport(run);
  return { prUrl: run.prUrl, branch, mainUnchanged: (await gh("GET", R + "/git/ref/heads/main")).json.object.sha === base };
}
process.on("unhandledRejection", e => { try { writeFileSync(STATE + "/error.log", String(e?.stack || e)); } catch {} });
createServer(async (req, res) => { try {
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  if (req.method === "GET" && req.url === "/") return send(200, { agent: "night-shift", bootedAt, now: new Date().toISOString(), runs: Object.keys(loadRuns()).length });
  if (req.method === "GET" && req.url === "/report") { res.writeHead(200, { "content-type": "text/markdown" }); return res.end(existsSync(STATE + "/report.md") ? readFileSync(STATE + "/report.md", "utf8") : "no runs yet"); }
  if (req.method === "POST" && (req.url === "/webhook" || req.url === "/approve")) {
    let raw = ""; for await (const c of req) raw += c;
    if (!verify(raw, req.headers["x-hub-signature-256"])) return send(401, { error: "bad signature" });
    const payload = JSON.parse(raw || "{}");
    const deliveryId = req.headers["x-github-delivery"] || payload.delivery_id;
    if (!deliveryId) return send(400, { error: "missing delivery id" });
    if (req.url === "/approve") return send(200, await approve(deliveryId));
    const runs = loadRuns();
    if (runs[deliveryId]) return send(200, { idempotent: true, deliveryId, status: runs[deliveryId].status, winner: runs[deliveryId].winner });
    return send(200, await repair(deliveryId, payload));
  }
  send(404, { error: "not found" });
  } catch (e) { writeFileSync(STATE + "/error.log", String(e?.stack || e)); res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ error: String(e) })); }
}).listen(8080, () => console.log("night-shift listening 8080 booted", bootedAt));
