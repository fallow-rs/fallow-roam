// Where a work tree stands against the branch that it merges into, by git. Fallow compares the code; git says which of
// it is merged already, and since which commit the changes count.

import type { GitView } from "../model/store.ts";
import { BRIEF_LIMIT, COMMANDS, defaultBranch, type RunResult, SMALL_LIMIT } from "./runner.ts";

/** Runs one git command in the work tree, with its output kept to `limit` characters. */
export type Git = (argv: readonly string[], limit: number) => Promise<RunResult>;

export type History =
	| { readonly kind: "ok"; readonly base: string; readonly commits: string; readonly git: GitView }
	/** The repository has no commit yet, or has no such base. */
	| { readonly kind: "no-commit" }
	| { readonly kind: "no-base"; readonly base: string }
	/** Git gave no answer. */
	| { readonly kind: "failed"; readonly result: Exclude<RunResult, { kind: "ok" }> };

const lines = (text: string, end: string): string[] => text.split(end).filter((line) => line !== "");

/** The base of the work tree: the one of the settings, else its default branch, else its own commits. */
export async function baseName(git: Git, set: string): Promise<string> {
	if (set !== "") return set;
	const branches = await git(COMMANDS.gitBranches(), SMALL_LIMIT);
	return (branches.kind === "ok" ? defaultBranch(branches.stdout) : undefined) ?? "HEAD";
}

/** The commits of the work tree and of `base`, as one value: another one means that something was committed or merged. */
export async function commitsOf(git: Git, base: string): Promise<RunResult> {
	return git(COMMANDS.gitCommits(base), SMALL_LIMIT);
}

/** Where the work tree stands. `from`: the commit that its changes were measured from. */
export async function historyOf(git: Git, set: string, from: string | undefined): Promise<History> {
	const base = await baseName(git, set);
	const commits = await commitsOf(git, base);
	if (commits.kind === "failed") {
		const own = await commitsOf(git, "HEAD");
		if (own.kind === "ok") return { kind: "no-base", base };
		return own.kind === "failed" ? { kind: "no-commit" } : { kind: "failed", result: own };
	}
	if (commits.kind !== "ok") return { kind: "failed", result: commits };
	const tip = lines(commits.stdout, "\n")[1]?.trim() ?? "";
	const merge = await git(COMMANDS.gitFork(base), SMALL_LIMIT);
	// Two histories with nothing in common: the base itself is all there is to compare with.
	const fork = merge.kind === "ok" ? merge.stdout.trim() : tip;
	const [ahead, behind, added, holds] = await Promise.all([
		git(COMMANDS.gitDiffer(tip), BRIEF_LIMIT),
		fork === tip ? undefined : git(COMMANDS.gitDiffer(fork), BRIEF_LIMIT),
		git(COMMANDS.gitNew(), BRIEF_LIMIT),
		from === undefined || from === fork ? undefined : git(COMMANDS.gitHolds(from), SMALL_LIMIT),
	]);
	for (const one of [ahead, behind, added])
		if (one !== undefined && one.kind !== "ok") return { kind: "failed", result: one };
	const files = (result: RunResult | undefined) => (result?.kind === "ok" ? lines(result.stdout, "\0") : []);
	// A file that others changed on the base is different too, but the work tree did not touch it since it left.
	const own = behind === undefined ? undefined : new Set(files(behind));
	const pending = [...files(ahead).filter((file) => own === undefined || own.has(file)), ...files(added)];
	return {
		kind: "ok",
		base,
		commits: commits.stdout,
		git: { tip, fork, pending, fromHolds: from === undefined || holds === undefined || holds.kind === "ok" },
	};
}
