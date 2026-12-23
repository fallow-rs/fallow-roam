// Fallow and git on the machine of a session: each command is an argument array (no shell), with a timeout and a bound
// on its output. Past the bound the command is stopped and the run counts as failed: a cut JSON is no JSON.

import { type Context, withCancel } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";

/** How a command ended. */
export type RunResult =
	| { readonly kind: "ok"; readonly stdout: string; readonly ms: number }
	| { readonly kind: "not-installed"; readonly program: string }
	/** `output`: the last lines of stderr, or of stdout when the command wrote nothing there. */
	| { readonly kind: "failed"; readonly exitCode: number; readonly output: string; readonly ms: number }
	/** `timeout`: the bound that passed, in ms. */
	| { readonly kind: "timeout"; readonly timeout: number }
	| { readonly kind: "too-large"; readonly limit: number }
	| { readonly kind: "error"; readonly message: string };

/** The most stdout a brief may give: 16 MiB. A full report of a large monorepo is about 2 MB. */
export const BRIEF_LIMIT = 16 * 1024 * 1024;

/** The most stdout of a small command (version, guard, workspaces, git). */
export const SMALL_LIMIT = 1024 * 1024;

/** The lines of output a failure keeps for "Show output". */
export const OUTPUT_LINES = 20;

/** How long one Fallow run may take, in ms. A cold run of a large repository takes some seconds. */
export const RUN_TIMEOUT_MS = 120_000;

/** How long a small command may take, in ms. */
export const SMALL_TIMEOUT_MS = 15_000;

/** The environment of each command: no colour, no pager, no prompt, no telemetry. */
const ENV: Record<string, string> = {
	NO_COLOR: "1",
	GIT_TERMINAL_PROMPT: "0",
	GIT_OPTIONAL_LOCKS: "0",
	GIT_PAGER: "cat",
	FALLOW_TELEMETRY: "0",
};

type Commands = {
	readonly version: (program: string) => readonly string[];
	readonly brief: (program: string, base: string) => readonly string[];
	readonly workspaces: (program: string) => readonly string[];
	readonly guard: (program: string, files: readonly string[]) => readonly string[];
	readonly gitRoot: () => readonly string[];
	readonly gitBranches: () => readonly string[];
	readonly gitCommits: (base: string) => readonly string[];
	readonly gitFork: (base: string) => readonly string[];
	readonly gitDiffer: (commit: string) => readonly string[];
	readonly gitNew: () => readonly string[];
	readonly gitHolds: (commit: string) => readonly string[];
	readonly gitManifests: () => readonly string[];
	readonly gitWorkspaces: () => readonly string[];
	readonly gitTracks: (file: string) => readonly string[];
};

/** A file name as an argument that no command reads as a flag: `./` goes before a name that starts with `-`. */
const fileArgument = (file: string): string => (file.startsWith("-") ? `./${file}` : file);

/**
 * Whether `base` can be the ref that a command compares with: git has no ref that starts with `-` or holds a control
 * character, and a command would read the first as a flag.
 */
export const isBase = (base: string): boolean => /^[^\s\-\p{Cc}][^\p{Cc}]*$/u.test(base);

/** The argument arrays the plugin runs. Nothing else builds a command line. `program`: the Fallow to run. */
export const COMMANDS: Commands = {
	version: (program: string) => [program, "--version"],
	brief: (program: string, base: string) => [
		program,
		"audit",
		"--base",
		base,
		"--brief",
		"--format",
		"json",
		"--quiet",
	],
	workspaces: (program: string) => [program, "project", "workspaces", "--format", "json", "--quiet"],
	guard: (program: string, files: readonly string[]) => [
		program,
		"guard",
		...files.map(fileArgument),
		"--format",
		"json",
		"--quiet",
	],
	/** Two lines: the root of the work tree, and the git folder that all work trees of the repository share. */
	gitRoot: () => ["git", "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
	/** The branches that can be the default one, each with what it points to. */
	gitBranches: () => ["git", "for-each-ref", "--format=%(refname) %(symref)", ...DEFAULT_BRANCHES],
	/** Two lines: the commit of the work tree, and the one of `base`. */
	gitCommits: (base: string) => ["git", "rev-parse", "HEAD^{commit}", `${base}^{commit}`],
	/** The commit where the work tree left `base`. */
	gitFork: (base: string) => ["git", "merge-base", base, "HEAD"],
	/** The files that are different in the work tree than in `commit`. */
	gitDiffer: (commit: string) => ["git", "diff", "--name-only", "--no-renames", "-z", commit, "--"],
	/** The files that git does not know yet. */
	gitNew: () => ["git", "ls-files", "--others", "--exclude-standard", "-z"],
	/** Ends well when `commit` is in the history of the work tree. */
	gitHolds: (commit: string) => ["git", "merge-base", "--is-ancestor", commit, "HEAD"],
	/** The files that make a folder a package or a workspace. */
	gitManifests: () => [
		"git",
		"ls-files",
		"--cached",
		"--others",
		"--exclude-standard",
		"-z",
		"--",
		":(glob)**/package.json",
		":(glob)**/pnpm-workspace.yaml",
	],
	/** The packages that hold a workspace. */
	gitWorkspaces: () => [
		"git",
		"grep",
		"--untracked",
		"-l",
		"-z",
		"-F",
		'"workspaces"',
		"--",
		":(glob)**/package.json",
	],
	/** Gives the name of `file` when it is part of the repository. */
	gitTracks: (file: string) => ["git", "ls-files", "--cached", "--", `:(literal)${file}`],
};

/** What the default branch can be, the best one first: the one of the remote, then the usual names. */
const DEFAULT_BRANCHES = [
	"refs/remotes/origin/HEAD",
	"refs/remotes/origin/main",
	"refs/remotes/origin/master",
	"refs/heads/main",
	"refs/heads/master",
];

/** The default branch in the output of `gitBranches`; `undefined`: none of them is there. */
export function defaultBranch(output: string): string | undefined {
	const found = new Map(
		output.split("\n").map((line) => {
			const [name = "", target = ""] = line.trim().split(" ");
			return [name, target] as const;
		}),
	);
	const name = DEFAULT_BRANCHES.find((one) => found.has(one));
	const branch = name === undefined ? undefined : found.get(name) || name;
	return branch?.replace(/^refs\/(remotes|heads)\//, "");
}

/** Runs `argv` in `cwd` on `env`, for at most `timeout` ms, its stdout kept to `limit` characters. */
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
				// The environment counts in seconds.
				timeout: options.timeout / 1000,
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
		if (result.error.code === "timeout") return { kind: "timeout", timeout: options.timeout };
		return { kind: "error", message: result.error.message };
	}
	if (result.value.exitCode !== 0) {
		const output = tail(stderr.trim() === "" ? stdout : stderr);
		return { kind: "failed", exitCode: result.value.exitCode, output, ms };
	}
	return { kind: "ok", stdout, ms };
}

/** The last `OUTPUT_LINES` lines of `text`. */
export function tail(text: string): string {
	return text.trimEnd().split("\n").slice(-OUTPUT_LINES).join("\n");
}
