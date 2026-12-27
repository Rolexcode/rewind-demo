// Runs INSIDE Sprite. No token: gateway injects GitHub OAuth.
const GW = "http://sprite.internal/v1/gateway/github/5l82J-ZR2DACtlkAEMvNiA";
const R = "/repos/Rolexcode/rewind-demo";
async function req(method, path, body) {
  const res = await fetch(GW + path, { method, headers: { accept: "application/vnd.github+json", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 300) }; }
  return { status: res.status, json };
}
const phase = process.argv[2];
if (phase === "create-repo") {
  let r = await req("GET", R);
  console.log("GET repo", r.status);
  if (r.status === 404) {
    r = await req("POST", "/user/repos", { name: "rewind-demo", private: false, auto_init: true, description: "Rewind fork-race demo throwaway repo" });
    console.log("POST /user/repos", r.status, r.json.html_url || JSON.stringify(r.json).slice(0,300));
  } else console.log(r.json.html_url);
} else if (phase === "pr") {
  const branch = "rewind/fix-add-" + Date.now().toString(36);
  const ref = await req("GET", `${R}/git/ref/heads/main`);
  console.log("base ref", ref.status); if (ref.status !== 200) { console.log(JSON.stringify(ref.json).slice(0,400)); process.exit(1); }
  const baseSha = ref.json.object.sha;
  const commit = await req("GET", `${R}/git/commits/${baseSha}`);
  const treeSha = commit.json.tree.sha;
  const files = {
    "add.mjs": "export const add = (a, b) => a + b;\n",
    "add.test.mjs": "import { test } from 'node:test';\nimport assert from 'node:assert';\nimport { add } from './add.mjs';\ntest('add', () => assert.equal(add(2,3), 5));\n",
    "README.md": "# rewind-demo\n\nThrowaway repo for Rewind fork-race proof. Winning fork fix opened via Sprites GitHub connector (no token in Sprite).\n"
  };
  const tree = [];
  for (const [path, content] of Object.entries(files)) {
    const blob = await req("POST", `${R}/git/blobs`, { content: Buffer.from(content).toString("base64"), encoding: "base64" });
    console.log("blob", path, blob.status);
    tree.push({ path, mode: "100644", type: "blob", sha: blob.json.sha });
  }
  const newTree = await req("POST", `${R}/git/trees`, { base_tree: treeSha, tree });
  console.log("tree", newTree.status);
  const newCommit = await req("POST", `${R}/git/commits`, { message: "rewind: winning fork fix add()", tree: newTree.json.sha, parents: [baseSha] });
  console.log("commit", newCommit.status, newCommit.json.sha);
  const newRef = await req("POST", `${R}/git/refs`, { ref: `refs/heads/${branch}`, sha: newCommit.json.sha });
  console.log("ref", branch, newRef.status);
  const pr = await req("POST", `${R}/pulls`, { title: "Rewind: winning fork fix", body: "Opened from inside a Fly Sprite via the GitHub connector gateway. No GitHub token exists in the Sprite. Fork race: clamp FAIL, abs FAIL, add PASS.", head: branch, base: "main" });
  console.log("PR", pr.status, pr.json.html_url, "#" + pr.json.number);
  // Blocked path proof: outside allowlist
  const blocked = await req("GET", "/user");
  console.log("BLOCKED GET /user ->", blocked.status, JSON.stringify(blocked.json).slice(0,300));
  const blocked2 = await req("DELETE", R);
  console.log("BLOCKED DELETE repo ->", blocked2.status, JSON.stringify(blocked2.json).slice(0,300));
}
