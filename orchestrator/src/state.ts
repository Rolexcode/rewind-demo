/**
 * Orchestrator state, persisted to disk after every phase transition.
 *
 * Why disk and not memory: a checkpoint restore terminates the session
 * and replaces the filesystem overlay with the snapshot. Anything only
 * in RAM is gone; anything written after the pre-fix checkpoint is ALSO
 * gone after restoring it. So the state file is written atomically at
 * each step, and the verdict is itself checkpointed before a restore so
 * the post-restore boot can read it back from the read-only mount at
 * `/.sprite/checkpoints/<verdict-checkpoint>/...` (see orchestrator).
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export type Phase =
  | "started"
  | "checkpointed"
  | "fix-applied"
  | "tests-passed"
  | "tests-failed"
  | "pr-opened"
  | "verdict-checkpointed"
  | "restoring"
  | "rolled-back"
  | "done"
  | "error";

export interface AttemptRecord {
  attempt: number;
  startedAt: string;
  preFixCheckpointId?: string;
  verdictCheckpointId?: string;
  testExitCode?: number;
  testSummary?: string;
  prUrl?: string;
  outcome?: "pr-opened" | "rolled-back" | "error";
  detail?: string;
}

export interface RewindState {
  version: 1;
  runId: string;
  phase: Phase;
  updatedAt: string;
  repo: string;
  branch?: string;
  attempts: AttemptRecord[];
  /** Human-readable log lines, in order — the demo narration source. */
  log: string[];
}

export function newState(runId: string, repo: string): RewindState {
  return {
    version: 1,
    runId,
    phase: "started",
    updatedAt: new Date().toISOString(),
    repo,
    attempts: [],
    log: [],
  };
}

export class StateStore {
  #path: string;
  state: RewindState;

  constructor(path: string, state: RewindState) {
    this.#path = path;
    this.state = state;
  }

  get path(): string {
    return this.#path;
  }

  static async loadOrCreate(path: string, runId: string, repo: string): Promise<StateStore> {
    try {
      const parsed = JSON.parse(await readFile(path, "utf8")) as RewindState;
      if (parsed.version !== 1) throw new Error(`unsupported state version: ${parsed.version}`);
      return new StateStore(path, parsed);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      const store = new StateStore(path, newState(runId, repo));
      await store.save();
      return store;
    }
  }

  /** Atomic write: tmp file in the same directory, then rename. */
  async save(): Promise<void> {
    this.state.updatedAt = new Date().toISOString();
    await mkdir(dirname(this.#path), { recursive: true });
    const tmp = `${this.#path}.tmp-${process.pid}`;
    await writeFile(tmp, JSON.stringify(this.state, null, 2) + "\n", "utf8");
    await rename(tmp, this.#path);
  }

  async transition(phase: Phase, logLine?: string): Promise<void> {
    this.state.phase = phase;
    if (logLine) this.state.log.push(`${new Date().toISOString()} ${logLine}`);
    await this.save();
  }

  currentAttempt(): AttemptRecord {
    let attempt = this.state.attempts.at(-1);
    if (!attempt || attempt.outcome) {
      attempt = { attempt: this.state.attempts.length + 1, startedAt: new Date().toISOString() };
      this.state.attempts.push(attempt);
    }
    return attempt;
  }
}

/**
 * After a restore, the live state file is the pre-fix snapshot — the
 * verdict lives in the verdict checkpoint, mounted read-only. Scan the
 * mount for a state file whose phase proves a rollback was decided.
 * `stateRelPath` is the state path relative to the checkpoint root
 * (e.g. "workspace/.rewind/state.json" — confirm layout on live Sprite).
 */
export async function recoverVerdictFromMount(
  mountDir: string,
  stateRelPath: string,
  listMounted: (dir: string) => Promise<string[]>,
): Promise<RewindState | null> {
  const ids = await listMounted(mountDir);
  // Newest last in sorted order is an assumption; check all and keep the
  // most recently updated verdict we can read.
  let best: RewindState | null = null;
  for (const id of ids) {
    try {
      const parsed = JSON.parse(
        await readFile(join(mountDir, id, stateRelPath), "utf8"),
      ) as RewindState;
      const decided = parsed.attempts.some((a) => a.outcome === "rolled-back" || a.verdictCheckpointId);
      if (decided && (!best || parsed.updatedAt > best.updatedAt)) best = parsed;
    } catch {
      // Checkpoint without our state file, or unreadable — skip.
    }
  }
  return best;
}
