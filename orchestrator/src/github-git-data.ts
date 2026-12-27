/**
 * GitHub Git Data API client that talks ONLY to the Sprites connector
 * gateway. There is deliberately no token parameter anywhere in this file:
 * the connector holds the OAuth token outside the Sprite and injects auth
 * at the gateway. If you find yourself adding an Authorization header,
 * the whole security story is gone — stop.
 *
 * Why Git Data instead of `git push`: the connector is an HTTP API
 * gateway, not git transport, and there is no documented credential
 * helper for push through it. Blobs -> tree -> commit -> ref -> PR is
 * all plain HTTP and every path is allowlistable.
 */
import { assertFixBranch, isAllowed, type AllowlistPolicy } from "./allowlist.ts";

export type FetchFn = typeof fetch;

export class GatewayError extends Error {
  status: number;
  method: string;
  path: string;
  body: string;
  constructor(status: number, method: string, path: string, body: string) {
    super(`gateway ${method} ${path} -> ${status}: ${body.slice(0, 300)}`);
    this.status = status;
    this.method = method;
    this.path = path;
    this.body = body;
  }
  /** A 403 from the gateway is the allowlist doing its job. */
  get isAllowlistBlock(): boolean {
    return this.status === 403;
  }
}

export interface FileChange {
  path: string;
  content: string;
}

export interface PublishResult {
  branch: string;
  commitSha: string;
  treeSha: string;
  prUrl: string;
  prNumber: number;
}

export class GitHubGitDataClient {
  #baseUrl: string;
  #policy: AllowlistPolicy;
  #fetch: FetchFn;

  constructor(opts: { gatewayBaseUrl: string; policy: AllowlistPolicy; fetchFn?: FetchFn }) {
    if (!opts.gatewayBaseUrl) {
      throw new Error(
        "gatewayBaseUrl is required (REWIND_GATEWAY_BASE_URL; discover it inside the Sprite via `sprite-env connectors find github`)",
      );
    }
    this.#baseUrl = opts.gatewayBaseUrl.replace(/\/+$/, "");
    this.#policy = opts.policy;
    this.#fetch = opts.fetchFn ?? fetch;
  }

  get policy(): AllowlistPolicy {
    return this.#policy;
  }

  async #request<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!isAllowed(this.#policy, method, path)) {
      // Client-side mirror of the gateway policy: never even send it.
      throw new Error(`blocked by Rewind allowlist (client-side): ${method} ${path}`);
    }
    const res = await this.#fetch(`${this.#baseUrl}${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "x-github-api-version": "2022-11-28",
        // NO authorization header. Ever. The gateway adds it.
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new GatewayError(res.status, method, path, text);
    return (text ? JSON.parse(text) : {}) as T;
  }

  #repoPath(suffix: string): string {
    return `/repos/${this.#policy.owner}/${this.#policy.repo}${suffix}`;
  }

  async getBaseCommitSha(): Promise<string> {
    const ref = await this.#request<{ object: { sha: string } }>(
      "GET",
      this.#repoPath(`/git/ref/heads/${this.#policy.baseBranch}`),
    );
    return ref.object.sha;
  }

  async getTreeSha(commitSha: string): Promise<string> {
    const commit = await this.#request<{ tree: { sha: string } }>(
      "GET",
      this.#repoPath(`/git/commits/${commitSha}`),
    );
    return commit.tree.sha;
  }

  async createBlob(content: string): Promise<string> {
    const blob = await this.#request<{ sha: string }>("POST", this.#repoPath("/git/blobs"), {
      content: Buffer.from(content, "utf8").toString("base64"),
      encoding: "base64",
    });
    return blob.sha;
  }

  async createTree(baseTreeSha: string, files: { path: string; blobSha: string }[]): Promise<string> {
    const tree = await this.#request<{ sha: string }>("POST", this.#repoPath("/git/trees"), {
      base_tree: baseTreeSha,
      tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", sha: f.blobSha })),
    });
    return tree.sha;
  }

  async createCommit(message: string, treeSha: string, parentSha: string): Promise<string> {
    const commit = await this.#request<{ sha: string }>("POST", this.#repoPath("/git/commits"), {
      message,
      tree: treeSha,
      parents: [parentSha],
    });
    return commit.sha;
  }

  async createFixBranchRef(branch: string, commitSha: string): Promise<void> {
    assertFixBranch(this.#policy, branch);
    await this.#request("POST", this.#repoPath("/git/refs"), {
      ref: `refs/heads/${branch}`,
      sha: commitSha,
    });
  }

  async createPullRequest(opts: {
    branch: string;
    title: string;
    body: string;
  }): Promise<{ url: string; number: number }> {
    assertFixBranch(this.#policy, opts.branch);
    const pr = await this.#request<{ html_url: string; number: number }>(
      "POST",
      this.#repoPath("/pulls"),
      { title: opts.title, body: opts.body, head: opts.branch, base: this.#policy.baseBranch },
    );
    return { url: pr.html_url, number: pr.number };
  }

  /**
   * The whole publish path: blobs -> tree -> commit -> rewind/* ref -> PR.
   * `main` is only ever read. A human merges.
   */
  async publishFix(opts: {
    branch: string;
    files: FileChange[];
    commitMessage: string;
    prTitle: string;
    prBody: string;
  }): Promise<PublishResult> {
    assertFixBranch(this.#policy, opts.branch);
    if (opts.files.length === 0) throw new Error("publishFix needs at least one changed file");
    const baseCommitSha = await this.getBaseCommitSha();
    const baseTreeSha = await this.getTreeSha(baseCommitSha);
    const blobs = [];
    for (const file of opts.files) {
      blobs.push({ path: file.path, blobSha: await this.createBlob(file.content) });
    }
    const treeSha = await this.createTree(baseTreeSha, blobs);
    const commitSha = await this.createCommit(opts.commitMessage, treeSha, baseCommitSha);
    await this.createFixBranchRef(opts.branch, commitSha);
    const pr = await this.createPullRequest({
      branch: opts.branch,
      title: opts.prTitle,
      body: opts.prBody,
    });
    return { branch: opts.branch, commitSha, treeSha, prUrl: pr.url, prNumber: pr.number };
  }
}
