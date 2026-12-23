// Which Fallow to run: the one on the PATH of the machine, or the one that the project installed. The newest one wins.
// A program that is part of the repository itself never runs: nobody on this machine installed it.

import { readVersion } from "./contract-source.ts";
import type { Git } from "./history.ts";
import { COMMANDS, type RunResult, SMALL_LIMIT } from "./runner.ts";

/** The program names that `COMMANDS` use for the Fallow on the PATH. */
const ON_PATH = "fallow";
const IN_PROJECT = "node_modules/.bin/fallow";

export type Program =
	| { readonly kind: "found"; readonly path: string; readonly version: string }
	| { readonly kind: "failed"; readonly result: Exclude<RunResult, { kind: "ok" }> };

/** The numbers of a version, for a comparison. */
const numbers = (version: string): number[] =>
	version
		.split(/[.-]/)
		.slice(0, 3)
		.map((part) => Number.parseInt(part, 10) || 0);

function newer(a: string, b: string): boolean {
	const [left, right] = [numbers(a), numbers(b)];
	for (let index = 0; index < 3; index++)
		if (left[index] !== right[index]) return (left[index] ?? 0) > (right[index] ?? 0);
	return false;
}

/** The Fallow for the project folders `folders` of the work tree at `root`, where `git` runs. */
export async function programOf(git: Git, root: string, folders: readonly string[]): Promise<Program> {
	const local = [...new Set(["", ...folders])].map((folder) =>
		folder === "" ? IN_PROJECT : `${folder}/${IN_PROJECT}`,
	);
	const [onPath, ...inProject] = await Promise.all([
		git(COMMANDS.version(ON_PATH), SMALL_LIMIT),
		...local.map(async (file): Promise<Program | undefined> => {
			const tracked = await git(COMMANDS.gitTracks(file), SMALL_LIMIT);
			if (tracked.kind !== "ok" || tracked.stdout.trim() !== "") return undefined;
			const path = `${root}/${file}`;
			const ran = await git(COMMANDS.version(path), SMALL_LIMIT);
			const version = ran.kind === "ok" ? readVersion(ran.stdout) : undefined;
			return version === undefined ? undefined : { kind: "found", path, version };
		}),
	]);
	let best: Program =
		onPath.kind === "ok"
			? { kind: "found", path: ON_PATH, version: readVersion(onPath.stdout) ?? "unknown" }
			: { kind: "failed", result: onPath };
	for (const one of inProject)
		if (one?.kind === "found" && (best.kind === "failed" || newer(one.version, best.version))) best = one;
	return best;
}
