/** Runs the target repo's test command and reports a bounded verdict. */
import { spawn } from "node:child_process";

export interface TestResult {
  passed: boolean;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  /** Tail of combined stdout+stderr, capped — safe to put in a PR body. */
  outputTail: string;
}

export async function runTests(opts: {
  command: string;
  cwd?: string;
  timeoutMs?: number;
  maxOutputChars?: number;
}): Promise<TestResult> {
  const timeoutMs = opts.timeoutMs ?? 300_000;
  const maxOutputChars = opts.maxOutputChars ?? 4_000;
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(opts.command, {
      shell: true,
      cwd: opts.cwd,
      env: process.env,
      // Own process group so a timeout kills the whole tree; killing
      // only the shell leaves grandchildren holding the output pipes.
      detached: true,
    });
    let output = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, timeoutMs);
    const collect = (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (output.length > maxOutputChars * 2) output = output.slice(-maxOutputChars);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        passed: false,
        exitCode: null,
        timedOut,
        durationMs: Date.now() - started,
        outputTail: `failed to spawn test command: ${err.message}`,
      });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        passed: code === 0 && !timedOut,
        exitCode: code,
        timedOut,
        durationMs: Date.now() - started,
        outputTail: output.slice(-maxOutputChars),
      });
    });
  });
}
