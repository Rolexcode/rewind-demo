#!/usr/bin/env node
// One-command approval for Night-shift, run ON the Sprite as root:
//   sudo node /etc/night-shift/approve.mjs [--dry-run] [deliveryId]
// Default deliveryId: latest run awaiting approval. Reads the approval
// secret from its root-only file, signs, POSTs localhost /approve.
// Never prints the secret or the signature. --dry-run prints only what
// would be approved and sends nothing.
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
let deliveryId = args.find((a) => !a.startsWith("--"));

const state = JSON.parse(readFileSync("/var/lib/night-shift/state/state.json", "utf8"));
const runs = Object.values(state.runs || {});
if (!deliveryId) {
  const awaiting = runs.filter((r) => r.status === "awaiting-approval")
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
  if (!awaiting.length) { console.log("no run awaiting approval"); process.exit(1); }
  deliveryId = awaiting[0].deliveryId;
}
const run = runs.find((r) => r.deliveryId === deliveryId);
if (!run) { console.log(`unknown delivery ${deliveryId}`); process.exit(1); }
console.log(`delivery ${deliveryId} repo ${run.repo} commit ${String(run.commitSha).slice(0, 7)} status ${run.status}`);
if (dryRun) { console.log("dry-run: nothing sent"); process.exit(0); }
if (run.status !== "awaiting-approval") { console.log("not awaiting approval; nothing sent"); process.exit(1); }

const secret = readFileSync("/etc/night-shift/secrets/approval.secret", "utf8").trim();
const body = "{}";
const ts = String(Math.floor(Date.now() / 1000));
const sig = "sha256=" + createHmac("sha256", secret)
  .update(`${deliveryId}.${ts}.${body}`).digest("hex");
const res = await fetch("http://127.0.0.1:8080/approve", {
  method: "POST",
  headers: { "content-type": "application/json", "x-github-delivery": deliveryId,
             "x-nightshift-timestamp": ts, "x-approval-signature": sig },
  body,
});
const out = await res.json().catch(() => ({}));
console.log(`approve -> HTTP ${res.status}`, out.prUrl || out.error || out.status || "");
process.exit(res.ok ? 0 : 1);
