// What people and agents read, made from the store: the board (people) and the index (the worker of one session). A
// Private session is in the store only when the settings let Private sessions join. Then:
//
// - The board shows that it is there, its counts, its bay and its crossings. It gives no name, path, package or
//   contract of it, and no two values that give one of them together.
// - The index is made for one session. It has the crossings of that session only. A change of a Private session has
//   opaque keys in place of its export and its consumers.

import { unsettled } from "./crossing.ts";
import { changeKey, contractKey, crossingKey, fileKey, repositoryId, treeId } from "./keys.ts";
import type {
	Board,
	Cell,
	CrossingRow,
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
import { breaking, changesOf, newTo, repositoryKey } from "./store.ts";

/** The most packages the board shows as cells: those with the most claims and reach. */
export const CELLS_MAX = 8;

/** What a crossing counts for in the choice of the packages: more than all files of a session. */
const CROSSING_WEIGHT = 1_000_000;

/** The most changes that Fallow cannot tell the board lists by name. */
export const UNCLEAR_MAX = 20;

/** The most new exports that an agent reads for an export that is gone. */
const ADDED_MAX = 5;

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

/** The reach of a session: the consumer files of its breaking changes that are not merged, less its own claim. */
export function reachOf(store: Store, session: string): string[] {
	const row = store.sessions[session];
	if (row === undefined) return [];
	const files = new Set<string>();
	for (const change of changesOf(store, session))
		if (breaking(change) && change.landedAt === null)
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
	// The package of a crossing always shows.
	for (const row of Object.values(store.crossings)) {
		if (!unsettled(row.state) || store.sessions[row.consumer]?.private !== false) continue;
		if (store.sessions[row.changer]?.private !== false) continue;
		for (const file of [row.changedFile, ...Object.keys(row.files)]) {
			const pkg = packageOf(file, allPackages);
			if (pkg !== undefined) weights.set(pkg, (weights.get(pkg) ?? 0) + CROSSING_WEIGHT);
		}
	}
	// Only packages that the work of a public session touches: another one would tell where a Private session works.
	const packages = allPackages
		.filter((one) => (weights.get(one) ?? 0) > 0)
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
	const letter = (session: string) => store.sessions[session]?.letter ?? "";
	// A change that is merged needs no order any more, and one that was taken back never did.
	const edges = crossings
		.filter((row) => !row.landed && !row.undone)
		.map((row) => [row.changer, row.consumer] as const);
	const settled = crossings.filter((row) => !unsettled(row.state) && !row.landed && !row.undone);
	const landing = landingOrder(
		settled.map((row) => [row.changer, row.consumer] as const),
		letter,
	);
	const waitsFor = reachable(edges);
	const mutual = (a: string, b: string) => waitsFor(a, b) && waitsFor(b, a);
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
			)
				for (const file of Object.keys(one.files)) {
					const index = packages.indexOf(packageOf(file, allPackages) ?? "");
					if (index >= 0) crossingCells.add(index);
				}
		// With as many crossings of Private consumers as files in the reach, the reach is the list of their files.
		const veiled = crossings
			.filter((one) => one.changer === session && isPrivate(one.consumer))
			.reduce((sum, one) => sum + Object.keys(one.files).length, 0);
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
			after: [...new Set(edges.filter(([, to]) => to === session).map(([from]) => from))]
				.filter((from) => !mutual(from, session))
				.map(letter)
				.sort(order),
			together: edges.some(([from, to]) => to === session && mutual(from, session)),
			lastAt: row.lastAt,
			changed: row.private
				? []
				: changesOf(store, session)
						.filter((change) => breaking(change) && change.landedAt === null)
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
		base: settings.base === "" ? (roots.find((root) => root.base !== "")?.base ?? "") : settings.base,
		packages,
		strips,
		crossings: crossings.map((row) => crossingView(store, row, mutual(row.changer, row.consumer))),
		unclear: unclear
			.slice(0, UNCLEAR_MAX)
			.map(({ file, export: exported, reason }) => ({ file, export: exported, reason })),
		unclearCount: unclear.length,
	};
}

/**
 * The roots that a session claimed files in: a root known only from a visit says nothing yet. `hidden`: those of
 * Private sessions only, which give no package and no reason of a failed run.
 */
function shownRoots(store: Store): { readonly shown: Root[]; readonly hidden: Root[] } {
	const rows = Object.values(store.sessions);
	const open = new Set(rows.filter((row) => !row.private).map((row) => row.root));
	const veiled = new Set(rows.filter((row) => row.private && !open.has(row.root)).map((row) => row.root));
	const roots = Object.entries(store.roots);
	const shown = roots.flatMap(([key, root]) => (open.has(key) ? [root] : []));
	const hidden = roots.flatMap(([key, root]) => (veiled.has(key) ? [root] : []));
	// One edit outside a repository says nothing about the sessions that work in one.
	const outside = roots.flatMap(([, root]) => (root.status.kind === "not-repository" ? [root] : []));
	return { shown: shown.length + hidden.length > 0 ? shown : outside, hidden };
}

function crossingView(store: Store, row: CrossingRow, together: boolean): CrossingView {
	const changer = viewOf(store, row.changer);
	const consumer = viewOf(store, row.consumer);
	const { since, stale, apart, landed, undone } = row;
	const shared = {
		id: crossingKey(store.salt, row.id),
		changer,
		consumer,
		since,
		stale,
		apart,
		landed,
		undone,
		together,
		state: stateView(row, changer, consumer),
		question: questionView(row, changer, consumer),
	};
	if (changer.name === null || consumer.name === null)
		return {
			...shared,
			files: consumer.name === null ? [] : Object.keys(row.files).sort(),
			export: "",
			changedFile: null,
			line: null,
			before: null,
			after: null,
			others: [],
			othersCount: 0,
		};
	const { files, export: exported, changedFile, line, before, after, others, othersCount } = row;
	return {
		...shared,
		files: Object.keys(files).sort(),
		export: exported,
		changedFile,
		line,
		before,
		after,
		others,
		othersCount,
	};
}

/** Each value of the state is of one of the two sessions: it goes when that session is Private. */
function stateView({ state, files }: CrossingRow, changer: SessionView, consumer: SessionView): CrossingStateView {
	const file = (name: string) => (consumer.name === null ? "" : name);
	switch (state.kind) {
		case "held":
			return { kind: "held", file: file(state.file), request: consumer.name === null ? "" : state.request };
		case "asked":
			return changer.name === null
				? { kind: "asked", person: "", file: file(state.file), request: "" }
				: { kind: "asked", person: state.person, file: file(state.file), request: state.request };
		case "aligned":
			return { kind: "aligned", same: Object.values(files).includes("same") };
		default:
			return { kind: state.kind };
	}
}

/** The card is of the consumer, and the names are of the changer. */
function questionView(
	{ question }: CrossingRow,
	changer: SessionView,
	consumer: SessionView,
): CrossingView["question"] {
	if (question === null || consumer.name === null) return null;
	if (changer.name !== null) return question;
	const { card, reply } = question;
	return { card, person: "", reply: reply === null ? null : { ...reply, by: "" } };
}

/** Whether one session comes before another one along `edges`, also through others. */
function reachable(edges: readonly (readonly [string, string])[]): (from: string, to: string) => boolean {
	return (from, to) => {
		const seen = new Set<string>();
		const left = [from];
		for (let node = left.pop(); node !== undefined; node = left.pop())
			for (const [a, b] of edges) {
				if (a !== node || seen.has(b)) continue;
				if (b === to) return true;
				seen.add(b);
				left.push(b);
			}
		return false;
	};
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
		run:
			worst.status.kind === "failed" && !shown.includes(worst)
				? { kind: "failed", message: "Fallow failed in the work tree of a Private session." }
				: worst.status,
		ranAt: ranAts.length === 0 ? null : Math.min(...ranAts),
		running: roots.some((root) => root.runningSince !== null),
		dirtySince: dirty.length === 0 ? null : Math.min(...dirty),
	};
}

/**
 * Sessions in an order where each changer lands before its consumers; ties by letter. The sessions of a cycle merge
 * together: they are in letter order, and a session that only waits for one of them comes after all of them.
 */
export function landingOrder(
	edges: readonly (readonly [string, string])[],
	letter: (session: string) => string,
): string[] {
	const nodes = [...new Set(edges.flat())].sort((a, b) => order(letter(a), letter(b)));
	const incoming = new Map(nodes.map((node) => [node, 0]));
	for (const [, to] of edges) incoming.set(to, (incoming.get(to) ?? 0) + 1);
	const before = reachable(edges);
	const out: string[] = [];
	const left = new Set(nodes);
	while (left.size > 0) {
		// Each session that it still waits for, also through others, waits for it too. There is always one.
		const free = (node: string) => [...left].every((from) => !before(from, node) || before(node, from));
		const ready = [...left].filter(free);
		// A session that waits for nobody goes before a cycle.
		const next = ready.find((node) => incoming.get(node) === 0) ?? ready[0]!;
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

/**
 * Whether Fallow can give contract changes in `root`. One failed run says nothing against the changes of the run before
 * it: they count until Fallow can read the files again.
 */
function usable(root: Root | undefined): boolean {
	return root === undefined || ["ok", "idle", "failed"].includes(root.status.kind);
}

/** The index for the worker of session `session`: what its gate and its tools need, and no more. */
export function indexOf(store: Store, settings: Settings, session: string): GateIndex {
	const { salt } = store;
	const changes: IndexChange[] = [];
	const treeOf = (key: string | null) => treeId(salt, key ?? "");
	for (const [changer, row] of Object.entries(store.sessions)) {
		const root = row.root === null ? undefined : store.roots[row.root];
		if (root === undefined || changer === session) continue;
		const all = changesOf(store, changer);
		// The contract that this session followed and that was taken back.
		const undone = Object.values(store.crossings)
			.filter((one) => one.undone && one.changer === changer && one.consumer === session)
			.map((one) => ({
				file: one.changedFile,
				export: one.export,
				before: one.before,
				after: one.after,
				line: one.line,
				consumers: Object.keys(one.files),
				status: "changed" as const,
				landedAt: null,
				undone: true,
			}));
		for (const change of [...all.map((one) => ({ ...one, undone: false })), ...undone]) {
			if (!breaking(change) || change.consumers.length === 0 || !newTo(session, change)) continue;
			const key = changeKey(salt, changer, change.file, change.export);
			const shared = {
				key,
				contract: contractKey(salt, changer, change),
				supported: usable(root),
				repository: repositoryId(salt, repositoryKey(root)),
				tree: treeOf(row.root),
				landed: change.landedAt !== null,
				undone: change.undone,
				changer: viewOf(store, changer),
				owner: row.private ? null : (row.person?.person ?? null),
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
							added: [],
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
							added:
								change.after !== null
									? []
									: all
											.filter((one) => one.status === "added" && one.file === change.file)
											.map((one) => one.export)
											.slice(0, ADDED_MAX),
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
			.map(([key, root]) => ({
				machine: root.machine,
				root: root.root,
				repository: repositoryId(salt, repositoryKey(root)),
				tree: treeOf(key),
				own: store.sessions[session]?.root === key,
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
function indexCrossing(store: Store, row: CrossingRow, session: string): IndexCrossing[] {
	if (row.consumer !== session && row.changer !== session) return [];
	const role = row.consumer === session ? "consumer" : "changer";
	const other = viewOf(store, role === "consumer" ? row.changer : row.consumer);
	const hidden = other.name === null;
	return [
		{
			role,
			change: changeKey(store.salt, row.changer, row.changedFile, row.export),
			other,
			files: role === "changer" && hidden ? [] : Object.keys(row.files).sort(),
			export: hidden ? "" : row.export,
			before: hidden ? null : row.before,
			after: hidden ? null : row.after,
			state: row.state.kind,
			...(role === "consumer" && row.state.kind === "held" ? { request: row.state.request } : {}),
			told: role === "consumer" ? row.told : [],
			untold: role === "consumer" ? untoldOf(store, row) : [],
		},
	];
}

/** The conversations of the consumer that edited a file of crossing `row` and did not get the contract. */
function untoldOf(store: Store, row: CrossingRow): string[] {
	const claimed = store.sessions[row.consumer]?.files ?? {};
	const editors = Object.entries(row.files).flatMap(([file, how]) => {
		const conversation = how === "waits" ? claimed[file]?.conversation : undefined;
		return conversation === undefined || row.told.includes(conversation) ? [] : [conversation];
	});
	return [...new Set(editors)];
}
