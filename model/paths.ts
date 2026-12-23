// Paths: a tool call's path (relative to the conversation's folder, or full) as a path relative to a repository root,
// with `/`. Pure: the worker and the server use the same function.

/** `path` resolved against `folder` and made relative to `root`; `undefined` outside the root. */
export function repoPath(root: string, folder: string, path: string): string | undefined {
	if (path === "") return undefined;
	const full = real(normalize(isFull(path) ? path : `${folder}/${path}`));
	const base = real(normalize(root));
	if (full === base) return undefined;
	const prefix = base.endsWith("/") ? base : `${base}/`;
	return full.startsWith(prefix) ? full.slice(prefix.length) : undefined;
}

/** The root of `roots` on `machine` that holds `folder` (the longest); `undefined`: none. */
export function rootOf<R extends { readonly machine: string; readonly root: string }>(
	roots: readonly R[],
	machine: string,
	folder: string,
): R | undefined {
	const at = real(normalize(folder));
	let best: R | undefined;
	for (const one of roots) {
		if (one.machine !== machine) continue;
		const base = real(normalize(one.root));
		if (at !== base && !at.startsWith(base.endsWith("/") ? base : `${base}/`)) continue;
		if (best === undefined || base.length > real(normalize(best.root)).length) best = one;
	}
	return best;
}

/** The key of a root on a machine. */
export function rootKey(machine: string, root: string): string {
	return `${machine}:${normalize(root)}`;
}

function isFull(path: string): boolean {
	return path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path);
}

/** `/tmp`, `/var` and `/etc` of a Mac are links to `/private`. Git gives the real path, and an agent can use the other. */
function real(path: string): string {
	return path.replace(/^\/private(?=\/(?:tmp|var|etc)(?:\/|$))/, "");
}

/** `.` and `..` resolved, `\` as `/`, no double or trailing `/`. */
export function normalize(path: string): string {
	const slashed = path.replaceAll("\\", "/");
	const drive = /^[A-Za-z]:/.exec(slashed)?.[0] ?? "";
	const rest = slashed.slice(drive.length);
	const absolute = rest.startsWith("/");
	const parts: string[] = [];
	for (const part of rest.split("/")) {
		if (part === "" || part === ".") continue;
		if (part === "..") parts.pop();
		else parts.push(part);
	}
	return `${drive}${absolute ? "/" : ""}${parts.join("/")}`;
}
