// The shapes the plugin stores and serves. Data only: every facet imports them.
//
// A crossing's state is one union (`CrossingState`): each state carries what it needs and nothing can disagree.
//
//   open ──hold──▶ held ──adopt──▶ adopting ──another edit of the file──▶ aligned
//    │              │ └──proceed──▶ proceeded
//    │              └──ask────▶ asked ──adopt / proceed──▶ adopting / proceeded
//    └──tell (gate in "tell" mode)──▶ adopting
//
// A person's "proceed" keeps the crossing in view: it blocks "Clear to land" until the change is gone.
//
// A state is about one contract. When the contract changes again, the crossing starts again at `open`, whatever its
// state was. `aligned` says that the consumer changed the file after it got the contract, with another call than the
// held one. It does not say that the code is correct: the plugin does not check that.

import { arr, bool, int, lit, map, nul, num, obj, oneOf, type Static, str, union } from "@earendil-works/pi-roam/v1";

/** How the gate acts on a crossing. */
export const GateMode = oneOf("tell", "ask", "off");
export type GateMode = Static<typeof GateMode>;

/** The agent tools, each with its switch. */
export const TOOL_NAMES = ["reach", "crossings", "rules", "brief"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** The settings of a project's Commons. */
export const Settings = obj({
	gate: GateMode,
	/** The branch or ref that claims are measured against. */
	base: str({ min: 1, max: 200 }),
	/** Whether Private sessions join the Commons (off: they stay out). */
	privateSessions: bool(),
	tools: obj({ reach: bool(), crossings: bool(), rules: bool(), brief: bool() }),
});
export type Settings = Static<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = {
	gate: "tell",
	base: "main",
	privateSessions: false,
	tools: { reach: true, crossings: true, rules: true, brief: true },
};

/** One export whose contract changed (the adapter's `ContractChange`, stored). */
export const Change = obj({
	file: str(),
	export: str(),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
	line: union([int(), nul()]),
	consumers: arr(str()),
	status: oneOf("changed", "added", "removed", "incomplete"),
	/** Why Fallow cannot tell (`incomplete`); else `null`. */
	reason: union([str(), nul()]),
	/** The session that made it: the last one to edit the file before the change was seen. `null`: none did. */
	by: union([str(), nul()]),
});
export type Change = Static<typeof Change>;

/** The state of the last Fallow run of a repository root. */
export const RunStatus = union([
	obj({ kind: lit("idle") }),
	obj({ kind: lit("ok"), version: str(), complete: bool() }),
	obj({ kind: lit("no-fallow") }),
	obj({ kind: lit("unsupported"), version: str() }),
	obj({ kind: lit("not-repository") }),
	obj({ kind: lit("failed"), message: str(), output: str() }),
]);
export type RunStatus = Static<typeof RunStatus>;

/** A repository root on a machine, and what Fallow said about it last. */
export const Root = obj({
	machine: str(),
	root: str(),
	/** The git folder that all work trees of the repository share: two roots with the same one are one repository. */
	repository: str(),
	status: RunStatus,
	/** The workspaces (packages) of the project, relative to the root. */
	packages: arr(str()),
	/** The contract changes of the last good run. */
	changes: arr(Change),
	/** When the last run ended (ms since the epoch); `null`: none yet. */
	ranAt: union([num(), nul()]),
	/** Since when a run waits or goes on; `null`: none. */
	runningSince: union([num(), nul()]),
	/** The first claim after the last run; `null`: the reach is current. */
	dirtySince: union([num(), nul()]),
});
export type Root = Static<typeof Root>;

/** A person who works in a session (the author of its latest input). */
export const Person = obj({ person: str(), name: str() });
export type Person = Static<typeof Person>;

/** A file that a session changed through the tools. */
export const ClaimedFile = obj({ tool: str(), at: num(), conversation: str() });

/** A session in the Commons: its name and its claim. */
export const SessionRow = obj({
	name: str(),
	private: bool(),
	person: union([Person, nul()]),
	/** A, B, C, ...: given in the order sessions first claim a file. */
	letter: str(),
	/** The root key (`machine:root`) of its claims; `null`: none known yet. */
	root: union([str(), nul()]),
	files: map(ClaimedFile),
});
export type SessionRow = Static<typeof SessionRow>;

export const CrossingState = union([
	obj({ kind: lit("open") }),
	obj({ kind: lit("held"), conversation: str(), request: str() }),
	obj({ kind: lit("asked"), person: str(), request: str() }),
	obj({ kind: lit("adopting"), by: str() }),
	obj({ kind: lit("aligned"), by: str(), at: num() }),
	obj({ kind: lit("proceeded"), by: str(), at: num() }),
]);
export type CrossingState = Static<typeof CrossingState>;

/** A crossing: session `changer` changed the contract of `export`; session `consumer` changes `file`, which uses it. */
export const CrossingRow = obj({
	id: str(),
	changer: str(),
	consumer: str(),
	file: str(),
	export: str(),
	changedFile: str(),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
	line: union([int(), nul()]),
	/** Some of the other files in the reach of the change, and how many there are. */
	others: arr(str()),
	othersCount: int({ min: 0 }),
	state: CrossingState,
	/** The conversations of the consumer that the gate told already: it tells each one time. */
	told: arr(str()),
	/** The calls that the gate held (`callKey`): the same call again is no answer to the contract. */
	calls: arr(str()),
	since: num(),
	/** Found on a reach that is older than the last claim. */
	stale: bool(),
});
export type CrossingRow = Static<typeof CrossingRow>;

/** All that a project's Commons keeps. */
export const Store = obj({
	sessions: map(SessionRow),
	roots: map(Root),
	crossings: map(CrossingRow),
	/** The number of letters given so far. */
	letters: int({ min: 0 }),
	/** Random, given at the first write: the keys that workers get depend on it. It never leaves the server. */
	salt: str(),
});
export type Store = Static<typeof Store>;

export const EMPTY_STORE: Store = { sessions: {}, roots: {}, crossings: {}, letters: 0, salt: "" };

// What people read: the board.

/** A session on the board, as one reader may see it. */
export const SessionView = obj({
	session: str(),
	letter: str(),
	/** `null` for a Private session: the reader sees "a private session". */
	name: union([str(), nul()]),
	person: union([str(), nul()]),
});
export type SessionView = Static<typeof SessionView>;

/** A cell of a strip: the session claims files in the package, or its reach is there, or neither. */
export const Cell = oneOf("claim", "reach", "none");
export type Cell = Static<typeof Cell>;

export const Strip = obj({
	who: SessionView,
	/** The claim and reach paths; empty for a Private session. */
	claim: arr(str()),
	reach: arr(str()),
	claimCount: int({ min: 0 }),
	reachCount: int({ min: 0 }),
	cells: arr(Cell),
	/** The packages (indexes into `packages`) where a crossing is. */
	crossingCells: arr(int({ min: 0 })),
	bay: oneOf("crossing", "working", "clear"),
	/** Its place in the landing order (1, 2, ...); `null`: none. */
	order: union([int({ min: 1 }), nul()]),
	/** The exports that the session changed. */
	changed: arr(str()),
});
export type Strip = Static<typeof Strip>;

/** The state of a crossing as people read it: no request, no conversation, and no person of a Private session. */
export const CrossingStateView = union([
	obj({ kind: lit("open") }),
	obj({ kind: lit("held") }),
	/** `person`: who was asked; empty when nobody may read the name, or none is known. */
	obj({ kind: lit("asked"), person: str() }),
	obj({ kind: lit("adopting") }),
	obj({ kind: lit("aligned") }),
	obj({ kind: lit("proceeded") }),
]);
export type CrossingStateView = Static<typeof CrossingStateView>;

/**
 * A crossing on the board. With a Private changer it has no export and no contract. With a Private consumer it has no
 * export, no contract and no path at all: the reach of the change is on the board, so each of them helps to find the
 * file of the consumer.
 */
export const CrossingView = obj({
	/** Its place among the crossings of the same two sessions. It holds no path, also not as a hash. */
	id: str(),
	changer: SessionView,
	consumer: SessionView,
	file: union([str(), nul()]),
	export: str(),
	changedFile: union([str(), nul()]),
	line: union([int(), nul()]),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
	others: arr(str()),
	othersCount: int({ min: 0 }),
	state: CrossingStateView,
	since: num(),
	stale: bool(),
});
export type CrossingView = Static<typeof CrossingView>;

/** The state of the board's head. */
export const BoardStatus = obj({
	run: RunStatus,
	ranAt: union([num(), nul()]),
	running: bool(),
	dirtySince: union([num(), nul()]),
});
export type BoardStatus = Static<typeof BoardStatus>;

/** A change that Fallow cannot tell: shown quietly, it never holds an edit. */
export const Unclear = obj({ file: str(), export: str(), reason: union([str(), nul()]) });
export type Unclear = Static<typeof Unclear>;

export const Board = obj({
	status: BoardStatus,
	gate: GateMode,
	packages: arr(str()),
	strips: arr(Strip),
	crossings: arr(CrossingView),
	unclear: arr(Unclear),
	unclearCount: int({ min: 0 }),
});
export type Board = Static<typeof Board>;

// What the worker of one session reads: the index, made for that session. A lookup is one pass over the changes of the
// call's repository.

/** One breaking change of another session: an edit of a file in `consumers` crosses it. */
export const IndexChange = obj({
	/** Names the change to the server (`changeKey`). It stays when the contract changes again. */
	key: str(),
	/** Names the contract that the change gives now (`contractKey`): a decision counts for this contract only. */
	contract: str(),
	/** Whether the last run of Fallow in the changer's work tree was good. A change from an older run holds nothing. */
	supported: bool(),
	repository: str(),
	changer: SessionView,
	/** Empty for a Private changer (its `name` is `null`), as are the next four `null`. */
	export: str(),
	changedFile: union([str(), nul()]),
	before: union([str(), nul()]),
	/** `null`: the export is gone, or the changer is Private. */
	after: union([str(), nul()]),
	line: union([int(), nul()]),
	/** The consumer files; for a Private changer their keys (`fileKey`). */
	consumers: arr(str()),
});
export type IndexChange = Static<typeof IndexChange>;

/** One breaking change of the session itself, for its `reach` tool. */
export const OwnChange = obj({
	export: str(),
	file: str(),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
	consumers: arr(str()),
});

/** One crossing of the session itself. A Private other side has no name, and the crossing then has none of its values. */
export const IndexCrossing = obj({
	role: oneOf("consumer", "changer"),
	/** The key of the change. */
	change: str(),
	other: SessionView,
	/** The consumer file; `null` when it is of a Private other session. */
	file: union([str(), nul()]),
	export: str(),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
	state: oneOf("open", "held", "asked", "adopting", "aligned", "proceeded"),
	/** The conversations of the session that the gate told already. */
	told: arr(str()),
});
export type IndexCrossing = Static<typeof IndexCrossing>;

export const GateIndex = obj({
	mode: GateMode,
	/** Whether Fallow can give contract changes in the work tree of the session, for its tools. */
	supported: bool(),
	/** The work trees of public sessions and of the session itself. `supported`: false after a run with no result. */
	roots: arr(obj({ machine: str(), root: str(), repository: str(), supported: bool() })),
	own: arr(OwnChange),
	changes: arr(IndexChange),
	crossings: arr(IndexCrossing),
});
export type GateIndex = Static<typeof GateIndex>;
