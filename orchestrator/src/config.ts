import { buildPolicy, type AllowlistPolicy } from "./allowlist.ts";
import type { CheckpointMode } from "./checkpoint.ts";

export interface RewindConfig {
  gatewayBaseUrl: string | null;
  policy: AllowlistPolicy | null;
  checkpointMode: CheckpointMode;
  managementUrl?: string;
  checkpointCreateCmd?: string;
  checkpointRestoreCmd?: string;
  statePath: string;
  testCommand: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RewindConfig {
  const owner = env.REWIND_REPO_OWNER;
  const repo = env.REWIND_REPO_NAME;
  const mode = (env.REWIND_CHECKPOINT_MODE ?? "stub") as CheckpointMode;
  if (!["stub", "cli", "http"].includes(mode)) {
    throw new Error(`REWIND_CHECKPOINT_MODE must be stub|cli|http, got: ${mode}`);
  }
  return {
    gatewayBaseUrl: env.REWIND_GATEWAY_BASE_URL || null,
    policy:
      owner && repo
        ? buildPolicy({
            owner,
            repo,
            baseBranch: env.REWIND_BASE_BRANCH || "main",
            branchPrefix: env.REWIND_BRANCH_PREFIX || "rewind/",
          })
        : null,
    checkpointMode: mode,
    managementUrl: env.REWIND_SPRITE_MANAGEMENT_URL || undefined,
    checkpointCreateCmd: env.REWIND_CHECKPOINT_CREATE_CMD || undefined,
    checkpointRestoreCmd: env.REWIND_CHECKPOINT_RESTORE_CMD || undefined,
    statePath: env.REWIND_STATE_PATH || ".rewind/state.json",
    testCommand: env.REWIND_TEST_COMMAND || "npm test",
  };
}
