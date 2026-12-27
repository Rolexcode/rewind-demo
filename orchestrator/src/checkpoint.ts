/**
 * Sprite checkpoint client.
 *
 * Verified facts this is built on (25 Dec 2026):
 * - A checkpoint snapshots the writable filesystem overlay only — not
 *   memory, processes, or open connections.
 * - Restore replaces the overlay, restarts the environment, and
 *   TERMINATES active sessions. It is async and destructive.
 * - An agent inside a Sprite can self-checkpoint via the `sprite-env`
 *   CLI or `POST /v1/checkpoint` on the management socket.
 * - The last five checkpoints are mounted read-only at
 *   `/.sprite/checkpoints/` for diffing without restoring. Rewind uses
 *   that mount to recover its verdict after a restore (see orchestrator).
 *
 * NOT yet verified on a live Sprite: exact `sprite-env` subcommand
 * syntax and the management-socket URL (differs Sprites 1 vs 2). Both
 * are env-configurable so the live spike is a config change, not a code
 * change. `stub` mode is for local dev/tests and never touches Fly.
 */
import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type CheckpointMode = "stub" | "cli" | "http";

export interface CheckpointInfo {
  id: string;
  createdAt: string;
  label?: string;
  raw?: string;
}

export type CommandRunner = (
  file: string,
  args: string[],
) => Promise<{ stdout: string; stderr: string }>;

const defaultRunner: CommandRunner = async (file, args) => {
  const { stdout, stderr } = await execFileAsync(file, args, { timeout: 120_000 });
  return { stdout, stderr };
};

function parseCheckpointOutput(stdout: string, label?: string): CheckpointInfo {
  const trimmed = stdout.trim();
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const id = String(parsed.id ?? parsed.checkpoint_id ?? parsed.name ?? "");
    if (id) {
      return {
        id,
        createdAt: String(parsed.created_at ?? parsed.createdAt ?? new Date().toISOString()),
        label,
        raw: trimmed,
      };
    }
  } catch {
    // Not JSON — fall through to treating the last token as the id.
  }
  const lastToken = trimmed.split(/\s+/).at(-1) ?? "";
  if (!lastToken) throw new Error(`could not parse checkpoint id from output: ${trimmed}`);
  return { id: lastToken, createdAt: new Date().toISOString(), label, raw: trimmed };
}

export class CheckpointClient {
  #mode: CheckpointMode;
  #managementUrl?: string;
  #createCmd: string[];
  #restoreCmd: string[];
  #fetch: typeof fetch;
  #run: CommandRunner;
  #stubSeq = 0;
  /** Stub mode only: every call, for tests and the dry-run demo. */
  readonly stubLog: { action: string; id: string; label?: string }[] = [];

  constructor(opts: {
    mode?: CheckpointMode;
    managementUrl?: string;
    createCmd?: string;
    restoreCmd?: string;
    fetchFn?: typeof fetch;
    runner?: CommandRunner;
  } = {}) {
    this.#mode = opts.mode ?? "stub";
    this.#managementUrl = opts.managementUrl?.replace(/\/+$/, "");
    // TODO(live-spike): confirm exact sprite-env syntax on a real Sprite.
    this.#createCmd = (opts.createCmd ?? "sprite-env checkpoint create").split(/\s+/);
    this.#restoreCmd = (opts.restoreCmd ?? "sprite-env checkpoint restore").split(/\s+/);
    this.#fetch = opts.fetchFn ?? fetch;
    this.#run = opts.runner ?? defaultRunner;
    if (this.#mode === "http" && !this.#managementUrl) {
      throw new Error("http checkpoint mode needs REWIND_SPRITE_MANAGEMENT_URL (confirm on live Sprite)");
    }
  }

  get mode(): CheckpointMode {
    return this.#mode;
  }

  async create(label?: string): Promise<CheckpointInfo> {
    if (this.#mode === "stub") {
      const id = `stub-checkpoint-${++this.#stubSeq}`;
      this.stubLog.push({ action: "create", id, label });
      return { id, createdAt: new Date().toISOString(), label };
    }
    if (this.#mode === "http") {
      const res = await this.#fetch(`${this.#managementUrl}/v1/checkpoint`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`POST /v1/checkpoint -> ${res.status}: ${text.slice(0, 300)}`);
      return parseCheckpointOutput(text, label);
    }
    const [file, ...args] = this.#createCmd;
    const { stdout } = await this.#run(file!, label ? [...args, "--label", label] : args);
    return parseCheckpointOutput(stdout, label);
  }

  /**
   * Destructive: replaces the overlay and kills this session. Callers
   * must persist everything they need BEFORE calling this (the
   * orchestrator checkpoints its verdict first) and must pass
   * `confirm: true` explicitly.
   */
  async restore(id: string, opts: { confirm: boolean }): Promise<void> {
    if (!opts.confirm) throw new Error("restore is destructive; pass { confirm: true }");
    if (!id) throw new Error("restore needs a checkpoint id");
    if (this.#mode === "stub") {
      this.stubLog.push({ action: "restore", id });
      return;
    }
    if (this.#mode === "http") {
      // TODO(live-spike): confirm restore endpoint shape; create is the
      // documented POST /v1/checkpoint, restore may differ.
      const res = await this.#fetch(`${this.#managementUrl}/v1/checkpoint/restore`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) {
        throw new Error(`checkpoint restore -> ${res.status}: ${(await res.text()).slice(0, 300)}`);
      }
      return;
    }
    const [file, ...args] = this.#restoreCmd;
    await this.#run(file!, [...args, id]);
  }

  /**
   * Checkpoint ids mounted read-only (last five) for diffing/recovery
   * without restoring. Returns [] when the mount does not exist (local dev).
   */
  async listMounted(mountDir = "/.sprite/checkpoints"): Promise<string[]> {
    try {
      const entries = await readdir(mountDir, { withFileTypes: true });
      return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
    } catch {
      return [];
    }
  }
}
