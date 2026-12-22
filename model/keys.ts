// Opaque keys. The worker of a session gets a key where the value itself would tell something about a Private session.
// Each key depends on the salt of the store, so a key cannot be tested against a guess without that salt.

import { createHash } from "node:crypto";

const keyOf = (...parts: readonly string[]): string =>
	createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);

/** The key of the change of `exported` in `file` by session `changer`. */
export const changeKey = (salt: string, changer: string, file: string, exported: string): string =>
	keyOf("change", salt, changer, file, exported);

/**
 * The key of a consumer file of the change `change`. The gate looks a file up without a call to the server, so a worker
 * can test a path that it knows already. The list of keys itself gives no path.
 */
export const fileKey = (change: string, file: string): string => keyOf("file", change, file);

/** The key of a repository: the worker only compares it, and the name holds the path of its git folder. */
export const repositoryId = (salt: string, repository: string): string => keyOf("repository", salt, repository);
