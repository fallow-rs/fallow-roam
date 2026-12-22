// What people and agents read, made from the store: the board (people) and the index (the worker of one session). A
// Private session is in the store only when the settings let Private sessions join. Then:
//
// - The board shows that it is there, its counts, its bay and its crossings. It gives no name, path, package or
//   contract of it, and no two values that give one of them together.
// - The index is made for one session. It has the crossings of that session only. A change of a Private session has
//   opaque keys in place of its export and its consumers.

import { unsettled } from "./crossing.ts";
import { changeKey, contractKey, fileKey, repositoryId } from "./keys.ts";
import type {
	Board,
	Cell,
	CrossingState,
	CrossingStateView,
	CrossingView,
	GateIndex,
	IndexChange,
	IndexCrossing,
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
	const { shown: roots, hidden: hiddenRoots } = shownRoots(store);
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
		// The choice of packages would tell where a Private session works.
		if (row.private) continue;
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
	const crossings = Object.values(store.crossings).sort(
		(a, b) => a.since - b.since || a.changer.localeCompare(b.changer) || a.consumer.localeCompare(b.consumer),
	);
	const isPrivate = (session: string) => store.sessions[session]?.private ?? false;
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
			row.private
				? "none"
				: claimed.some((file) => packageOf(file, allPackages) === pkg)
					? "claim"
					: reach.some((file) => packageOf(file, allPackages) === pkg)
						? "reach"
						: "none",
		);
		const crossingCells = new Set<number>();
		// A crossing with a Private consumer marks no package: that would be the package of its file.
		for (const one of crossings)
			if (
				!row.private &&
				!isPrivate(one.consumer) &&
				unsettled(one.state) &&
				(one.changer === session || one.consumer === session)
			) {
				const index = packages.indexOf(packageOf(one.file, allPackages) ?? "");
				if (index >= 0) crossingCells.add(index);
			}
		// With as many crossings of Private consumers as files in the reach, the reach is the list of their files.
		const veiled = crossings.filter((one) => one.changer === session && isPrivate(one.consumer)).length;
		const tells = veiled > 0 && veiled >= reach.length;
		const bay = open.has(session) ? "crossing" : aligned.has(session) ? "clear" : "working";
		const place = bay === "clear" ? landing.indexOf(session) + 1 : 0;
		return {
			who: viewOf(store, session),
			claim: row.private ? [] : claimed.slice(0, PATHS_MAX),
			reach: row.private || tells ? [] : reach.slice(0, PATHS_MAX),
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
		status: statusOf(roots, hiddenRoots),
		gate: settings.gate,
		packages,
		strips,
		crossings: crossingViews(store, crossings),
		unclear: unclear
			.slice(0, UNCLEAR_MAX)
			.map(({ file, export: exported, reason }) => ({ file, export: exported, reason })),
		unclearCount: unclear.length,
	};
}

/**
 * The roots that a session claimed files in: a root known only from a visit says nothing yet. `hidden`: those of
 * Private sessions only, which give no package and no output.
 */
function shownRoots(store: Store): { readonly shown: Root[]; readonly hidden: Root[] } {
	const rows = Object.values(store.sessions);
	const open = new Set(rows.filter((row) => !row.private).map((row) => row.root));
	const veiled = new Set(rows.filter((row) => row.private && !open.has(row.root)).map((row) => row.root));
	const roots = Object.entries(store.roots);
	return {
		shown: roots.flatMap(([key, root]) => (open.has(key) || root.status.kind === "not-repository" ? [root] : [])),
		hidden: roots.flatMap(([key, root]) => (veiled.has(key) ? [root] : [])),
	};
}

/** The crossings as people read them, in the order of `rows`. */
function crossingViews(store: Store, rows: readonly Store["crossings"][string][]): CrossingView[] {
	const counts = new Map<string, number>();
	return rows.map((row) => {
		const pair = `${row.changer}|${row.consumer}`;
		const place = (counts.get(pair) ?? 0) + 1;
		counts.set(pair, place);
		return crossingView(store, row, `${pair}|${place}`);
	});
}

function crossingView(store: Store, row: Store["crossings"][string], id: string): CrossingView {
	const changer = viewOf(store, row.changer);
	const consumer = viewOf(store, row.consumer);
	const shared = { id, changer, consumer, since: row.since, stale: row.stale, state: stateView(row.state, changer) };
	if (changer.name === null || consumer.name === null)
		return {
			...shared,
			file: consumer.name === null ? null : row.file,
			export: "",
			changedFile: null,
			line: null,
			before: null,
			after: null,
			others: [],
			othersCount: 0,
		};
	const { file, export: exported, changedFile, line, before, after, others, othersCount } = row;
	return { ...shared, file, export: exported, changedFile, line, before, after, others, othersCount };
}

function stateView(state: CrossingState, changer: SessionView): CrossingStateView {
	return state.kind === "asked"
		? { kind: "asked", person: changer.name === null ? "" : state.person }
		: { kind: state.kind };
}

/** The board's head: the worst state of the roots, the newest run, and whether a run waits. */
function statusOf(shown: readonly Root[], hidden: readonly Root[]): Board["status"] {
	const roots = [...shown, ...hidden];
	if (roots.length === 0) return { run: { kind: "idle" }, ranAt: null, running: false, dirtySince: null };
	const rank = (root: Root) =>
		({ failed: 0, "no-fallow": 1, unsupported: 2, "not-repository": 3, idle: 4, ok: 5 })[root.status.kind];
	const worst = roots.slice().sort((a, b) => rank(a) - rank(b))[0]!;
	const ranAts = roots.flatMap((root) => (root.ranAt === null ? [] : [root.ranAt]));
	const dirty = roots.flatMap((root) => (root.dirtySince === null ? [] : [root.dirtySince]));
	return {
		// The output of a failed run can hold paths.
		run:
			worst.status.kind === "failed" && !shown.includes(worst)
				? { kind: "failed", message: "Fallow failed in the work tree of a Private session.", output: "" }
				: worst.status,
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

/** Whether Fallow can give contract changes in `root`: it did in the last run, or no run ended yet. */
function usable(root: Root | undefined): boolean {
	return root === undefined || root.status.kind === "ok" || root.status.kind === "idle";
}

/** The index for the worker of session `session`: what its gate and its tools need, and no more. */
export function indexOf(store: Store, settings: Settings, session: string): GateIndex {
	const { salt } = store;
	const changes: IndexChange[] = [];
	for (const [changer, row] of Object.entries(store.sessions)) {
		const root = row.root === null ? undefined : store.roots[row.root];
		if (root === undefined || changer === session) continue;
		for (const change of changesOf(store, changer)) {
			if (!breaking(change) || change.consumers.length === 0) continue;
			const key = changeKey(salt, changer, change.file, change.export);
			const shared = {
				key,
				contract: contractKey(salt, changer, change),
				supported: root.status.kind === "ok",
				repository: repositoryId(salt, repositoryKey(root)),
				changer: viewOf(store, changer),
			};
			changes.push(
				row.private
					? {
							...shared,
							export: "",
							changedFile: null,
							before: null,
							after: null,
							line: null,
							// Sorted: the order of the paths tells something too.
							consumers: change.consumers.map((file) => fileKey(key, file)).sort(),
						}
					: {
							...shared,
							export: change.export,
							changedFile: change.file,
							before: change.before,
							after: change.after,
							line: change.line,
							consumers: change.consumers,
						},
			);
		}
	}
	const open = new Set(
		Object.entries(store.sessions).flatMap(([id, row]) => (row.private && id !== session ? [] : [row.root])),
	);
	return {
		mode: settings.gate,
		supported: usable(store.roots[store.sessions[session]?.root ?? ""]),
		roots: Object.entries(store.roots)
			.filter(([key]) => open.has(key))
			.map(([, root]) => ({
				machine: root.machine,
				root: root.root,
				repository: repositoryId(salt, repositoryKey(root)),
				supported: usable(root),
			})),
		own: changesOf(store, session)
			.filter((change) => breaking(change) && change.consumers.length > 0)
			.map(({ export: exported, file, before, after, consumers }) => ({
				export: exported,
				file,
				before,
				after,
				consumers,
			})),
		changes,
		crossings: Object.values(store.crossings).flatMap((row) => indexCrossing(store, row, session)),
	};
}

/** `row` as its session `session` may read it; none when it is of two other sessions. */
function indexCrossing(store: Store, row: Store["crossings"][string], session: string): IndexCrossing[] {
	if (row.consumer !== session && row.changer !== session) return [];
	const role = row.consumer === session ? "consumer" : "changer";
	const other = viewOf(store, role === "consumer" ? row.changer : row.consumer);
	const hidden = other.name === null;
	return [
		{
			role,
			change: changeKey(store.salt, row.changer, row.changedFile, row.export),
			other,
			file: role === "changer" && hidden ? null : row.file,
			export: hidden ? "" : row.export,
			before: hidden ? null : row.before,
			after: hidden ? null : row.after,
			state: row.state.kind,
			told: role === "consumer" ? row.told : [],
		},
	];
}
