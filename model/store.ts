// The Commons' store changes, each a pure function from a store to the next one: claims from the tool hooks, Fallow's
// runs, and the crossings that follow from both. The server applies them in one write each.

import type { ContractChange } from "../fallow/contract-source.ts";
import { type CrossingEvent, step, unsettled } from "./crossing.ts";
import { changeKey, contractKey } from "./keys.ts";
import { rootKey } from "./paths.ts";
import type {
	Change,
	CrossingRow,
	CrossingState,
	FileState,
	Person,
	Root,
	RunStatus,
	SessionRow,
	Store,
} from "./schemas.ts";

/** The most files a session's claim keeps. A claim past it keeps its newest files; the board shows the count. */
export const CLAIM_MAX = 2_000;

/** After this time with no edit, a session no longer keeps an older commit as the one that changes are measured from. */
export const ACTIVE_MS = 12 * 60 * 60_000;

/** The longest time that the commit stays behind the base. */
export const BEHIND_MS = 3 * 24 * 60 * 60_000;

/** A session with no edit for this long leaves the Commons. */
export const FORGET_MS = 14 * 24 * 60 * 60_000;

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

/** When a session began: its id holds the time. 0 for an id that does not. */
export function startOf(session: string): number {
	return /^[0-9a-f]{8}-[0-9a-f]{4}-7/.test(session) ? Number.parseInt(session.slice(0, 13).replace("-", ""), 16) : 0;
}

/** The store with `claim` recorded, the root marked dirty, and the crossings of that file one step further. */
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
		lastAt: claim.at,
	};
	// The run that goes on started before this edit, so its end must not take the mark away.
	const dirtySince = root.runningSince === null ? (root.dirtySince ?? claim.at) : claim.at;
	const crossings = { ...store.crossings };
	for (const [id, row] of Object.entries(store.crossings))
		if (row.consumer === claim.session) crossings[id] = edited(store, row, claim);
	return {
		...store,
		sessions: { ...store.sessions, [claim.session]: session },
		roots: { ...store.roots, [key]: { ...root, dirtySince } },
		crossings,
		letters,
	};
}

/**
 * Crossing `row` after the consumer edited a file. Only an edit of a conversation that got the contract follows it: a
 * subagent that was told nothing does not. In a work tree of its own the consumer can't follow it before the merge.
 */
function edited(store: Store, row: CrossingRow, { file, conversation, call, at }: Claim): CrossingRow {
	if (!(file in row.files) && !changeOf(store, row)?.consumers.includes(file)) return row;
	const follows = row.told.includes(conversation) && (!row.apart || row.landed);
	const how: FileState = !follows ? "waits" : row.calls.includes(call) ? "same" : "edited";
	return withFiles(row, { ...row.files, [file]: how }, at);
}

/** `row` with `files`: aligned once the consumer edited each of them, and not aligned any more when one waits. */
function withFiles(row: CrossingRow, files: CrossingRow["files"], at: number): CrossingRow {
	const waits = Object.values(files).includes("waits");
	const state =
		waits && row.state.kind === "aligned"
			? ({ kind: "adopting", by: row.state.by } as const)
			: waits
				? row.state
				: step(row.state, { kind: "edited", at });
	return { ...row, files, state };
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
		from: null,
		base: "",
		tip: null,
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

/** What git says about a work tree and the base it merges into. */
export type GitView = {
	/** The newest commit of the base. */
	readonly tip: string;
	/** The commit where the work tree left the base. */
	readonly fork: string;
	/** The files that are not in the base as they are in the work tree. */
	readonly pending: readonly string[];
	/** Whether the commit that changes were measured from is still in the history of the work tree. */
	readonly fromHolds: boolean;
};

/**
 * The commit that the changes of root `key` are measured from. It is where the work tree left the base, but it stays
 * behind while a session works that began before the base moved on: a change that is merged is still new to that session.
 */
export function measuredFrom(store: Store, key: string, git: GitView, at: number): Pick<Root, "from" | "tip"> {
	const root = store.roots[key];
	const tip =
		root?.tip?.commit === git.tip
			? root.tip
			: { commit: git.tip, at: root === undefined || root.tip === null ? 0 : at };
	const from = root?.from ?? null;
	const fresh = { from: { commit: git.fork, at }, tip };
	if (root === undefined || from === null || !git.fromHolds || at - from.at > BEHIND_MS) return fresh;
	if (from.commit === git.fork) return { from, tip };
	const older = Object.entries(store.sessions).some(
		([session, row]) =>
			repositoryOf(store, row.root) === repositoryKey(root) &&
			at - row.lastAt < ACTIVE_MS &&
			startOf(session) < tip.at,
	);
	return older ? { from, tip } : fresh;
}

/** What a run of a root found. */
export type RunOutcome =
	| {
			readonly kind: "delta";
			readonly version: string;
			readonly complete: boolean;
			readonly changes: readonly ContractChange[];
			readonly packages: readonly string[];
			/** The branch that the work tree merges into. */
			readonly base?: string;
			/** What the changes were measured from. */
			readonly measured?: Pick<Root, "from" | "tip">;
			/** The files that are not in the base yet; left out: not known, so all of them. */
			readonly pending?: readonly string[];
			/** Who of the sessions that edited its file made a new change, by what they wrote. */
			readonly maker?: (change: ContractChange, sessions: readonly string[]) => string | undefined;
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
	const { pending, measured } = outcome;
	const next: Root = {
		...root,
		status: { kind: "ok", version: outcome.version, complete: outcome.complete },
		packages: [...outcome.packages],
		changes: outcome.changes.map((change) => {
			const old = root.changes.find((one) => one.file === change.file && one.export === change.export);
			return {
				...change,
				consumers: [...change.consumers],
				by: makerOf(store, key, old, change, startedAt, outcome.maker),
				landedAt: pending === undefined || pending.includes(change.file) ? null : (old?.landedAt ?? at),
			};
		}),
		from: measured?.from ?? root.from,
		base: outcome.base ?? root.base,
		tip: measured?.tip ?? root.tip,
		runningSince: null,
		ranAt: at,
		dirtySince,
	};
	const withRoot: Store = { ...store, roots: { ...store.roots, [key]: next } };
	const kept = pending === undefined ? withRoot : merged(withRoot, key, new Set(pending), startedAt);
	// Measured from another commit, a change that is not there any more was not taken back.
	const comparable = root.from === null || root.from.commit === next.from?.commit;
	const undone = comparable ? takenBack(store, root.changes, kept, key, at) : {};
	return tidy({ ...kept, crossings: { ...crossingsOf(kept, at), ...undone } }, at);
}

/** The store with the claims of root `key` that are in the base now gone: those files are no work in progress. */
function merged(store: Store, key: string, pending: ReadonlySet<string>, startedAt: number): Store {
	const sessions = Object.fromEntries(
		Object.entries(store.sessions).map(([session, row]) => [
			session,
			row.root !== key
				? row
				: {
						...row,
						files: Object.fromEntries(
							Object.entries(row.files).filter(([file, { at }]) => pending.has(file) || at > startedAt),
						),
					},
		]),
	);
	return { ...store, sessions };
}

/**
 * The crossings whose change was taken back after the consumer had followed it: the consumer now uses a contract that
 * is not there. Each one starts again, with the two sides swapped.
 */
function takenBack(before: Store, changes: readonly Change[], now: Store, key: string, at: number): Store["crossings"] {
	const gone = changes.filter(
		(old) =>
			old.landedAt === null &&
			breaking(old) &&
			!now.roots[key]?.changes.some((one) => one.file === old.file && one.export === old.export),
	);
	return Object.fromEntries(
		Object.entries(before.crossings).flatMap(([id, row]) => {
			const followed = Object.values(row.files).some((how) => how !== "waits");
			if (row.undone || row.apart || !followed || rootOfCrossing(before, row) !== key) return [];
			if (!gone.some((one) => one.file === row.changedFile && one.export === row.export)) return [];
			const files = Object.fromEntries(Object.keys(row.files).map((file) => [file, "waits" as const]));
			const { before: old, after } = row;
			return [
				[
					id,
					{
						...row,
						before: after,
						after: old,
						undone: true,
						files,
						told: [],
						calls: [],
						state: { kind: "open" as const },
						since: at,
						stale: false,
					},
				],
			];
		}),
	);
}

/** The store with no session, root or crossing that nobody needs any more. */
function tidy(store: Store, at: number): Store {
	let next = store;
	for (const [session, row] of Object.entries(store.sessions)) {
		const idle = at - row.lastAt;
		const tied =
			Object.keys(row.files).length > 0 ||
			changesOf(store, session).length > 0 ||
			Object.values(store.crossings).some((one) => one.changer === session || one.consumer === session);
		if (idle > FORGET_MS || (idle > ACTIVE_MS && !tied)) next = forget(next, session);
	}
	const used = new Set(Object.values(next.sessions).map((row) => row.root));
	// A session can know a root from a visit or a brief, before its first edit there.
	const fresh = (root: Root) =>
		root.status.kind !== "not-repository" && (root.ranAt === null || at - root.ranAt < ACTIVE_MS);
	const roots = Object.fromEntries(Object.entries(next.roots).filter(([key, root]) => used.has(key) || fresh(root)));
	return { ...next, roots };
}

function rootOfCrossing(store: Store, row: CrossingRow): string | null {
	return store.sessions[row.changer]?.root ?? null;
}

/** Whether the changes of session `changer` are from an earlier run: the last run of its root did not succeed. */
function isStale(store: Store, changer: string): boolean {
	const status = store.roots[store.sessions[changer]?.root ?? ""]?.status.kind ?? "idle";
	return status !== "ok" && status !== "idle";
}

/**
 * The session that made `change` in root `key`. A change seen before keeps its maker: a later body edit of the same
 * file by another session makes no change. A new one is of a session that edited the file before the run: the one that
 * wrote it, as far as `maker` can tell, else the last one.
 */
function makerOf(
	store: Store,
	key: string,
	old: Change | undefined,
	change: ContractChange,
	startedAt: number,
	maker: Extract<RunOutcome, { kind: "delta" }>["maker"],
): string | null {
	if (
		old?.by != null &&
		old.by in store.sessions &&
		old.status === change.status &&
		old.before === change.before &&
		old.after === change.after
	)
		return old.by;
	const editors = Object.entries(store.sessions)
		.flatMap(([session, row]) => {
			const at = row.root === key ? row.files[change.file]?.at : undefined;
			return at !== undefined && at <= startedAt ? [{ session, at }] : [];
		})
		.sort((a, b) => b.at - a.at)
		.map(({ session }) => session);
	return (editors.length > 1 ? maker?.(change, editors) : undefined) ?? editors[0] ?? null;
}

/** The changes that a session made. */
export function changesOf(store: Store, session: string): readonly Change[] {
	const row = store.sessions[session];
	const root = row?.root == null ? undefined : store.roots[row.root];
	return root?.changes.filter((change) => change.by === session) ?? [];
}

/** The change of crossing `row`, while it is there. */
function changeOf(store: Store, row: CrossingRow): Change | undefined {
	return changesOf(store, row.changer).find((one) => one.file === row.changedFile && one.export === row.export);
}

/** Whether `change` can break a consumer. An `incomplete` one never counts: Fallow cannot tell. */
export function breaking(change: Pick<Change, "status">): boolean {
	return change.status === "changed" || change.status === "removed";
}

/** Whether `change` is new to `session`: one that was in the base when the session began is not. */
export function newTo(session: string, change: Pick<Change, "landedAt">): boolean {
	return change.landedAt === null || startOf(session) < change.landedAt;
}

/**
 * The id of the crossing of `changer`'s `change` with session `consumer`. Two files can each export the same name, so
 * the file of the change is a part of it.
 */
export function crossingId(changer: string, consumer: string, change: Pick<Change, "file" | "export">): string {
	return [changer, consumer, change.export, change.file].join("|");
}

/**
 * The crossings that the claims and the changes give now: a consumer session that edits files in the reach of a
 * breaking change of another session. A crossing found earlier keeps its state; one whose change is gone goes. A
 * crossing the gate made (the consumer had not claimed the file yet) stays while its change is there.
 */
export function crossingsOf(store: Store, at: number): Store["crossings"] {
	const next: Record<string, CrossingRow> = {};
	for (const changer of Object.keys(store.sessions))
		for (const change of changesOf(store, changer).filter(breaking))
			for (const [consumer, row] of Object.entries(store.sessions)) {
				if (consumer === changer) continue;
				// Two sessions can work in two work trees of one repository; two repositories never cross.
				const here = repositoryOf(store, row.root);
				if (here === undefined || here !== repositoryOf(store, store.sessions[changer]?.root ?? null)) continue;
				const id = crossingId(changer, consumer, change);
				const old = store.crossings[id];
				if (old === undefined && !newTo(consumer, change)) continue;
				const files = change.consumers.filter((file) => file in row.files || file in (old?.files ?? {}));
				if (files.length === 0 || (old !== undefined && over(old, change, row))) continue;
				next[id] = rowOf(old, { store, changer, consumer, files, change, at });
			}
	// The contract that a consumer followed and that was taken back: it stays until the consumer or a person is done.
	for (const [id, row] of Object.entries(store.crossings))
		if (row.undone && !(id in next) && unsettled(row.state))
			next[id] = { ...row, stale: isStale(store, row.changer) };
	return next;
}

/** Whether both sides of a crossing are merged, and nothing waits for an answer. */
function over(row: CrossingRow, change: Change, consumer: SessionRow): boolean {
	if (change.landedAt === null || Object.keys(row.files).some((file) => file in consumer.files)) return false;
	return !unsettled(row.state) || row.state.kind === "proceeded";
}

function rowOf(
	old: CrossingRow | undefined,
	{
		store,
		changer,
		consumer,
		files,
		change,
		at,
	}: {
		store: Store;
		changer: string;
		consumer: string;
		files: readonly string[];
		change: Change;
		at: number;
	},
): CrossingRow {
	const others = change.consumers.filter((other) => !files.includes(other));
	const apart = store.sessions[changer]?.root !== store.sessions[consumer]?.root;
	const landed = change.landedAt !== null;
	// The contract changed again: what was decided, asked or told was about another contract, so the crossing starts
	// again. A card or a question that is still open answers for the old contract, and that answer finds no crossing.
	const other = old !== undefined && (old.before !== change.before || old.after !== change.after);
	// The change is merged: the consumer in a work tree of its own could not follow it until now.
	const merges = old?.apart && landed && !old.landed && old.state.kind !== "settled";
	const kept = other || merges ? undefined : old;
	const row: CrossingRow = {
		id: crossingId(changer, consumer, change),
		changer,
		consumer,
		files: Object.fromEntries(files.map((file) => [file, kept?.files[file] ?? "waits"])),
		export: change.export,
		changedFile: change.file,
		before: change.before,
		after: change.after,
		line: change.line,
		apart,
		landed,
		undone: false,
		others: others.slice(0, OTHERS_MAX),
		othersCount: others.length,
		state: kept?.state ?? { kind: "open" },
		question: old?.question ?? null,
		told: kept?.told ?? [],
		calls: kept?.calls ?? [],
		since: kept?.since ?? at,
		stale: isStale(store, changer),
	};
	return withFiles(row, row.files, at);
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
export function known(store: Store, info: SessionInfo, at: number): Store {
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
		lastAt: at,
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
			keyOf(row.changedFile, row.export) === args.change,
	);
	const seen = (change: Pick<Change, "file" | "export" | "before" | "after">) =>
		contractKey(store.salt, args.changer, change) === args.contract;
	if (existing !== undefined) {
		const { changedFile: file, export: exported, before, after } = existing;
		if (!seen({ file, export: exported, before, after })) return { store, row: undefined };
		if (args.file in existing.files) return { store, row: existing };
		const row = withFiles(existing, { ...existing.files, [args.file]: "waits" }, at);
		return { store: withRow(store, row), row };
	}
	const here = store.roots[rootKey(args.consumer.machine, args.consumer.root)];
	if (here === undefined || repositoryKey(here) !== repositoryOf(store, store.sessions[args.changer]?.root ?? null))
		return { store, row: undefined };
	const change = changesOf(store, args.changer).find(
		(one) => breaking(one) && keyOf(one.file, one.export) === args.change && one.consumers.includes(args.file),
	);
	if (change === undefined || !seen(change)) return { store, row: undefined };
	const next = known(store, args.consumer, at);
	const row = rowOf(undefined, {
		store: next,
		changer: args.changer,
		consumer: args.consumer.session,
		files: [args.file],
		change,
		at,
	});
	return { store: withRow(next, row), row };
}

/** The held call that a gate event is about. */
export type HeldCall = {
	/** What the call does (`callKey`). */
	readonly call: string;
	/** The conversation, when it got the contract: the gate then holds no more calls of it for the crossing. */
	readonly told?: string;
};

/** The store with `event` applied to crossing `id`, and the held call of the event kept. */
export function crossingEvent(store: Store, id: string, event: CrossingEvent, held?: HeldCall): Store {
	const row = store.crossings[id];
	if (row === undefined) return store;
	const state = step(row.state, event);
	return withRow(store, { ...marked(row, held), state, question: questionAfter(row, state, event) });
}

/** The question to the owner after `event` brought the crossing `row` to `state`. */
function questionAfter(row: CrossingRow, state: CrossingState, event: CrossingEvent): CrossingRow["question"] {
	if (state === row.state) return row.question;
	if (state.kind === "asked" && row.state.kind === "held")
		return { card: row.state.request, person: state.person, reply: null };
	if (event.kind === "reply" && row.question !== null)
		return { ...row.question, reply: { by: event.by, says: event.reply } };
	return row.question;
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
	const calls = row.calls.filter((one) => one !== held.call);
	// Another call that was told in time still counts, for its conversation and for the state.
	const told = calls.length > 0 ? row.told : row.told.filter((one) => one !== held.told);
	return withRow(store, {
		...row,
		state: told.length === 0 ? step(row.state, { kind: "passed" }) : row.state,
		told,
		calls,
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
