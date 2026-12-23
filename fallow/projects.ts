// The JavaScript projects of a repository. Fallow reads the project of the folder that it runs in. A repository can hold
// its workspace in a folder, for example `frontend/`: from the root, Fallow then misses the links between its packages.

import type { BriefSummary, ContractChange } from "./contract-source.ts";
import type { Git } from "./history.ts";
import { COMMANDS, SMALL_LIMIT } from "./runner.ts";

/** The most projects of one repository that a run reads. */
const PROJECTS_MAX = 5;

const folderOf = (file: string): string => file.slice(0, Math.max(0, file.lastIndexOf("/")));
const holds = (folder: string, file: string): boolean => folder === "" || file.startsWith(`${folder}/`);
const byDepth = (a: string, b: string): number => a.length - b.length || a.localeCompare(b);

/**
 * The folders to run Fallow in, relative to the root (`""`: the root), for the files that sessions changed. A file goes
 * with the outermost workspace that holds it, else with the outermost package.
 */
export function projectsFor(
	files: readonly string[],
	manifests: readonly string[],
	workspaces: readonly string[],
): readonly string[] {
	const packages = [...new Set(manifests.map(folderOf))].sort(byDepth);
	const roots = [...new Set(workspaces.map(folderOf))].sort(byDepth);
	const outermost = packages.filter((one) => !packages.some((other) => other !== one && holds(other, one)));
	const found = files.flatMap((file) => {
		const project = roots.find((one) => holds(one, file)) ?? packages.find((one) => holds(one, file));
		return project === undefined ? [] : [project];
	});
	const all = [...new Set(found.length > 0 ? found : outermost)].sort(byDepth).slice(0, PROJECTS_MAX);
	return all.length === 0 ? [""] : all;
}

/** `projectsFor` with the manifests that git lists in the work tree. */
export async function projectsOf(git: Git, files: readonly string[]): Promise<readonly string[]> {
	return (await finderOf(git))(files);
}

/** The files of each project that has one of `files`, by the folder of the project. */
export async function byProject(git: Git, files: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
	const find = await finderOf(git);
	const found = new Map<string, string[]>();
	for (const file of files) {
		const [folder = ""] = find([file]).filter((one) => holds(one, file));
		found.set(folder, [...(found.get(folder) ?? []), file]);
	}
	return found;
}

async function finderOf(git: Git): Promise<(files: readonly string[]) => readonly string[]> {
	const [listed, marked] = await Promise.all([
		git(COMMANDS.gitManifests(), SMALL_LIMIT),
		git(COMMANDS.gitWorkspaces(), SMALL_LIMIT),
	]);
	if (listed.kind !== "ok") return () => [""];
	const all = listed.stdout.split("\0").filter((one) => one !== "");
	const isManifest = (file: string) => file.endsWith("package.json");
	// `git grep` ends with 1 when nothing matches.
	const fields = marked.kind === "ok" ? marked.stdout.split("\0").filter((one) => one !== "") : [];
	const manifests = all.filter(isManifest);
	const workspaces = [...all.filter((file) => !isManifest(file)), ...fields];
	return (files) => projectsFor(files, manifests, workspaces);
}

/** `path` of project `folder`, relative to the root. */
export const inRoot = (folder: string, path: string): string => (folder === "" ? path : `${folder}/${path}`);

const changeInRoot = (folder: string, change: ContractChange): ContractChange => ({
	...change,
	file: inRoot(folder, change.file),
	consumers: change.consumers.map((file) => inRoot(folder, file)),
});

/** The verdicts of a brief, the worst one first. */
const VERDICTS = ["fail", "warn", "pass"];

/** The briefs of the projects of one repository as one, with each path relative to the root. */
export function joined(briefs: readonly { readonly folder: string; readonly summary: BriefSummary }[]): BriefSummary {
	const [first] = briefs;
	if (first === undefined) throw new Error("a repository has one project at least");
	const reports = briefs.map(({ folder, summary: { report } }) =>
		report.kind === "delta"
			? { ...report, changes: report.changes.map((change) => changeInRoot(folder, change)) }
			: report,
	);
	const broken = reports.find((report) => report.kind !== "delta");
	const deltas = reports.filter((report) => report.kind === "delta");
	return {
		verdict: VERDICTS.find((one) => briefs.some(({ summary }) => summary.verdict === one)) ?? first.summary.verdict,
		changedFiles: Math.max(...briefs.map(({ summary }) => summary.changedFiles)),
		decisions: briefs.flatMap(({ summary }) => summary.decisions),
		report: broken ?? {
			kind: "delta",
			version: deltas[0]?.version ?? "unknown",
			changes: deltas.flatMap((report) => report.changes),
			complete: deltas.every((report) => report.complete),
		},
	};
}
