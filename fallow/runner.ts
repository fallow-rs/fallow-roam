// Fallow and git on the machine of a session: each command is an argument array (no shell), with a timeout and a bound
// on its output. Past the bound the command is stopped and the run counts as failed: a cut JSON is no JSON.

import { type Context, withCancel } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";

/** How a command ended. */
export type RunResult =
	| { readonly kind: "ok"; readonly stdout: string; readonly ms: number }
	| { readonly kind: "not-installed"; readonly program: string }
	| { readonly kind: "failed"; readonly exitCode: number; readonly stderr: string; readonly ms: number }
	| { readonly kind: "timeout"; readonly ms: number }
	| { readonly kind: "too-large"; readonly limit: number }
	| { readonly kind: "error"; readonly message: string };

/** The most stdout a brief may give: 16 MiB. A full report of a large monorepo is about 2 MB. */
export const BRIEF_LIMIT = 16 * 1024 * 1024;

/** The most stdout of a small command (version, guard, workspaces, git). */
export const SMALL_LIMIT = 1024 * 1024;

/** The lines of stderr a failure keeps for "Show output". */
export const STDERR_LINES = 20;

/** How long one Fallow run may take. A cold run of a large repository takes some seconds. */
export const RUN_TIMEOUT_MS = 120_000;

/** How long a small command may take. */
export const SMALL_TIMEOUT_MS = 15_000;

/** The environment of each command: no colour, no pager, no prompt, no telemetry. */
const ENV: Record<string, string> = {
	NO_COLOR: "1",
	GIT_TERMINAL_PROMPT: "0",
	GIT_OPTIONAL_LOCKS: "0",
	GIT_PAGER: "cat",
	FALLOW_TELEMETRY: "0",
};

/** The argument arrays the plugin runs. Nothing else builds a command line. */
export const COMMANDS = {
	version: () => ["fallow", "--version"],
	brief: (base: string) => ["fallow", "audit", "--base", base, "--brief", "--format", "json", "--quiet"],
	workspaces: () => ["fallow", "workspaces", "--format", "json", "--quiet"],
	guard: (files: readonly string[]) => ["fallow", "guard", ...files, "--format", "json", "--quiet"],
	gitRoot: () => ["git", "rev-parse", "--show-toplevel"],
	gitHead: () => ["git", "rev-parse", "HEAD"],
	gitStatus: () => ["git", "status", "--porcelain=v1", "-z", "--untracked-files=all"],
} as const;

/** Runs `argv` in `cwd` on `env`, its stdout kept to `limit` characters. */
export async function run(
	env: ExecutionEnv,
	argv: readonly string[],
	options: { readonly cwd: string; readonly limit: number; readonly timeout: number },
	context: Context,
): Promise<RunResult> {
	const started = performance.now();
	const cancel = withCancel(context);
	let stdout = "";
	let stderr = "";
	let tooLarge = false;
	let result: Awaited<ReturnType<ExecutionEnv["exec"]>>;
	try {
		result = await env.exec(
			argv,
			{
				cwd: options.cwd,
				timeout: options.timeout,
				env: ENV,
				onOutput: (text, _context, info) => {
					if (info.stream === "stderr") {
						if (stderr.length < 64 * 1024) stderr += text;
						return;
					}
					if (tooLarge) return;
					stdout += text;
					if (stdout.length > options.limit) {
						tooLarge = true;
						stdout = "";
						cancel.cancel(new Error("fallow: output bound reached"));
					}
				},
			},
			cancel.context,
		);
	} catch (error) {
		if (tooLarge) return { kind: "too-large", limit: options.limit };
		context.abortSignal?.throwIfAborted();
		return { kind: "error", message: error instanceof Error ? error.message : String(error) };
	}
	const ms = Math.round(performance.now() - started);
	if (tooLarge) return { kind: "too-large", limit: options.limit };
	if (!result.ok) {
		context.abortSignal?.throwIfAborted();
		if (result.error.code === "spawn_error") return { kind: "not-installed", program: argv[0] ?? "" };
		if (result.error.code === "timeout") return { kind: "timeout", ms };
		return { kind: "error", message: result.error.message };
	}
	if (result.value.exitCode !== 0)
		return { kind: "failed", exitCode: result.value.exitCode, stderr: tail(stderr), ms };
	return { kind: "ok", stdout, ms };
}

/** The last `STDERR_LINES` lines of `text`. */
export function tail(text: string): string {
	return text.trimEnd().split("\n").slice(-STDERR_LINES).join("\n");
}
