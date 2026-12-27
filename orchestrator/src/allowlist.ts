/**
 * The connector allowlist Rewind asks Fly to enforce, plus the same policy
 * mirrored client-side as defence in depth.
 *
 * The real enforcement is server-side: the Sprites GitHub connector is
 * deny-by-default and endpoint paths can be allowed/blocked via the
 * Connectors API (verified 25 Dec 2026, see VERIFICATION.md in the
 * hackathon notes). The client-side mirror means a bug in this code still
 * cannot even *attempt* to move `main` — and if the mirror and the gateway
 * ever disagree, the gateway wins and we get a 403.
 *
 * Policy shape: only the Git Data + PR endpoints for ONE repo, and ref
 * writes only under the fix-branch prefix. Note the gateway allowlists
 * paths, not request bodies, so `POST /git/refs` (create ref) cannot by
 * path alone be restricted to `rewind/*` — that last inch is enforced
 * here and by branch protection on main. Say so honestly in the demo.
 */

export interface AllowRule {
  method: string;
  /** Path template; `{owner}`/`{repo}`/`{branch}` are substituted. */
  path: string;
  why: string;
}

export interface AllowlistPolicy {
  owner: string;
  repo: string;
  baseBranch: string;
  branchPrefix: string;
  rules: AllowRule[];
}

export function buildPolicy(opts: {
  owner: string;
  repo: string;
  baseBranch?: string;
  branchPrefix?: string;
}): AllowlistPolicy {
  const baseBranch = opts.baseBranch ?? "main";
  const branchPrefix = opts.branchPrefix ?? "rewind/";
  const r = `/repos/${opts.owner}/${opts.repo}`;
  return {
    owner: opts.owner,
    repo: opts.repo,
    baseBranch,
    branchPrefix,
    rules: [
      { method: "GET", path: `${r}/git/ref/heads/${baseBranch}`, why: "read base commit to branch from" },
      { method: "GET", path: `${r}/git/commits/*`, why: "read base tree sha" },
      { method: "POST", path: `${r}/git/blobs`, why: "upload fixed file contents" },
      { method: "POST", path: `${r}/git/trees`, why: "build tree on top of base tree" },
      { method: "POST", path: `${r}/git/commits`, why: "create fix commit (unreferenced until ref exists)" },
      { method: "POST", path: `${r}/git/refs`, why: "create the rewind/* fix branch ref" },
      { method: "POST", path: `${r}/pulls`, why: "open the PR for a human to merge" },
    ],
  };
}

/** True only if (method, path) is exactly one of the allowed endpoints. */
export function isAllowed(policy: AllowlistPolicy, method: string, path: string): boolean {
  const m = method.toUpperCase();
  const p = path.split("?")[0] ?? path;
  return policy.rules.some((rule) => {
    if (rule.method !== m) return false;
    if (rule.path.endsWith("/*")) return p.startsWith(rule.path.slice(0, -1));
    return p === rule.path;
  });
}

/**
 * Branch guard: Rewind may only ever create refs under its prefix, and
 * never the base branch (or master) under any spelling.
 */
export function assertFixBranch(policy: AllowlistPolicy, branch: string): void {
  const forbidden = new Set([policy.baseBranch, "main", "master", "HEAD"]);
  if (forbidden.has(branch) || branch.startsWith("refs/")) {
    throw new Error(`refusing to touch protected ref: ${branch}`);
  }
  if (!branch.startsWith(policy.branchPrefix) || branch.length <= policy.branchPrefix.length) {
    throw new Error(
      `fix branch must start with "${policy.branchPrefix}" and name something after it, got: ${branch}`,
    );
  }
  if (branch.includes("..") || branch.includes("//") || /\s/.test(branch)) {
    throw new Error(`invalid branch name: ${branch}`);
  }
}

/** Payload to hand to the Connectors API when configuring the gateway. */
export function connectorAllowlistPayload(policy: AllowlistPolicy): {
  default: "deny";
  allow: { method: string; path: string }[];
} {
  return {
    default: "deny",
    allow: policy.rules.map(({ method, path }) => ({ method, path })),
  };
}
