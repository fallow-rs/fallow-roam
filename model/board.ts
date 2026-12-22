// What people and agents read, made from the store: the board (people) and the gate index (agents). Both hide a
// Private session's name and paths: a reader sees "a private session" and no path, and the agent of another session
// gets no code of it. A Private session is in the store only when the settings let Private sessions join.

import { unsettled } from "./crossing.ts";
import type {
	Board,
	Cell,
	CrossingView,
	GateIndex,
	IndexChange,
	Root,
	SessionView,
	Settings,
	Store,
	Strip,
} from "./schemas.ts";
import { breaking, changesOf, repositoryKey } from "./store.ts";

/** The most packages the board shows as cells: those with the most claims and reach. */
export const CELLS_MAX = 8;

/** The most changes that Fallow cannot tell the board lists by name. */
export const UNCLEAR_MAX = 20;

/** The most paths a strip lists (claim and reach each); the counts stay whole. */
export const PATHS_MAX = 50;

export function viewOf(store: Store, session: string): SessionView {
	const row = store.sessions[session];
	if (row === undefined) return { session, letter: "?", name: null, person: null };
	if (row.private) return { session, letter: row.letter, name: null, person: null };
	return { session, letter: row.letter, name: row.name, person: row.person?.name ?? null };
}

/** The package of `file`: the longest package path that holds it. */
export function packageOf(file: string, packages: readonly string[]): string | undefined {
	let best: string | undefined;
	for (const one of packages)
		if (file === one || file.startsWith(`${one}/`)) if (best === undefined || one.length > best.length) best = one;
	return best;
}

/** The reach of a session: the consumer files of its breaking changes, less its own claim. */
export function reachOf(store: Store, session: string): string[] {
	const row = store.sessions[session];
	if (row === undefined) return [];
	const files = new Set<string>();
	for (const change of changesOf(store, session).filter(breaking))
		for (const file of change.consumers) if (!(file in row.files)) files.add(file);
	return [...files].sort();
}

/** The board for people. */
export function boardOf(store: Store, settings: Settings): Board {
	const roots = shownRoots(store);
	const sessions = Object.entries(store.sessions).sort((a, b) => order(a[1].letter, b[1].letter));
	const allPackages = [...new Set(roots.flatMap((root) => root.packages))].sort();
	const weights = new Map<string, number>(allPackages.map((one) => [one, 0]));
	const claimsOf = new Map<string, string[]>();
	const reaches = new Map<string, string[]>();
	for (const [session, row] of sessions) {
		const claimed = Object.keys(row.files).sort();
		const reach = reachOf(store, session);
		claimsOf.set(session, claimed);
		reaches.set(session, reach);
		for (const file of [...claimed, ...reach]) {
			const pkg = packageOf(file, allPackages);
			if (pkg !== undefined) weights.set(pkg, (weights.get(pkg) ?? 0) + 1);
		}
	}
	const packages = allPackages
		.slice()
		.sort((a, b) => (weights.get(b) ?? 0) - (weights.get(a) ?? 0) || a.localeCompare(b))
		.slice(0, CELLS_MAX)
		.sort();
	const crossings = Object.values(store.crossings).sort((a, b) => a.since - b.since || a.id.localeCompare(b.id));
	const open = new Set<string>();
	const aligned = new Set<string>();
	for (const row of crossings) {
		const target = unsettled(row.state) ? open : aligned;
		target.add(row.changer);
		target.add(row.consumer);
	}
	const landing = landingOrder(
		crossings.filter((row) => !unsettled(row.state)).map((row) => [row.changer, row.consumer] as const),
		(session) => store.sessions[session]?.letter ?? "",
	);
	const strips: Strip[] = sessions.map(([session, row]) => {
		const claimed = claimsOf.get(session) ?? [];
		const reach = reaches.get(session) ?? [];
		const cells: Cell[] = packages.map((pkg) =>
			claimed.some((file) => packageOf(file, allPackages) === pkg)
				? "claim"
				: reach.some((file) => packageOf(file, allPackages) === pkg)
					? "reach"
					: "none",
		);
		const crossingCells = new Set<number>();
		for (const one of crossings)
			if (unsettled(one.state) && (one.changer === session || one.consumer === session)) {
				const index = packages.indexOf(packageOf(one.file, allPackages) ?? "");
				if (index >= 0) crossingCells.add(index);
			}
		const bay = open.has(session) ? "crossing" : aligned.has(session) ? "clear" : "working";
		const place = bay === "clear" ? landing.indexOf(session) + 1 : 0;
		return {
			who: viewOf(store, session),
			claim: row.private ? [] : claimed.slice(0, PATHS_MAX),
			reach: row.private ? [] : reach.slice(0, PATHS_MAX),
			claimCount: claimed.length,
			reachCount: reach.length,
			cells,
			crossingCells: [...crossingCells].sort((a, b) => a - b),
			bay,
			order: place > 0 ? place : null,
			changed: row.private
				? []
				: changesOf(store, session)
						.filter(breaking)
						.map((change) => change.export),
		};
	});
	// Only what a session on the board made, and never a Private one's.
	const unclear = roots.flatMap((root) =>
		root.changes.filter(
			(change) =>
				change.status === "incomplete" && change.by !== null && store.sessions[change.by]?.private === false,
		),
	);
	return {
		status: statusOf(roots),
		gate: settings.gate,
		packages,
		strips,
		crossings: crossings.map((row) => crossingView(store, row)),
		unclear: unclear
			.slice(0, UNCLEAR_MAX)
			.map(({ file, export: exported, reason }) => ({ file, export: exported, reason })),
		unclearCount: unclear.length,
	};
}

/** The roots that a session claimed files in: a root known only from a visit says nothing yet. */
function shownRoots(store: Store): Root[] {
	const claimed = new Set(Object.values(store.sessions).map((row) => row.root));
	return Object.entries(store.roots).flatMap(([key, root]) =>
		claimed.has(key) || root.status.kind === "not-repository" ? [root] : [],
	);
}

/** An id for the page. A crossing's own id holds a path and an export, which a reader of a Private one may not see. */
function viewId(id: string): string {
	let a = 0x811c9dc5;
	let b = 0x1000193;
	for (let i = 0; i < id.length; i++) {
		a = Math.imul(a ^ id.charCodeAt(i), 0x01000193);
		b = Math.imul(b ^ id.charCodeAt(i), 0x5bd1e995);
	}
	return `c${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

function crossingView(store: Store, row: Store["crossings"][string]): CrossingView {
	const hidden = store.sessions[row.changer]?.private ?? false;
	const consumerHidden = store.sessions[row.consumer]?.private ?? false;
	return {
		id: viewId(row.id),
		changer: viewOf(store, row.changer),
		consumer: viewOf(store, row.consumer),
		file: consumerHidden ? null : row.file,
		export: hidden ? "" : row.export,
		changedFile: hidden ? null : row.changedFile,
		line: hidden ? null : row.line,
		before: hidden ? null : row.before,
		after: hidden ? null : row.after,
		others: hidden ? [] : row.others,
		othersCount: row.othersCount,
		state: row.state,
		since: row.since,
		stale: row.stale,
	};
}

/** The board's head: the worst state of the roots, the newest run, and whether a run waits. */
function statusOf(roots: readonly Root[]): Board["status"] {
	if (roots.length === 0) return { run: { kind: "idle" }, ranAt: null, running: false, dirtySince: null };
	const rank = (root: Root) =>
		({ failed: 0, "no-fallow": 1, unsupported: 2, "not-repository": 3, idle: 4, ok: 5 })[root.status.kind];
	const worst = roots.slice().sort((a, b) => rank(a) - rank(b))[0]!;
	const ranAts = roots.flatMap((root) => (root.ranAt === null ? [] : [root.ranAt]));
	const dirty = roots.flatMap((root) => (root.dirtySince === null ? [] : [root.dirtySince]));
	return {
		run: worst.status,
		ranAt: ranAts.length === 0 ? null : Math.min(...ranAts),
		running: roots.some((root) => root.runningSince !== null),
		dirtySince: dirty.length === 0 ? null : Math.min(...dirty),
	};
}

/** Sessions in an order where each changer lands before its consumers; ties by letter. A cycle ends in letter order. */
export function landingOrder(
	edges: readonly (readonly [string, string])[],
	letter: (session: string) => string,
): string[] {
	const nodes = [...new Set(edges.flat())].sort((a, b) => order(letter(a), letter(b)));
	const incoming = new Map(nodes.map((node) => [node, 0]));
	for (const [, to] of edges) incoming.set(to, (incoming.get(to) ?? 0) + 1);
	const out: string[] = [];
	const left = new Set(nodes);
	while (left.size > 0) {
		const ready = [...left].filter((node) => (incoming.get(node) ?? 0) === 0);
		const next = ready.length > 0 ? ready[0]! : [...left][0]!;
		out.push(next);
		left.delete(next);
		for (const [from, to] of edges) if (from === next) incoming.set(to, (incoming.get(to) ?? 1) - 1);
	}
	return out;
}

/** Letters in order: A, B, ..., Z, AA. */
function order(a: string, b: string): number {
	return a.length - b.length || a.localeCompare(b);
}

/** The index the agents' gate reads. */
export function indexOf(store: Store, settings: Settings): GateIndex {
	const roots = Object.values(store.roots);
	const changes: IndexChange[] = [];
	for (const [changer, row] of Object.entries(store.sessions)) {
		const root = row.root === null ? undefined : store.roots[row.root];
		if (root === undefined) continue;
		const hidden = row.private;
		for (const change of changesOf(store, changer)) {
			if (!breaking(change) || change.consumers.length === 0) continue;
			changes.push({
				repository: repositoryKey(root),
				changer: viewOf(store, changer),
				export: change.export,
				changedFile: hidden ? null : change.file,
				before: hidden ? null : change.before,
				after: hidden ? null : change.after,
				line: hidden ? null : change.line,
				consumers: change.consumers,
			});
		}
	}
	return {
		mode: settings.gate,
		supported: roots.some((root) => root.status.kind === "ok"),
		roots: roots.map((root) => ({ machine: root.machine, root: root.root, repository: repositoryKey(root) })),
		changes,
		crossings: Object.values(store.crossings).map((row) => ({
			id: row.id,
			changer: row.changer,
			consumer: row.consumer,
			file: row.file,
			export: row.export,
			state: row.state,
			told: row.told,
		})),
	};
}
