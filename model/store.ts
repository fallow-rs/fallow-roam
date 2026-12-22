// The Commons' store changes, each a pure function from a store to the next one: claims from the tool hooks, Fallow's
// runs, and the crossings that follow from both. The server applies them in one write each.

import type { ContractChange } from "../fallow/contract-source.ts";
import { type CrossingEvent, step } from "./crossing.ts";
import { changeKey, contractKey } from "./keys.ts";
import { rootKey } from "./paths.ts";
import type { Change, CrossingRow, Person, Root, RunStatus, SessionRow, Store } from "./schemas.ts";

/** The most files a session's claim keeps. A claim past it keeps its newest files; the board shows the count. */
export const CLAIM_MAX = 2_000;

/** A file that a session's tool call changed, as the worker reports it, the path already relative to `root`. */
export type Claim = {
	readonly session: string;
	readonly name: string;
	readonly private: boolean;
	readonly person: Person | null;
	readonly conversation: string;
	readonly tool: string;
	readonly machine: string;
	readonly root: string;
	readonly repository: string;
	readonly file: string;
	/** What the call did (`callKey`). */
	readonly call: string;
	readonly at: number;
};

/** The letter of the n-th session: A to Z, then AA, AB, ... */
export function letterOf(n: number): string {
	let text = "";
	let i = n;
	do {
		text = String.fromCharCode(65 + (i % 26)) + text;
		i = Math.floor(i / 26) - 1;
	} while (i >= 0);
	return text;
}

/** The store with its salt: `random` when it has none yet. */
export function salted(store: Store, random: string): Store {
	return store.salt === "" ? { ...store, salt: random } : store;
}

/**
 * The store with `claim` recorded, the root marked dirty, and adopting crossings of that file aligned. A call that the
 * gate held before aligns nothing: the agent sent the same edit again.
 */
export function claim(store: Store, claim: Claim): Store {
	const key = rootKey(claim.machine, claim.root);
	const before = store.sessions[claim.session];
	let letters = store.letters;
	const letter = before?.letter ?? letterOf(letters++);
	// A session works in one repository at a time: in another one its claim starts again.
	const root: Root = store.roots[key] ?? newRoot(claim.machine, claim.root, claim.repository);
	const same = before !== undefined && repositoryOf(store, before.root) === repositoryKey(root);
	const files = {
		...(same ? before.files : {}),
		[claim.file]: { tool: claim.tool, at: claim.at, conversation: claim.conversation },
	};
	const session: SessionRow = {
		name: claim.name,
		private: claim.private,
		person: claim.person ?? before?.person ?? null,
		letter,
		root: key,
		files: capped(files),
	};
	const crossings = { ...store.crossings };
	for (const [id, row] of Object.entries(store.crossings))
		if (row.consumer === claim.session && row.file === claim.file && !row.calls.includes(claim.call))
			crossings[id] = { ...row, state: step(row.state, { kind: "edited", at: claim.at }) };
	return {
		...store,
		sessions: { ...store.sessions, [claim.session]: session },
		roots: { ...store.roots, [key]: { ...root, dirtySince: root.dirtySince ?? claim.at } },
		crossings,
		letters,
	};
}

function capped(files: SessionRow["files"]): SessionRow["files"] {
	const entries = Object.entries(files);
	if (entries.length <= CLAIM_MAX) return files;
	return Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, CLAIM_MAX));
}

/** The other files in the reach of a change that a crossing keeps by name. */
export const OTHERS_MAX = 5;

/** The key of a root's repository: its machine and its shared git folder. */
export function repositoryKey(root: Pick<Root, "machine" | "repository">): string {
	return `${root.machine}:${root.repository}`;
}

/** The repository of the root with key `root`; `undefined`: none known. */
function repositoryOf(store: Store, root: string | null): string | undefined {
	const row = root === null ? undefined : store.roots[root];
	return row === undefined ? undefined : repositoryKey(row);
}

export function newRoot(machine: string, root: string, repository: string): Root {
	return {
		machine,
		root,
		repository,
		status: { kind: "idle" },
		packages: [],
		changes: [],
		ranAt: null,
		runningSince: null,
		dirtySince: null,
	};
}

/** The store with a run of root `key` started at `at`. */
export function started(store: Store, key: string, at: number): Store {
	const root = store.roots[key];
	if (root === undefined) return store;
	return { ...store, roots: { ...store.roots, [key]: { ...root, runningSince: at } } };
}

/** What a run of a root found. */
export type RunOutcome =
	| {
			readonly kind: "delta";
			readonly version: string;
			readonly complete: boolean;
			readonly changes: readonly ContractChange[];
			readonly packages: readonly string[];
	  }
	| {
			readonly kind: "status";
			readonly status: Exclude<RunStatus, { kind: "ok" } | { kind: "idle" }>;
			/** The workspaces, when the run read them. */
			readonly packages?: readonly string[];
	  };

/**
 * The store after a run of root `key` that started at `startedAt` and ended at `at`. A good run replaces the changes
 * and finds the crossings again. A failed run keeps the last good changes, which then count as stale.
 */
export function ran(store: Store, key: string, outcome: RunOutcome, startedAt: number, at: number): Store {
	const root = store.roots[key];
	if (root === undefined) return store;
	// A claim during the run keeps the root dirty: the next run reads it.
	const dirtySince = root.dirtySince !== null && root.dirtySince > startedAt ? root.dirtySince : null;
	if (outcome.kind === "status") {
		const next: Root = {
			...root,
			status: outcome.status,
			packages: outcome.packages === undefined ? root.packages : [...outcome.packages],
			runningSince: null,
			ranAt: at,
			dirtySince: root.dirtySince,
		};
		// Without a contract delta no crossing can be known: the ones from a contract delta stay, marked stale.
		const crossings = Object.fromEntries(
			Object.entries(store.crossings).map(([id, row]) => [
				id,
				rootOfCrossing(store, row) === key ? { ...row, stale: true } : row,
			]),
		);
		return { ...store, roots: { ...store.roots, [key]: next }, crossings };
	}
	const next: Root = {
		...root,
		status: { kind: "ok", version: outcome.version, complete: outcome.complete },
		packages: [...outcome.packages],
		changes: outcome.changes.map((change) => ({
			...change,
			consumers: [...change.consumers],
			by: makerOf(store, key, root.changes, change, startedAt),
		})),
		runningSince: null,
		ranAt: at,
		dirtySince,
	};
	const withRoot: Store = { ...store, roots: { ...store.roots, [key]: next } };
	return { ...withRoot, crossings: crossingsOf(withRoot, at) };
}

function rootOfCrossing(store: Store, row: CrossingRow): string | null {
	return store.sessions[row.changer]?.root ?? null;
}

/**
 * The session that made `change` in root `key`. A change seen before keeps its maker: a later body edit of the same
 * file by another session makes no change. A new one is of the last session that edited the file before the run.
 */
function makerOf(
	store: Store,
	key: string,
	seen: readonly Change[],
	change: ContractChange,
	startedAt: number,
): string | null {
	const old = seen.find((one) => one.file === change.file && one.export === change.export);
	if (
		old?.by != null &&
		old.by in store.sessions &&
		old.status === change.status &&
		old.before === change.before &&
		old.after === change.after
	)
		return old.by;
	let best: { session: string; at: number } | undefined;
	for (const [session, row] of Object.entries(store.sessions)) {
		const at = row.root === key ? row.files[change.file]?.at : undefined;
		if (at !== undefined && at <= startedAt && (best === undefined || at > best.at)) best = { session, at };
	}
	return best?.session ?? null;
}

/** The changes that a session made. */
export function changesOf(store: Store, session: string): readonly Change[] {
	const row = store.sessions[session];
	const root = row?.root == null ? undefined : store.roots[row.root];
	return root?.changes.filter((change) => change.by === session) ?? [];
}

/** Whether `change` can break a consumer. An `incomplete` one never counts: Fallow cannot tell. */
export function breaking(change: Change): boolean {
	return change.status === "changed" || change.status === "removed";
}

/**
 * The id of the crossing of `changer`'s `change` with `consumer`'s `file`. Two files can each export the same name, so
 * the file of the change is a part of it.
 */
export function crossingId(
	changer: string,
	consumer: string,
	file: string,
	change: Pick<Change, "file" | "export">,
): string {
	return [changer, consumer, file, change.export, change.file].join("|");
}

/**
 * The crossings that the claims and the changes give now: a consumer session that claims a file in the reach of a
 * breaking change of another session. A crossing found earlier keeps its state; one whose change is gone goes, unless
 * it is aligned. A crossing the gate made (the consumer had not claimed the file yet) stays while its change is there.
 */
export function crossingsOf(store: Store, at: number): Store["crossings"] {
	const next: Record<string, CrossingRow> = {};
	const live = new Map<string, { changer: string; change: Change }>();
	for (const changer of Object.keys(store.sessions))
		for (const change of changesOf(store, changer).filter(breaking))
			live.set(`${changer}|${change.export}|${change.file}`, { changer, change });
	for (const { changer, change } of live.values())
		for (const [consumer, row] of Object.entries(store.sessions)) {
			if (consumer === changer) continue;
			// Two sessions can work in two work trees of one repository; two repositories never cross.
			const here = repositoryOf(store, row.root);
			if (here === undefined || here !== repositoryOf(store, store.sessions[changer]?.root ?? null)) continue;
			for (const file of change.consumers) {
				if (!(file in row.files)) continue;
				const id = crossingId(changer, consumer, file, change);
				next[id] = rowOf(store.crossings[id], { changer, consumer, file, change, at });
			}
		}
	for (const [id, row] of Object.entries(store.crossings)) {
		if (id in next) continue;
		const still = live.get(`${row.changer}|${row.export}|${row.changedFile}`);
		if (still !== undefined)
			next[id] = rowOf(row, {
				changer: row.changer,
				consumer: row.consumer,
				file: row.file,
				change: still.change,
				at,
			});
		else if (row.state.kind === "aligned") next[id] = row;
	}
	return next;
}

function rowOf(
	old: CrossingRow | undefined,
	{
		changer,
		consumer,
		file,
		change,
		at,
	}: { changer: string; consumer: string; file: string; change: Change; at: number },
): CrossingRow {
	const others = change.consumers.filter((other) => other !== file);
	// The contract changed again: what was decided, asked or told was about another contract, so the crossing starts
	// again. A card or a question that is still open answers for the old contract, and that answer finds no crossing.
	const again = old !== undefined && (old.before !== change.before || old.after !== change.after);
	const kept = again ? undefined : old;
	return {
		id: crossingId(changer, consumer, file, change),
		changer,
		consumer,
		file,
		export: change.export,
		changedFile: change.file,
		before: change.before,
		after: change.after,
		line: change.line,
		others: others.slice(0, OTHERS_MAX),
		othersCount: others.length,
		state: kept?.state ?? { kind: "open" },
		told: kept?.told ?? [],
		calls: kept?.calls ?? [],
		since: kept?.since ?? at,
		stale: false,
	};
}

/** Who a session is, as its worker reports it. */
export type SessionInfo = {
	readonly session: string;
	readonly name: string;
	readonly private: boolean;
	readonly person: Person | null;
	readonly machine: string;
	readonly root: string;
};

/** The store with `info`'s session known, with no claim yet if it is new. */
export function known(store: Store, info: SessionInfo): Store {
	const before = store.sessions[info.session];
	if (before !== undefined)
		return {
			...store,
			sessions: {
				...store.sessions,
				[info.session]: { ...before, name: info.name, private: info.private, person: info.person ?? before.person },
			},
		};
	const row: SessionRow = {
		name: info.name,
		private: info.private,
		person: info.person,
		letter: letterOf(store.letters),
		root: rootKey(info.machine, info.root),
		files: {},
	};
	return { ...store, sessions: { ...store.sessions, [info.session]: row }, letters: store.letters + 1 };
}

/**
 * The crossing that the gate found for a call of session `consumer` on `file`, made if it is new (the consumer has not
 * claimed the file yet). `undefined` when the change is gone, or gives another contract than the gate saw.
 */
export function ensureCrossing(
	store: Store,
	args: {
		readonly changer: string;
		readonly consumer: SessionInfo;
		readonly file: string;
		/** The key of the change (`changeKey`), and of the contract that the gate saw (`contractKey`). */
		readonly change: string;
		readonly contract: string;
	},
	at: number,
): { readonly store: Store; readonly row: CrossingRow | undefined } {
	const keyOf = (file: string, exported: string) => changeKey(store.salt, args.changer, file, exported);
	const existing = Object.values(store.crossings).find(
		(row) =>
			row.changer === args.changer &&
			row.consumer === args.consumer.session &&
			row.file === args.file &&
			keyOf(row.changedFile, row.export) === args.change,
	);
	const seen = (change: Pick<Change, "file" | "export" | "before" | "after">) =>
		contractKey(store.salt, args.changer, change) === args.contract;
	if (existing !== undefined) {
		const { changedFile: file, export: exported, before, after } = existing;
		return { store, row: seen({ file, export: exported, before, after }) ? existing : undefined };
	}
	const here = store.roots[rootKey(args.consumer.machine, args.consumer.root)];
	if (here === undefined || repositoryKey(here) !== repositoryOf(store, store.sessions[args.changer]?.root ?? null))
		return { store, row: undefined };
	const change = changesOf(store, args.changer).find(
		(one) => breaking(one) && keyOf(one.file, one.export) === args.change && one.consumers.includes(args.file),
	);
	if (change === undefined || !seen(change)) return { store, row: undefined };
	const id = crossingId(args.changer, args.consumer.session, args.file, change);
	const withConsumer = known(store, args.consumer);
	const row = rowOf(undefined, {
		changer: args.changer,
		consumer: args.consumer.session,
		file: args.file,
		change,
		at,
	});
	return { store: { ...withConsumer, crossings: { ...withConsumer.crossings, [id]: row } }, row };
}

/** The held call that a gate event is about. */
export type HeldCall = {
	/** What the call does (`callKey`). */
	readonly call: string;
	/** The conversation, when the gate told it the contract: the gate then holds no more calls of it for the crossing. */
	readonly told?: string;
};

/** The store with `event` applied to crossing `id`, and the held call of the event kept. */
export function crossingEvent(store: Store, id: string, event: CrossingEvent, held?: HeldCall): Store {
	const row = store.crossings[id];
	if (row === undefined) return store;
	return withRow(store, { ...marked(row, held), state: step(row.state, event) });
}

/** The store with the conversation and the call of `held` known to crossing `id`, in the state that it has. */
export function markTold(store: Store, id: string, held: HeldCall): Store {
	const row = store.crossings[id];
	return row === undefined ? store : withRow(store, marked(row, held));
}

/** The store as if the gate had not told `held`: its answer came too late, and the call passed. */
export function untold(store: Store, id: string, held: HeldCall): Store {
	const row = store.crossings[id];
	if (row === undefined) return store;
	const told = row.told.filter((one) => one !== held.told);
	return withRow(store, {
		...row,
		// Another conversation can know the contract already: then the crossing keeps its state.
		state: told.length === 0 ? step(row.state, { kind: "passed" }) : row.state,
		told,
		calls: row.calls.filter((one) => one !== held.call),
	});
}

function marked(row: CrossingRow, held: HeldCall | undefined): CrossingRow {
	if (held === undefined) return row;
	return {
		...row,
		told: held.told === undefined ? row.told : added(row.told, held.told),
		calls: added(row.calls, held.call),
	};
}

const added = (list: string[], one: string): string[] => (list.includes(one) ? list : [...list, one]);

const withRow = (store: Store, row: CrossingRow): Store => ({
	...store,
	crossings: { ...store.crossings, [row.id]: row },
});

/** The store without its Private sessions (the settings no longer let them join). */
export function forgetPrivate(store: Store): Store {
	let next = store;
	for (const [session, row] of Object.entries(store.sessions)) if (row.private) next = forget(next, session);
	return next;
}

/** The store with session `session` and its crossings gone (the session was archived or removed). */
export function forget(store: Store, session: string): Store {
	if (!(session in store.sessions)) return store;
	const { [session]: _gone, ...sessions } = store.sessions;
	const crossings = Object.fromEntries(
		Object.entries(store.crossings).filter(([, row]) => row.changer !== session && row.consumer !== session),
	);
	return { ...store, sessions, crossings };
}
