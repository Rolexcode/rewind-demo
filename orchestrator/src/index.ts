/**
 * CLI entry. Default is a dry run: stub checkpoints, no gateway, the
 * bundled broken-app example. Live behaviour needs env config AND the
 * explicit --live flag, so nobody demos against a real repo by accident.
 *
 *   node src/index.ts demo            # dry run, good fix -> would open PR
 *   node src/index.ts demo --bad-fix  # dry run, bad fix -> rollback path
 *   node src/index.ts resume          # post-restore verdict recovery
 *   node src/index.ts run --live      # real Sprite + gateway (env required)
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CheckpointClient } from "./checkpoint.ts";
import { loadConfig } from "./config.ts";
import { GitHubGitDataClient } from "./github-git-data.ts";
import { resumeAfterRestore, runOnce } from "./orchestrator.ts";
import { StateStore } from "./state.ts";

const here = dirname(fileURLToPath(import.meta.url));
const exampleDir = join(here, "..", "examples", "broken-app");

async function demo(badFix: boolean): Promise<void> {
  const config = loadConfig();
  const store = await StateStore.loadOrCreate(
    config.statePath,
    `demo-${Date.now()}`,
    "example/broken-app",
  );
  const checkpoints = new CheckpointClient({ mode: "stub" });
  const target = join(exampleDir, "sum.js");
  const original = await readFile(target, "utf8");
  const fixed = badFix
    ? "export function sum(a, b) { return a - b; }\n" // still wrong, on purpose
    : "export function sum(a, b) { return a + b; }\n";
  try {
    const outcome = await runOnce({
      store,
      checkpoints,
      github: null,
      applyFix: async () => {
        await writeFile(target, fixed, "utf8");
        return [{ path: "sum.js", content: fixed }];
      },
      testCommand: "node --test sum.test.js",
      testCwd: exampleDir,
      branch: "rewind/fix-sum",
      commitMessage: "fix: sum adds instead of subtracting",
      prTitle: "fix: sum adds instead of subtracting",
    });
    console.log(store.state.log.join("\n"));
    console.log(`\noutcome: ${outcome.outcome}`);
    console.log(`checkpoint calls: ${JSON.stringify(checkpoints.stubLog)}`);
  } finally {
    await writeFile(target, original, "utf8"); // leave the example broken
  }
}

async function resume(): Promise<void> {
  const config = loadConfig();
  const store = await StateStore.loadOrCreate(config.statePath, `resume-${Date.now()}`, "unknown");
  const checkpoints = new CheckpointClient({
    mode: config.checkpointMode,
    managementUrl: config.managementUrl,
    createCmd: config.checkpointCreateCmd,
    restoreCmd: config.checkpointRestoreCmd,
  });
  const recovered = await resumeAfterRestore({
    store,
    checkpoints,
    stateRelPath: process.env.REWIND_STATE_REL_PATH ?? ".rewind/state.json",
  });
  console.log(recovered ? "rollback verdict recovered from checkpoint mount" : "no rollback verdict found");
  console.log(store.state.log.join("\n"));
}

async function live(): Promise<void> {
  const config = loadConfig();
  if (!config.gatewayBaseUrl || !config.policy) {
    throw new Error(
      "live run needs REWIND_GATEWAY_BASE_URL, REWIND_REPO_OWNER, REWIND_REPO_NAME (see .env.example)",
    );
  }
  if (config.checkpointMode === "stub") {
    throw new Error("live run refuses stub checkpoints; set REWIND_CHECKPOINT_MODE=cli or http");
  }
  const store = await StateStore.loadOrCreate(
    config.statePath,
    `live-${Date.now()}`,
    `${config.policy.owner}/${config.policy.repo}`,
  );
  const checkpoints = new CheckpointClient({
    mode: config.checkpointMode,
    managementUrl: config.managementUrl,
    createCmd: config.checkpointCreateCmd,
    restoreCmd: config.checkpointRestoreCmd,
  });
  const github = new GitHubGitDataClient({
    gatewayBaseUrl: config.gatewayBaseUrl,
    policy: config.policy,
  });
  // TODO(build): wire the real fix source (scripted patch file or LLM)
  // and the target repo checkout path before the first live run.
  throw new Error(
    "live fix source not wired yet — see README 'Live spike checklist'. " +
      `Gateway/policy/checkpoint config parsed OK for ${config.policy.owner}/${config.policy.repo}.`,
  );
  void store;
  void checkpoints;
  void github;
  void runOnce;
}

const [command, ...flags] = process.argv.slice(2);
try {
  if (command === "demo") await demo(flags.includes("--bad-fix"));
  else if (command === "resume") await resume();
  else if (command === "run" && flags.includes("--live")) await live();
  else {
    console.log("usage: node src/index.ts demo [--bad-fix] | resume | run --live");
    process.exitCode = command ? 1 : 0;
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
