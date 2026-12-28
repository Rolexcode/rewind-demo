// Unit tests for the pure functions in agent.mjs. No network, no secrets:
// importing the agent must not read secret/config files or start a server.
process.env.NIGHTSHIFT_NO_SERVE = "1";

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

const agent = await import("./agent.mjs");
const {
  signPayload, verifySignature, verifySignedRequest, isTimestampFresh,
  isDeliverySeen, markDeliverySeen, reportToken, verifyReportToken,
  verifyReportSignature, extractRepoFullName, extractCommitSha,
  parseConfig, findRepoConfig, validateFixFiles, isPathWithinPrefix,
  isTestPath, sanitizeDeliveryId, branchName, isBinaryContent,
  parseModelJson, normalizeCommand, publicRun,
} = agent;

const SECRET = "test-secret-not-a-real-one";
const NOW = 1_800_000_000;
const BODY = JSON.stringify({ repository: { full_name: "Rolexcode/rewind-demo" } });

// --- signatures -------------------------------------------------------------

test("signPayload / verifySignature round-trip", () => {
  const sig = signPayload(SECRET, "delivery-1", NOW, BODY);
  assert.match(sig, /^sha256=[0-9a-f]{64}$/);
  assert.equal(verifySignature({ secret: SECRET, deliveryId: "delivery-1",
                                 timestamp: NOW, rawBody: BODY, signature: sig }), true);
  // bare hex (no sha256= prefix) also verifies
  assert.equal(verifySignature({ secret: SECRET, deliveryId: "delivery-1",
                                 timestamp: String(NOW), rawBody: BODY,
                                 signature: sig.slice("sha256=".length) }), true);
});

test("signature binds delivery id, timestamp and body", () => {
  const sig = signPayload(SECRET, "delivery-1", NOW, BODY);
  const base = { secret: SECRET, deliveryId: "delivery-1", timestamp: NOW,
                 rawBody: BODY, signature: sig };
  assert.equal(verifySignature({ ...base, rawBody: BODY + " " }), false, "tampered body");
  assert.equal(verifySignature({ ...base, deliveryId: "delivery-2" }), false, "other delivery");
  assert.equal(verifySignature({ ...base, timestamp: NOW + 1 }), false, "other timestamp");
  assert.equal(verifySignature({ ...base, secret: "wrong" }), false, "wrong secret");
  assert.equal(verifySignature({ ...base, signature: "sha256=abcd" }), false, "short signature");
  assert.equal(verifySignature({ ...base, signature: undefined }), false, "missing signature");
});

// --- timestamp window / replay ----------------------------------------------

test("timestamp freshness: 5-minute window, unix seconds only", () => {
  assert.equal(isTimestampFresh(NOW, NOW), true);
  assert.equal(isTimestampFresh(NOW - 300, NOW), true, "exactly 5 min old");
  assert.equal(isTimestampFresh(NOW + 300, NOW), true, "exactly 5 min ahead");
  assert.equal(isTimestampFresh(NOW - 301, NOW), false, "too old");
  assert.equal(isTimestampFresh(NOW + 301, NOW), false, "too far ahead");
  assert.equal(isTimestampFresh(String(NOW), NOW), true, "string header form");
  assert.equal(isTimestampFresh(NOW * 1000, NOW), false, "milliseconds rejected");
  assert.equal(isTimestampFresh("not-a-number", NOW), false);
  assert.equal(isTimestampFresh(undefined, NOW), false);
  assert.equal(isTimestampFresh("", NOW), false);
});

test("verifySignedRequest enforces window even with a valid signature", () => {
  const staleTs = NOW - 3600;
  const sig = signPayload(SECRET, "d1", staleTs, BODY);
  const check = verifySignedRequest({ secret: SECRET, deliveryId: "d1",
                                      timestamp: staleTs, rawBody: BODY,
                                      signature: sig, nowSeconds: NOW });
  assert.equal(check.ok, false);
  assert.match(check.reason, /window/);

  const freshSig = signPayload(SECRET, "d1", NOW, BODY);
  assert.deepEqual(
    verifySignedRequest({ secret: SECRET, deliveryId: "d1", timestamp: NOW,
                          rawBody: BODY, signature: freshSig, nowSeconds: NOW }),
    { ok: true, reason: null });
  assert.equal(verifySignedRequest({ secret: SECRET, deliveryId: "",
                                     timestamp: NOW, rawBody: BODY,
                                     signature: freshSig, nowSeconds: NOW }).ok, false);
});

test("replay: seen delivery ids are remembered", () => {
  const state = { seen: {}, runs: {} };
  assert.equal(isDeliverySeen(state, "d1"), false);
  assert.equal(markDeliverySeen(state, "d1", { repo: "a/b" }), false, "first time");
  assert.equal(isDeliverySeen(state, "d1"), true);
  assert.equal(markDeliverySeen(state, "d1"), true, "replay detected");
  assert.equal(isDeliverySeen(state, "d2"), false);
});

// --- report auth --------------------------------------------------------------

test("report token is HMAC(approvalSecret, 'report') and timing-safe checked", () => {
  const expected = createHmac("sha256", SECRET).update("report").digest("hex");
  assert.equal(reportToken(SECRET), expected);
  assert.equal(verifyReportToken(SECRET, expected), true);
  assert.equal(verifyReportToken(SECRET, "sha256=" + expected), true);
  assert.equal(verifyReportToken(SECRET, expected.replace(/.$/, "0")), false);
  assert.equal(verifyReportToken(SECRET, "short"), false);
  assert.equal(verifyReportToken(SECRET, undefined), false);
  assert.equal(verifyReportToken("other-secret", expected), false);
});

test("report signature covers `report.${ts}.` within the window", () => {
  const sig = "sha256=" + createHmac("sha256", SECRET)
    .update(`report.${NOW}.`).digest("hex");
  assert.equal(verifyReportSignature({ secret: SECRET, timestamp: NOW,
                                       signature: sig, nowSeconds: NOW }), true);
  assert.equal(verifyReportSignature({ secret: SECRET, timestamp: NOW - 301,
                                       signature: sig, nowSeconds: NOW }), false);
});

// --- payload extraction -------------------------------------------------------

test("extractCommitSha: commit / head_sha / workflow_run.head_sha", () => {
  const sha = "a".repeat(40);
  assert.equal(extractCommitSha({ commit: sha }), sha);
  assert.equal(extractCommitSha({ commit: { sha } }), sha);
  assert.equal(extractCommitSha({ commit: { id: sha } }), sha);
  assert.equal(extractCommitSha({ head_sha: sha }), sha);
  assert.equal(extractCommitSha({ workflow_run: { head_sha: sha } }), sha);
  assert.equal(extractCommitSha({ commit: sha, head_sha: "b".repeat(40) }), sha,
               "commit takes precedence");
  assert.equal(extractCommitSha({ head_sha: sha.toUpperCase() }), sha, "normalised lower");
  assert.equal(extractCommitSha({}), null);
  assert.equal(extractCommitSha({ head_sha: "not-a-sha!" }), null);
  assert.equal(extractCommitSha(null), null);
});

test("extractRepoFullName variants", () => {
  assert.equal(extractRepoFullName({ repository: { full_name: "Rolexcode/rewind-demo" } }),
               "Rolexcode/rewind-demo");
  assert.equal(extractRepoFullName({ repository: { name: "r", owner: { login: "o" } } }), "o/r");
  assert.equal(extractRepoFullName({ repository: "o/r" }), "o/r");
  assert.equal(extractRepoFullName({}), null);
});

// --- config -------------------------------------------------------------------

test("parseConfig + findRepoConfig (allowlist, case-insensitive)", () => {
  const config = parseConfig({
    timeoutMs: 60_000,
    repos: [{ owner: "Rolexcode", repo: "rewind-demo",
              testCommand: ["node", "--test"], setupCommand: null,
              editablePaths: ["src/"], maxFiles: 3 }],
  });
  assert.equal(config.timeoutMs, 60_000);
  assert.equal(findRepoConfig(config, "rolexcode/Rewind-Demo")?.repo, "rewind-demo");
  assert.equal(findRepoConfig(config, "someone/else"), null);
  assert.equal(findRepoConfig(config, null), null);
  assert.throws(() => parseConfig({ repos: [] }), /at least one/);
  assert.throws(() => parseConfig({ repos: [{ owner: "o", repo: "r",
    testCommand: "npm test", editablePaths: ["src/"], maxFiles: 1 }] }), /argv/);
  assert.throws(() => parseConfig({ repos: [{ owner: "o", repo: "r",
    testCommand: ["node"], editablePaths: ["../etc"], maxFiles: 1 }] }), /editablePaths/);
});

// --- fix path validation --------------------------------------------------------

const repoCfg = { owner: "Rolexcode", repo: "rewind-demo", fullName: "Rolexcode/rewind-demo",
                  testCommand: ["node", "--test"], setupCommand: null,
                  editablePaths: ["src/"], maxFiles: 2 };

test("validateFixFiles accepts files under editable prefixes", () => {
  const ok = validateFixFiles([{ path: "src/ledger.mjs", content: "export {};" }], repoCfg);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.files, [{ path: "src/ledger.mjs", content: "export {};" }]);
});

test("validateFixFiles rejects outside/traversal/absolute/protected paths", () => {
  for (const path of ["lib/x.mjs", "../x.mjs", "src/../x.mjs", "/etc/passwd",
                      "src//x.mjs", "./src/x.mjs", "src/", "src\\.env"]) {
    const res = validateFixFiles([{ path, content: "x" }], repoCfg);
    assert.equal(res.ok, false, path);
  }
  const workflowCfg = { ...repoCfg, editablePaths: [".github/"] };
  assert.equal(validateFixFiles(
    [{ path: ".github/workflows/ci.yml", content: "x" }], workflowCfg).ok, false,
    "CI workflows are protected even if editable");
  const envCfg = { ...repoCfg, editablePaths: ["config/"] };
  assert.equal(validateFixFiles(
    [{ path: "config/.env", content: "x" }], envCfg).ok, false, ".env protected");
});

test("validateFixFiles: test files blocked unless explicitly editable", () => {
  assert.equal(isTestPath("test/ledger.test.mjs"), true);
  assert.equal(isTestPath("src/ledger.test.mjs"), true);
  assert.equal(isTestPath("src/ledger.mjs"), false);
  // Broad src/ prefix does not license editing a test file inside src/.
  const blocked = validateFixFiles(
    [{ path: "src/ledger.test.mjs", content: "x" }], repoCfg);
  assert.equal(blocked.ok, false);
  assert.match(blocked.errors.join(" "), /test file/);
  // Explicitly editable test prefix licenses it.
  const testCfg = { ...repoCfg, editablePaths: ["src/", "test/"] };
  assert.equal(validateFixFiles(
    [{ path: "test/ledger.test.mjs", content: "x" }], testCfg).ok, true);
});

test("validateFixFiles enforces maxFiles, duplicates, content type", () => {
  const three = ["src/a.mjs", "src/b.mjs", "src/c.mjs"]
    .map((path) => ({ path, content: "x" }));
  const tooMany = validateFixFiles(three, repoCfg);
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.errors.join(" "), /maxFiles/);
  assert.equal(validateFixFiles(
    [{ path: "src/a.mjs", content: "x" }, { path: "src/a.mjs", content: "y" }],
    repoCfg).ok, false, "duplicates");
  assert.equal(validateFixFiles([{ path: "src/a.mjs", content: 42 }], repoCfg).ok, false);
  assert.equal(validateFixFiles([], repoCfg).ok, false, "empty");
  assert.equal(validateFixFiles("nope", repoCfg).ok, false, "not an array");
});

test("isPathWithinPrefix semantics", () => {
  assert.equal(isPathWithinPrefix("src/a/b.mjs", "src/"), true);
  assert.equal(isPathWithinPrefix("src", "src/"), true);
  assert.equal(isPathWithinPrefix("srcx/a.mjs", "src/"), false, "no partial segment match");
  assert.equal(isPathWithinPrefix("src/ledger.mjs", "src/ledger.mjs"), true, "exact file");
  assert.equal(isPathWithinPrefix("src/ledger.mjs/evil", "src/ledger.mjs"), false);
});

// --- misc pure helpers ----------------------------------------------------------

test("sanitizeDeliveryId / branchName", () => {
  assert.equal(sanitizeDeliveryId("abc-123_X.y"), "abc-123_X.y");
  assert.match(sanitizeDeliveryId("../../etc/passwd"), /^[A-Za-z0-9._-]+-[0-9a-f]{8}$/);
  assert.ok(!sanitizeDeliveryId("a/b").includes("/"));
  assert.equal(branchName("rewind-demo", 123), "night-shift/rewind-demo-123");
});

test("isBinaryContent by extension and NUL bytes", () => {
  assert.equal(isBinaryContent(Buffer.from("hello"), "src/a.mjs"), false);
  assert.equal(isBinaryContent(Buffer.from([0x89, 0x50, 0x00]), "x.png"), true);
  assert.equal(isBinaryContent(Buffer.from("a\0b"), "src/a.mjs"), true);
});

test("parseModelJson: bare, fenced, embedded; rejects garbage", () => {
  assert.deepEqual(parseModelJson('{"files":[],"summary":"s"}'),
                   { files: [], summary: "s" });
  assert.deepEqual(parseModelJson('```json\n{"files":[]}\n```'), { files: [] });
  assert.deepEqual(parseModelJson('Here you go: {"files":[]} hope that helps'),
                   { files: [] });
  assert.throws(() => parseModelJson("no json here"));
  assert.throws(() => parseModelJson(""));
});

test("normalizeCommand resolves node to the agent binary", () => {
  assert.deepEqual(normalizeCommand(["node", "--test"], "/opt/node/bin/node"),
                   ["/opt/node/bin/node", "--test"]);
  assert.deepEqual(normalizeCommand(["npm", "test"], "/opt/node/bin/node"),
                   ["npm", "test"]);
});

test("publicRun strips winner file contents", () => {
  const run = { deliveryId: "d1", status: "awaiting-approval",
                winnerFiles: [{ path: "src/a.mjs", content: "SECRET-CODE" }] };
  const pub = publicRun(run);
  assert.equal(pub.winnerFiles, undefined);
  assert.deepEqual(pub.winnerFilePaths, ["src/a.mjs"]);
  assert.ok(!JSON.stringify(pub).includes("SECRET-CODE"));
});

// --- symlink / leftover-process regression (Claude blocker) -----------------
// A malicious test replaces an editable file (and a directory) with
// symlinks to a root-only sentinel, and daemonises a leftover process.
// The agent must: build prompts from in-memory content (never the
// symlink target), apply fixes in memory, materialise a FRESH tree for
// the retest, leave the sentinel untouched, and kill the leftover.

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

test("malicious test symlinks cannot leak or overwrite root files; leftovers killed",
     { skip: process.getuid?.() !== 0 && "needs root (agent runs as root on Sprite)" },
     async () => {
  const { materialiseRepo, cleanupRunDir, runUnprivileged,
          editableFilesForPrompt, applyEditsInMemory } = agent;
  const base = mkdtempSync(join(tmpdir(), "ns-symlink-"));
  chmodSync(base, 0o711);
  const secretDir = join(base, "root-only");
  mkdirSync(secretDir, { mode: 0o700 });
  const sentinel = join(secretDir, "sentinel.secret");
  writeFileSync(sentinel, "SENTINEL-SECRET", { mode: 0o600 });
  const workParent = join(base, "work");
  const markerDir = join(base, "marker");
  mkdirSync(markerDir, { mode: 0o700 });
  execFileSync("chown", ["nobody:nogroup", markerDir]);

  const snapshot = new Map([
    ["src/app.mjs", { content: "export const x = 1;\n", executable: false }],
    ["test/app.test.mjs", { content: "// tests\n", executable: false }],
  ]);

  // 1. Fresh tree, malicious test code runs as nobody inside it.
  const dir1 = await materialiseRepo(snapshot, workParent);
  const attack = [
    "const fs=require('fs');",
    `fs.unlinkSync('src/app.mjs'); fs.symlinkSync(${JSON.stringify(sentinel)},'src/app.mjs');`,
    `fs.symlinkSync(${JSON.stringify(secretDir)},'src/escape');`,
    // daemonise out of the process group; would write a marker if it lived
    `require('child_process').spawn('setsid',['sh','-c',` +
      JSON.stringify(`sleep 2; echo pwned > ${markerDir}/leftover-marker`) +
      `],{detached:true,stdio:'ignore'}).unref();`,
    "console.log('attack planted');",
  ].join("");
  const atk = await runUnprivileged(["node", "-e", attack], dir1, 30_000);
  assert.equal(atk.ok, true, atk.output);
  await cleanupRunDir(dir1, workParent);
  assert.equal(existsSync(dir1), false, "test-touched tree deleted as nobody");

  // 2. Prompt content comes from memory, not the planted symlink.
  const { files: promptFiles } = editableFilesForPrompt(snapshot, ["src/"], []);
  assert.deepEqual(promptFiles, [{ path: "src/app.mjs", content: "export const x = 1;\n" }]);
  assert.ok(!JSON.stringify(promptFiles).includes("SENTINEL"));

  // 3. Fix applies in memory; retest materialises a fresh tree.
  const fixed = applyEditsInMemory(snapshot,
    [{ path: "src/app.mjs", content: "export const x = 2;\n" }]);
  const dir2 = await materialiseRepo(fixed, workParent);
  assert.notEqual(dir2, dir1, "fresh directory per run");
  const check = await runUnprivileged(
    ["node", "-e", "console.log(require('fs').readFileSync('src/app.mjs','utf8'))"],
    dir2, 30_000);
  assert.match(check.output, /x = 2/);
  await cleanupRunDir(dir2, workParent);

  // 4. Sentinel untouched; daemonised leftover was killed before it fired.
  assert.equal(readFileSync(sentinel, "utf8"), "SENTINEL-SECRET");
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal(existsSync(join(markerDir, "leftover-marker")), false,
               "leftover nobody process must be killed");
  assert.throws(() => execFileSync("pgrep", ["-u", "nobody"]),
                "no nobody processes remain");
});
