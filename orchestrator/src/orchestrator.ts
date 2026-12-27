/**
 * The Rewind loop:
 *
 *   checkpoint -> apply fix -> run tests
 *     pass -> publish via Git Data API (rewind/* branch + PR) -> done
 *     fail -> write verdict to disk -> checkpoint the verdict ->
 *             restore the pre-fix checkpoint (session dies here) ->
 *             on next boot, resume() recovers the verdict from the
 *             read-only checkpoint mount and reports the rollback.
 *
 * The verdict-checkpoint step is the plumbing the verification notes
 * flagged: restore replaces the overlay, so a verdict written only to
 * the live disk would be erased by the very rollback it ordered. The
 * last five checkpoints stay mounted read-only at /.sprite/checkpoints/,
 * so checkpointing the verdict makes it survive its own restore.
 *
 * The fix itself is injected (`applyFix`): in the demo it is a scripted
 * patch / an LLM call; the orchestrator neither knows nor cares. What
 * it guarantees is the safety envelope around whatever the fix is.
 */
import type { CheckpointClient } from "./checkpoint.ts";
import type { FileChange, GitHubGitDataClient } from "./github-git-data.ts";
import { recoverVerdictFromMount, type StateStore } from "./state.ts";
import { runTests, type TestResult } from "./test-runner.ts";

export interface OrchestratorDeps {
  store: StateStore;
  checkpoints: CheckpointClient;
  github: GitHubGitDataClient | null; // null = dry run, never publishes
  /** Applies the fix locally; returns the changed files for publishing. */
  applyFix: () => Promise<FileChange[]>;
  testCommand: string;
  testCwd?: string;
  /** Injectable for tests; defaults to the real shell runner. */
  runTestsFn?: (command: string, cwd?: string) => Promise<TestResult>;
  branch: string;
  commitMessage: string;
  prTitle: string;
  /** Set false to stop after the verdict checkpoint (demo safety). */
  autoRestore?: boolean;
}

export interface RunOutcome {
  outcome: "pr-opened" | "rolled-back" | "dry-run-passed" | "awaiting-restore";
  prUrl?: string;
  testResult: TestResult;
}

export async function runOnce(deps: OrchestratorDeps): Promise<RunOutcome> {
  const { store, checkpoints } = deps;
  const attempt = store.currentAttempt();
  store.state.branch = deps.branch;

  const preFix = await checkpoints.create(`rewind-${store.state.runId}-pre-fix`);
  attempt.preFixCheckpointId = preFix.id;
  await store.transition("checkpointed", `checkpoint ${preFix.id} taken before touching anything`);

  const files = await deps.applyFix();
  await store.transition("fix-applied", `fix applied locally (${files.map((f) => f.path).join(", ")})`);

  const testResult = deps.runTestsFn
    ? await deps.runTestsFn(deps.testCommand, deps.testCwd)
    : await runTests({ command: deps.testCommand, cwd: deps.testCwd });
  attempt.testExitCode = testResult.exitCode ?? undefined;
  attempt.testSummary = testResult.passed
    ? `tests passed in ${testResult.durationMs}ms`
    : `tests failed (exit ${testResult.exitCode}${testResult.timedOut ? ", timed out" : ""})`;

  if (testResult.passed) {
    await store.transition("tests-passed", attempt.testSummary);
    if (!deps.github) {
      attempt.outcome = undefined;
      await store.transition("done", "dry run: tests passed, nothing published (no gateway configured)");
      return { outcome: "dry-run-passed", testResult };
    }
    const published = await deps.github.publishFix({
      branch: deps.branch,
      files,
      commitMessage: deps.commitMessage,
      prTitle: deps.prTitle,
      prBody: [
        "Opened by Rewind from inside a Fly Sprite.",
        "",
        `- Pre-fix checkpoint: \`${preFix.id}\``,
        `- Tests: ${attempt.testSummary}`,
        "- This agent never held a GitHub token; the Sprites connector gateway",
        "  allowlists only Git Data + PR endpoints for this repo, so it cannot",
        "  push to the base branch. A human merges.",
        "",
        "```",
        testResult.outputTail.slice(-1500),
        "```",
      ].join("\n"),
    });
    attempt.prUrl = published.prUrl;
    attempt.outcome = "pr-opened";
    await store.transition("pr-opened", `PR opened: ${published.prUrl}`);
    await store.transition("done", "human merges; Rewind's job ends at the PR");
    return { outcome: "pr-opened", prUrl: published.prUrl, testResult };
  }

  // Failure path: verdict to disk FIRST, then checkpoint the verdict,
  // only then restore. Reordering these loses the evidence.
  attempt.outcome = "rolled-back";
  attempt.detail = testResult.outputTail.slice(-1500);
  await store.transition("tests-failed", `${attempt.testSummary}; rolling back`);

  const verdict = await checkpoints.create(`rewind-${store.state.runId}-verdict`);
  attempt.verdictCheckpointId = verdict.id;
  await store.transition(
    "verdict-checkpointed",
    `verdict checkpointed as ${verdict.id} so it survives the restore`,
  );

  if (deps.autoRestore === false) {
    return { outcome: "awaiting-restore", testResult };
  }
  await store.transition("restoring", `restoring ${preFix.id}; this session is about to die`);
  await checkpoints.restore(preFix.id, { confirm: true });
  // On a real Sprite we never reach this line — restore kills the
  // session and the environment restarts from the pre-fix overlay.
  // resume() on next boot closes the loop. Stub mode reaches here.
  await store.transition("rolled-back", "restore complete (stub mode: session survived)");
  return { outcome: "rolled-back", testResult };
}

/**
 * Boot-time recovery. If the live state looks like a fresh pre-fix
 * snapshot but a mounted checkpoint carries a rollback verdict, adopt
 * that verdict into live state and report it. Returns true if a
 * rollback was recovered.
 */
export async function resumeAfterRestore(opts: {
  store: StateStore;
  checkpoints: CheckpointClient;
  mountDir?: string;
  stateRelPath: string;
}): Promise<boolean> {
  const mountDir = opts.mountDir ?? "/.sprite/checkpoints";
  const verdict = await recoverVerdictFromMount(mountDir, opts.stateRelPath, (dir) =>
    opts.checkpoints.listMounted(dir),
  );
  if (!verdict) return false;
  const alreadyKnown = opts.store.state.attempts.some(
    (a) => a.verdictCheckpointId && verdict.attempts.some((v) => v.verdictCheckpointId === a.verdictCheckpointId),
  );
  if (alreadyKnown && opts.store.state.phase === "rolled-back") return false;
  opts.store.state.attempts = verdict.attempts;
  opts.store.state.log.push(...verdict.log, `${new Date().toISOString()} verdict recovered from checkpoint mount; rollback confirmed`);
  await opts.store.transition("rolled-back", "post-restore boot: environment is back at the pre-fix checkpoint");
  return true;
}
