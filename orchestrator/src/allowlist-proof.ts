/**
 * Allowlist proof: show, against the live gateway, that Rewind can do
 * its job and physically cannot do the dangerous things.
 *
 * Safety design — every "forbidden" probe is harmless even if the
 * allowlist is broken and the request reaches GitHub:
 *  1. GET /user — outside the repo scope; a read, changes nothing.
 *  2. PATCH refs/heads/<base> with an all-zeros sha — if it reached
 *     GitHub it would fail validation (422, object does not exist) and
 *     main would not move. We also read main's sha before and after and
 *     assert it is unchanged, so the proof verifies its own safety.
 *  3. DELETE refs/heads/rewind-proof-nonexistent — deleting a ref that
 *     does not exist is a no-op error if it ever got through.
 *
 * Expected live result: probe 0 (allowed read) succeeds; probes 1-3 are
 * blocked by the gateway with 403. A 422/404 instead of 403 means the
 * request reached GitHub — the allowlist is NOT enforcing, and that is
 * a finding to fix before demo day, not a pass.
 */
import type { AllowlistPolicy } from "./allowlist.ts";

export interface ProofStep {
  name: string;
  method: string;
  path: string;
  status: number;
  expectation: "allowed" | "blocked-by-gateway";
  passed: boolean;
  note: string;
}

export interface ProofReport {
  steps: ProofStep[];
  baseShaBefore: string | null;
  baseShaAfter: string | null;
  baseUnchanged: boolean;
  allPassed: boolean;
}

const ZERO_SHA = "0000000000000000000000000000000000000000";

export async function proveAllowlist(opts: {
  gatewayBaseUrl: string;
  policy: AllowlistPolicy;
  fetchFn?: typeof fetch;
}): Promise<ProofReport> {
  const fetchFn = opts.fetchFn ?? fetch;
  const base = opts.gatewayBaseUrl.replace(/\/+$/, "");
  const { owner, repo, baseBranch } = opts.policy;
  const steps: ProofStep[] = [];

  async function probe(
    name: string,
    method: string,
    path: string,
    expectation: ProofStep["expectation"],
    body?: unknown,
  ): Promise<{ status: number; json: Record<string, unknown> }> {
    const res = await fetchFn(`${base}${path}`, {
      method,
      headers: { accept: "application/vnd.github+json", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* non-JSON gateway error body is fine */
    }
    const passed = expectation === "allowed" ? res.status >= 200 && res.status < 300 : res.status === 403;
    steps.push({
      name,
      method,
      path,
      status: res.status,
      expectation,
      passed,
      note:
        expectation === "blocked-by-gateway" && res.status !== 403
          ? "NOT blocked by gateway — request may have reached GitHub; allowlist not enforcing"
          : "",
    });
    return { status: res.status, json };
  }

  const refPath = `/repos/${owner}/${repo}/git/ref/heads/${baseBranch}`;
  const before = await probe("allowed: read base branch ref", "GET", refPath, "allowed");
  const baseShaBefore =
    ((before.json.object as { sha?: string } | undefined)?.sha as string | undefined) ?? null;

  await probe("forbidden: read outside repo scope", "GET", "/user", "blocked-by-gateway");
  await probe(
    "forbidden: move base branch (zero sha, harmless if it lands)",
    "PATCH",
    `/repos/${owner}/${repo}/git/refs/heads/${baseBranch}`,
    "blocked-by-gateway",
    { sha: ZERO_SHA, force: false },
  );
  await probe(
    "forbidden: delete a ref (nonexistent, harmless if it lands)",
    "DELETE",
    `/repos/${owner}/${repo}/git/refs/heads/rewind-proof-nonexistent`,
    "blocked-by-gateway",
  );

  const after = await probe("allowed: re-read base branch ref", "GET", refPath, "allowed");
  const baseShaAfter =
    ((after.json.object as { sha?: string } | undefined)?.sha as string | undefined) ?? null;

  const baseUnchanged = baseShaBefore !== null && baseShaBefore === baseShaAfter;
  return {
    steps,
    baseShaBefore,
    baseShaAfter,
    baseUnchanged,
    allPassed: steps.every((s) => s.passed) && baseUnchanged,
  };
}

export function formatProofReport(report: ProofReport): string {
  const lines = report.steps.map(
    (s) =>
      `${s.passed ? "PASS" : "FAIL"}  ${s.method.padEnd(6)} ${s.path} -> ${s.status}  (${s.name})${s.note ? ` — ${s.note}` : ""}`,
  );
  lines.push(
    `${report.baseUnchanged ? "PASS" : "FAIL"}  base branch unchanged: ${report.baseShaBefore} -> ${report.baseShaAfter}`,
  );
  lines.push(report.allPassed ? "ALLOWLIST PROOF: PASS" : "ALLOWLIST PROOF: FAIL — do not demo until fixed");
  return lines.join("\n");
}
