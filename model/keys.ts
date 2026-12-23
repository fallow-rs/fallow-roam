// Opaque keys. The worker of a session gets a key where the value itself would tell something about a Private session.
// Each key depends on the salt of the store, so a key cannot be tested against a guess without that salt.

import { createHash } from "node:crypto";

const keyOf = (...parts: readonly string[]): string =>
	createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);

/** The key of the change of `exported` in `file` by session `changer`. */
export const changeKey = (salt: string, changer: string, file: string, exported: string): string =>
	keyOf("change", salt, changer, file, exported);

/** The name of a crossing on the board: its id holds an export and a path. */
export const crossingKey = (salt: string, id: string): string => keyOf("crossing", salt, id);

/**
 * The key of a consumer file of the change `change`. The gate looks a file up without a call to the server, so a worker
 * can test a path that it knows already. The list of keys itself gives no path.
 */
export const fileKey = (change: string, file: string): string => keyOf("file", change, file);

/** The key of a repository: the worker only compares it, and the name holds the path of its git folder. */
export const repositoryId = (salt: string, repository: string): string => keyOf("repository", salt, repository);

/** The key of the work tree of a root: two sessions in one work tree see the same files. */
export const treeId = (salt: string, root: string): string => keyOf("tree", salt, root);

/** What names a contract: the export, and both of its sides. */
type Contract = {
	readonly file: string;
	readonly export: string;
	readonly before: string | null;
	readonly after: string | null;
};

/** The key of the contract that a change gives now: another one when either side changes. */
export const contractKey = (salt: string, changer: string, change: Contract): string =>
	keyOf(
		"contract",
		salt,
		changer,
		change.file,
		change.export,
		JSON.stringify(change.before),
		JSON.stringify(change.after),
	);

/** The key of what a tool call does to its file: the tool and its arguments, less the path. The same call has the same key. */
export const callKey = (tool: string, args: Readonly<Record<string, unknown>>): string => {
	const { path: _path, ...rest } = args;
	return keyOf("call", tool, JSON.stringify(sorted(rest)));
};

/** `value` with the keys of each object in order. */
const sorted = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(sorted);
	if (typeof value !== "object" || value === null) return value;
	return Object.fromEntries(
		Object.entries(value)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([key, one]) => [key, sorted(one)]),
	);
};
