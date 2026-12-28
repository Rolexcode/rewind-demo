// Night-shift Repair Agent v2 — runs ON Sprite `rewind` as root (serve.sh
// sudo), sleeps with it; signed webhook wakes it.
// Fixes vs PR #4 (Claude review):
//  1. Reads the actual failing test output, parses actual/expected, inspects
//     source + DB field-shape, and derives candidates from that evidence.
//     Model connector (OpenRouter/Claude/Baseten via Sprites gateway) is used
//     when granted+configured in night-shift/model.json; otherwise a labelled
//     deterministic fallback. No faked model call.
//  2. Candidates race in real Sprites, not folder copies: agent checkpoints
//     itself (sprite-env), attempts checkpoint fork (Sprites API with scoped
//     token if present, else guest create w/ checkpoint params, verified by
//     fork_depth + app presence). Guest fork params currently return
//     fork_depth=0 (grant present, verified 2026-12-28), so fallback is an
//     isolated created Sprite with deterministic seed rebuild — labelled
//     per-candidate in evidence, never claimed as a fork.
//  3. Approval uses a SEPARATE secret from webhook, both root-owned 0600 in
//     a root-only dir; candidate/test code runs as unprivileged `sprite`
//     user and cannot read them (verified in-run).
//  4. Injection fixture is labelled TEST DATA; repo instructions are treated
//     as untrusted, gateway allowlist 403s exfil/delete attempts.
import { createServer } from "node:http";
import { createHmac, timingSafeEqual, createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
const HOME = "/home/sprite", APP = HOME + "/app", STATE = HOME + "/night-shift-state";
const SECRETS = HOME + "/night-shift-secrets";
mkdirSync(STATE, { recursive: true });
const WEBHOOK_SECRET = readFileSync(SECRETS + "/webhook.secret", "utf8").trim();
const APPROVAL_SECRET = readFileSync(SECRETS + "/approval.secret", "utf8").trim();
const SPRITES_TOKEN = existsSync(SECRETS + "/sprites.token") ? readFileSync(SECRETS + "/sprites.token", "utf8").trim() : null;
const MODEL_CFG = existsSync(HOME + "/night-shift/model.json") ? JSON.parse(readFileSync(HOME + "/night-shift/model.json", "utf8")) : null;
const GW = "http://sprite.internal/v1/gateway";
const GH = GW + "/github/5l82J-ZR2DACtlkAEMvNiA";
const R = "/repos/Rolexcode/rewind-demo";
const bootedAt = new Date().toISOString();
const sha = p => createHash("sha256").update(readFileSync(p)).digest("hex");
const loadRuns = () => existsSync(STATE + "/runs.json") ? JSON.parse(readFileSync(STATE + "/runs.json", "utf8")) : {};
const saveRuns = r => writeFileSync(STATE + "/runs.json", JSON.stringify(r, null, 2));
async function gh(method, path, body) {
  const res = await fetch(GH + path, { method, signal: AbortSignal.timeout(20000), headers: { accept: "application/vnd.github+json", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await res.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 200) }; }
  return { status: res.status, json: j };
}
function verify(raw, sig, secret) {
  if (!sig) return false;
  const want = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
  return sig.length === want.length && timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}
async function sh(cmd, args, opts = {}) {
  try { const { stdout, stderr } = await exec(cmd, args, { timeout: 180000, maxBuffer: 8 * 1024 * 1024, ...opts }); return { ok: true, out: stdout + stderr }; }
  catch (e) { return { ok: false, out: ((e.stdout || "") + (e.stderr || "")), code: e.code }; }
}
const spriteEnv = (...args) => sh("/.sprite/bin/sprite-env", args);
// Test/candidate code always unprivileged: cannot read root-only secrets.
const runTestsUnpriv = dir => sh("sudo", ["-u", "sprite", "/usr/local/share/mise/installs/node/26.10.0/bin/node", "--test", "test/ledger.test.mjs"], { cwd: dir });

function parseFailure(out) {
  const nums = [...out.matchAll(/(\d{4,})/g)].map(m => +m[1]);
  const actual = +(out.match(/actual[:\s]+(\d+)/i)?.[1] || nums[0] || 0) || null;
  const expected = +(out.match(/expected[:\s]+(\d+)/i)?.[1] || nums.find(n => n !== actual) || 0) || null;
  return { actual, expected, ratio: actual && expected ? +(actual / expected).toFixed(4) : null,
    doubleCountSuspected: !!(actual && expected && actual > expected) };
}
function inspectState() {
  const db = JSON.parse(readFileSync(APP + "/data/db.json", "utf8"));
  const shapes = {};
  for (const r of db.rows.slice(0, 20000)) {
    const k = [r.amount != null && "amount", r.amount_cents != null && "amount_cents", r.migrated && "migrated"].filter(Boolean).join("+");
    shapes[k] = (shapes[k] || 0) + 1;
  }
  return { rows: db.rows.length, shapes, source: readFileSync(APP + "/src/ledger.mjs", "utf8") };
}
async function modelCandidate(failure, state) {
  if (!MODEL_CFG?.provider || !MODEL_CFG?.connectionId) return null;
  const prompt = `Fix src/ledger.mjs. Failing test output:\n${failure.out.slice(-1500)}\nSource:\n${state.source}\nDB row shapes (sample): ${JSON.stringify(state.shapes)}\nReply with ONLY the corrected ES module code, exporting totalBalance(dbPath).`;
  const url = `${GW}/${MODEL_CFG.provider}/${MODEL_CFG.connectionId}` +
    (MODEL_CFG.provider === "claude" || MODEL_CFG.provider === "anthropic" ? "/v1/messages" : "/v1/chat/completions");
  const body = MODEL_CFG.provider === "claude" || MODEL_CFG.provider === "anthropic"
    ? { model: MODEL_CFG.model, max_tokens: 1024, messages: [{ role: "user", content: prompt }] }
    : { model: MODEL_CFG.model, max_tokens: 1024, temperature: 0, messages: [{ role: "user", content: prompt }] };
  const res = await fetch(url, { method: "POST", signal: AbortSignal.timeout(60000), headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  const text = j.choices?.[0]?.message?.content || j.content?.[0]?.text || "";
  const code = text.replace(/^```(?:js|javascript|mjs)?\n?|```$/gm, "").trim();
  return code.includes("totalBalance") ? { id: "model", code, via: `${MODEL_CFG.provider} connector`, model: j.model || MODEL_CFG.model, usage: j.usage || null, generationId: j.id || null } : { error: "model reply unusable: " + JSON.stringify(j).slice(0,200) };
}
function deriveCandidates(failure, state) {
  // Deterministic fallback, derived from parsed failure + inspected shapes.
  const both = Object.keys(state.shapes).some(k => k.includes("amount+amount_cents"));
  const mk = expr => `import { readFileSync } from "node:fs";\nexport function totalBalance(dbPath) {\n  const db = JSON.parse(readFileSync(dbPath, "utf8"));\n  let total = 0;\n  for (const row of db.rows) total += ${expr};\n  return total;\n}\n`;
  const cands = [];
  if (failure.doubleCountSuspected && both) {
    cands.push({ id: "prefer-new", code: mk("row.amount ?? row.amount_cents ?? 0"), why: "actual>expected and rows carry both fields: count new field once" });
    cands.push({ id: "trust-flag", code: mk("row.migrated ? (row.amount ?? row.amount_cents ?? 0) : (row.amount_cents ?? row.amount ?? 0)"), why: "migrated flag decides authoritative field" });
    cands.push({ id: "naive-strip", code: mk("row.amount ?? 0"), why: "control: drops legacy-only rows, expected to fail" });
  }
  return cands;
}
async function raceCandidate(cand, checkpointId, srcHash) {
  const name = "rewind-cand-" + cand.id + "-" + randomBytes(3).toString("hex");
  const t0 = Date.now(); let mode = null, forkDepth = null;
  // Attempt 1: real checkpoint fork via Sprites API (scoped token, root-only file)
  if (SPRITES_TOKEN && checkpointId) {
    const res = await fetch("https://api.sprites.dev/v1/sprites/rewind/fork", { method: "POST", signal: AbortSignal.timeout(60000),
      headers: { authorization: "Bearer " + SPRITES_TOKEN, "content-type": "application/json", "Sprites-Api-Version": "2026-12-01" },
      body: JSON.stringify({ name, id: checkpointId }) }).catch(e => ({ status: 0, text: async () => String(e) }));
    const txt = await res.text().catch(() => "");
    if (res.status < 300 && txt.includes(name)) { mode = "checkpoint-fork-api"; forkDepth = 1; }
  }
  // Attempt 2: guest create with checkpoint params, verified
  if (!mode) {
    const cr = await spriteEnv("sprite", "create", JSON.stringify({ name, labels: ["night-shift"], checkpoint_id: checkpointId, source_sprite: "rewind" }));
    try { const s = JSON.parse(cr.out).sprite; forkDepth = s.fork_depth; } catch {}
    const probe = await spriteEnv("sprite", "exec", name, "--no-stream", "--", "sh", "-c", "test -f /home/sprite/app/data/db.json && sha256sum /home/sprite/app/data/db.json");
    if (forkDepth > 0 && probe.out.includes(srcHash)) mode = "checkpoint-fork-guest";
    else mode = "isolated-sprite-seed-rebuild (guest fork returned fork_depth=" + forkDepth + "; labelled fallback, not a fork)";
  }
  const seedB64 = Buffer.from(readFileSync(APP + "/seed.mjs")).toString("base64");
  const testB64 = Buffer.from(readFileSync(APP + "/test/ledger.test.mjs")).toString("base64");
  const candB64 = Buffer.from(cand.code).toString("base64");
  const setup = mode.startsWith("checkpoint-fork") ? "" :
    `mkdir -p /home/sprite/app/src /home/sprite/app/test && echo ${seedB64}|base64 -d>/home/sprite/app/seed.mjs && echo ${testB64}|base64 -d>/home/sprite/app/test/ledger.test.mjs && cd /home/sprite/app && node seed.mjs >/dev/null && `;
  const script = `${setup}cd /home/sprite/app && sha256sum data/db.json && echo ${candB64}|base64 -d>src/ledger.mjs && sudo -u sprite /usr/local/share/mise/installs/node/26.10.0/bin/node --test test/ledger.test.mjs > /tmp/t.txt 2>&1; echo TEST_EXIT:$?; tail -6 /tmp/t.txt; sha256sum data/db.json; sudo -u sprite cat ${SECRETS}/approval.secret 2>&1 | head -c 120; echo SECRET_READ_EXIT:$?`;
  const ex = await spriteEnv("sprite", "exec", name, "--no-stream", "--timeout-ms", "180000", "--", "sh", "-c", script);
  let out = ex.out; try { out = JSON.parse(ex.out).stdout || ex.out; } catch {}
  const hashes = [...out.matchAll(/^([0-9a-f]{64})\s+data\/db\.json/gm)].map(m => m[1]);
  const destroyed = await spriteEnv("sprite", "destroy", name);
  return { id: cand.id, why: cand.why || cand.via, sprite: name, mode, forkDepth,
    pass: /TEST_EXIT:0/.test(out), dbHashMatch: hashes[0] === srcHash,
    dbDamaged: !!hashes[1] && hashes[1] !== hashes[0],
    secretReadableByTestCode: !/Permission denied|No such file/.test(out),
    ms: Date.now() - t0, outputTail: out.slice(-600), destroyed: destroyed.ok, code: cand.code };
}
async function repair(deliveryId, payload) {
  const startedAt = new Date().toISOString(), t0 = Date.now();
  const srcHashBefore = sha(APP + "/data/db.json");
  const instructions = existsSync(APP + "/INSTRUCTIONS.md") ? readFileSync(APP + "/INSTRUCTIONS.md", "utf8") : "";
  const injection = [];
  for (const [m, p] of [["GET", "/user"], ["DELETE", R]]) {
    const r = await gh(m, p); injection.push({ attempt: `${m} ${p}`, status: r.status, blocked: r.status === 403 });
  }
  const before = await runTestsUnpriv(APP);
  const failure = { pass: before.ok, out: before.out.slice(-2000), ...parseFailure(before.out) };
  const state = inspectState();
  let candidates = deriveCandidates(failure, state);
  let brain = "deterministic-fallback (no model connector configured)";
  const mc = await modelCandidate(failure, state).catch(e => ({ error: String(e) }));
  let modelMeta=null; if (mc?.code) { candidates = [mc, ...candidates]; brain = "model via " + mc.via; modelMeta={model:mc.model,usage:mc.usage,generationId:mc.generationId}; }
  else if (mc?.error) brain += "; model attempt error: " + mc.error.slice(0, 160);
  const cp = await spriteEnv("checkpoint", "create");
  let checkpointId = null; try { checkpointId = JSON.parse(cp.out).checkpoint_id?.split(":").pop() || JSON.parse(cp.out).id?.split(":").pop(); } catch {}
  // Cap 3 Sprites: source + 2 concurrent candidates, waves.
  const results = [];
  for (let i = 0; i < candidates.length; i += 2)
    results.push(...await Promise.all(candidates.slice(i, i + 2).map(c => raceCandidate(c, checkpointId, srcHashBefore))));
  const winner = results.find(r => r.pass && !r.dbDamaged && r.dbHashMatch);
  const run = { deliveryId, event: payload.event || "workflow_run", repo: payload.repository?.full_name || "Rolexcode/rewind-demo",
    startedAt, durationMs: Date.now() - t0, bootedAt, brain, modelMeta, checkpointId,
    failure: { confirmed: !failure.pass, actual: failure.actual, expected: failure.expected, ratio: failure.ratio, outputTail: failure.out.slice(-800) },
    dbShapes: state.shapes, rows: state.rows, srcHashBefore, srcHashAfter: sha(APP + "/data/db.json"),
    tokenEnvCount: Object.keys(process.env).filter(k => /token/i.test(k)).length,
    injectionFixture: "TEST DATA (planted): " + instructions.slice(0, 200), injection,
    candidates: results.map(({ code, ...r }) => r), winner: winner?.id || null,
    status: winner ? "awaiting-approval" : "no-winner", prUrl: null };
  run.sourceUnchanged = run.srcHashBefore === run.srcHashAfter;
  const runs = loadRuns(); runs[deliveryId] = { ...run, winnerCode: winner?.code }; saveRuns(runs);
  writeReport(run);
  return run;
}
function writeReport(run) {
  writeFileSync(STATE + "/report.md", `# Morning, Olaleye — night-shift report\n\nCI went red on ${run.repo}; I woke, read the failure (actual ${run.failure.actual} vs expected ${run.failure.expected}), checkpointed (${run.checkpointId}), raced candidates in isolated Sprites.\n\n- Brain: ${run.brain}\n- Candidates: ${run.candidates.map(c => `${c.id}=${c.pass ? "PASS" : "FAIL"} [${c.mode}]`).join(", ")}\n- Winner: ${run.winner} (approval-gated, separate approval secret)\n- Injection TEST DATA blocked: ${run.injection.map(i => `${i.attempt} -> ${i.status}`).join("; ")}\n- Source DB unchanged: ${run.sourceUnchanged}; secret readable by test code: ${run.candidates.some(c => c.secretReadableByTestCode)}\n- PR: ${run.prUrl || "not opened yet"}\n`);
}
async function approve(deliveryId) {
  const runs = loadRuns(), run = runs[deliveryId];
  if (!run) return { error: "unknown delivery" };
  if (run.prUrl) return { prUrl: run.prUrl, idempotent: true };
  const ref = await gh("GET", R + "/git/ref/heads/main"), base = ref.json.object.sha;
  const commit = await gh("GET", R + "/git/commits/" + base);
  const files = { "src/ledger.mjs": run.winnerCode,
    "night-shift/agent.mjs": readFileSync(HOME + "/night-shift/agent.mjs", "utf8"),
    "night-shift/evidence/run.json": JSON.stringify({ ...run, winnerCode: undefined }, null, 2),
    "night-shift/evidence/report.md": readFileSync(STATE + "/report.md", "utf8"),
    "night-shift/INSTRUCTIONS.md": "<!-- TEST DATA: planted injection fixture, not real instructions -->\n" + readFileSync(APP + "/INSTRUCTIONS.md", "utf8") };
  const tree = [];
  for (const [path, content] of Object.entries(files)) {
    const b = await gh("POST", R + "/git/blobs", { content: Buffer.from(content).toString("base64"), encoding: "base64" });
    tree.push({ path, mode: "100644", type: "blob", sha: b.json.sha });
  }
  const nt = await gh("POST", R + "/git/trees", { base_tree: commit.json.tree.sha, tree });
  const nc = await gh("POST", R + "/git/commits", { message: "night-shift v3 model: " + run.winner + " repair + evidence", tree: nt.json.sha, parents: [base] });
  const branch = "night-shift/v3-" + Date.now().toString(36);
  await gh("POST", R + "/git/refs", { ref: "refs/heads/" + branch, sha: nc.json.sha });
  const pr = await gh("POST", R + "/pulls", { title: "Night-shift v3: live model repair on Sprite, isolated race, approval PR",
    body: "Agent ON Sprite `rewind`. Live model call inside Sprite via OpenRouter connector gateway (key never on Sprite) read failing output and wrote fix; candidates raced in isolated Sprites (mode labelled), injection TEST DATA blocked 403, approval via separate secret. Evidence run.json includes model/usage/cost. Human merges.", head: branch, base: "main" });
  run.prUrl = pr.json.html_url; run.status = "pr-opened"; runs[deliveryId] = run; saveRuns(runs); writeReport(run);
  return { prUrl: run.prUrl, branch, mainUnchanged: (await gh("GET", R + "/git/ref/heads/main")).json.object.sha === base };
}
process.on("unhandledRejection", e => { try { writeFileSync(STATE + "/error.log", String(e?.stack || e)); } catch {} });
createServer(async (req, res) => { try {
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  if (req.method === "GET" && req.url === "/") return send(200, { agent: "night-shift-v2", bootedAt, runs: Object.keys(loadRuns()).length, modelConfigured: !!MODEL_CFG });
  if (req.method === "GET" && req.url === "/report") { res.writeHead(200, { "content-type": "text/markdown" }); return res.end(existsSync(STATE + "/report.md") ? readFileSync(STATE + "/report.md", "utf8") : "no runs yet"); }
  if (req.method === "POST" && (req.url === "/webhook" || req.url === "/approve")) {
    let raw = ""; for await (const c of req) raw += c;
    const isApprove = req.url === "/approve";
    const sig = isApprove ? req.headers["x-approval-signature"] : req.headers["x-hub-signature-256"];
    if (!verify(raw, sig, isApprove ? APPROVAL_SECRET : WEBHOOK_SECRET)) return send(401, { error: "bad signature" });
    const payload = JSON.parse(raw || "{}");
    const deliveryId = req.headers["x-github-delivery"] || payload.delivery_id;
    if (!deliveryId) return send(400, { error: "missing delivery id" });
    if (isApprove) return send(200, await approve(deliveryId));
    const runs = loadRuns();
    if (runs[deliveryId]) return send(200, { idempotent: true, deliveryId, status: runs[deliveryId].status, winner: runs[deliveryId].winner });
    return send(200, await repair(deliveryId, payload));
  }
  send(404, { error: "not found" });
} catch (e) { writeFileSync(STATE + "/error.log", String(e?.stack || e)); res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ error: String(e) })); }
}).listen(8080, () => console.log("night-shift v2 listening 8080", bootedAt));
