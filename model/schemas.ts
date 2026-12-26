// The shapes the plugin stores and serves. Data only: every facet imports them.
//
// A crossing's state is one union (`CrossingState`): each state carries what it needs and nothing can disagree.
//
//   open ──hold──▶ held ──adopt──▶ adopting ──an edit of each file──▶ aligned
//    │              │ └──proceed──▶ proceeded
//    │              └──ask────▶ asked ──adopt / proceed──▶ adopting / proceeded
//    └──tell (gate in "tell" mode)──▶ adopting
//
//   A person can settle a crossing in every state: `settled`.
//
// There is one crossing for a changed export and a session that uses it, whatever the number of its files that do. A
// person's "proceed" keeps the crossing in view: it blocks "Ready to merge" until the change is gone or a person
// settles it.
//
// A state is about one contract. When the contract changes again, the crossing starts again at `open`, whatever its
// state was. `aligned` says that the consumer edited each of its files after it got the contract. It does not say that
// the code is correct: the plugin does not check that.

import {
	arr,
	bool,
	int,
	lit,
	map,
	nul,
	num,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";

/** How the gate acts on a crossing. */
export const GateMode = oneOf("tell", "ask", "off");
export type GateMode = Static<typeof GateMode>;

/** The agent tools, each with its switch. */
export const TOOL_NAMES = ["reach", "crossings", "rules", "brief"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** The settings of a project's Commons. */
export const Settings = obj({
	gate: GateMode,
	/** The branch or ref that sessions merge into; empty: the default branch of the repository. */
	base: str({ max: 200 }),
	/** Whether Private sessions join the Commons (off: they stay out). */
	privateSessions: bool(),
	tools: obj({ reach: bool(), crossings: bool(), rules: bool(), brief: bool() }),
});
export type Settings = Static<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = {
	gate: "tell",
	base: "",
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
	/** Since when the file is in the base as it is in the work tree; `null`: it is not merged yet. */
	landedAt: union([num(), nul()]),
});
export type Change = Static<typeof Change>;

/** The state of the last Fallow run of a repository root. */
export const RunStatus = union([
	obj({ kind: lit("idle") }),
	obj({ kind: lit("ok"), version: str(), complete: bool() }),
	obj({ kind: lit("no-fallow") }),
	obj({ kind: lit("unsupported"), version: str() }),
	obj({ kind: lit("not-repository") }),
	/** `message` has no text of the command: that can name the files of a Private session. */
	obj({ kind: lit("failed"), message: str() }),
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
	/**
	 * The commit that changes are measured from. It stays while a session works that began before the base moved on: a
	 * change that is merged already is still new to that session. `at`: since when. `null`: no run found it yet.
	 */
	from: union([obj({ commit: str(), at: num() }), nul()]),
	/** The branch that it merges into, as the last run found it; empty: not known yet. */
	base: str(),
	/** The newest commit of the base, and when a run saw it first. */
	tip: union([obj({ commit: str(), at: num() }), nul()]),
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
	/** When it last changed a file. */
	lastAt: num(),
});
export type SessionRow = Static<typeof SessionRow>;

export const CrossingState = union([
	obj({ kind: lit("open") }),
	/** `file`: the file of the call that waits. */
	obj({ kind: lit("held"), conversation: str(), request: str(), file: str() }),
	obj({ kind: lit("asked"), person: str(), request: str(), file: str() }),
	obj({ kind: lit("adopting"), by: str() }),
	obj({ kind: lit("aligned"), by: str(), at: num() }),
	obj({ kind: lit("proceeded"), by: str(), at: num() }),
	/** A person said that it is done. */
	obj({ kind: lit("settled"), at: num() }),
]);
export type CrossingState = Static<typeof CrossingState>;

/** What a person asked the owner of a change from a crossing card, and what the owner said. */
export const OwnerQuestion = obj({
	/** The request of the card. */
	card: str(),
	/** Who was asked; empty: not known, or the changer was Private. */
	person: str(),
	/** `null`: no answer. */
	reply: union([obj({ by: str(), says: oneOf("adopt", "proceed") }), nul()]),
});
export type OwnerQuestion = Static<typeof OwnerQuestion>;

/** What became of a consumer file since the consumer got the contract. `same`: the held call was sent again as it was. */
export const FileState = oneOf("waits", "edited", "same");
export type FileState = Static<typeof FileState>;

/** A crossing: session `changer` changed the contract of `export`; session `consumer` changes `files`, which use it. */
export const CrossingRow = obj({
	id: str(),
	changer: str(),
	consumer: str(),
	files: map(FileState),
	export: str(),
	changedFile: str(),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
	line: union([int(), nul()]),
	/** Whether the two sessions have a work tree each: the consumer then can't use the contract before the merge. */
	apart: bool(),
	/** Whether the change is in the base. */
	landed: bool(),
	/** The changer took the change back after the consumer had followed it: `before` and `after` are swapped. */
	undone: bool(),
	/** Some of the other files in the reach of the change, and how many there are. */
	others: arr(str()),
	othersCount: int({ min: 0 }),
	state: CrossingState,
	/** The last question to the owner. It stays when the crossing starts again: the card is still in the session. */
	question: union([OwnerQuestion, nul()]),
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
	/** The letters of the sessions that must merge before it, and whether they wait for it too. */
	after: arr(str()),
	together: bool(),
	/** When it last changed a file. */
	lastAt: num(),
	/** The exports that the session changed. */
	changed: arr(str()),
});
export type Strip = Static<typeof Strip>;

/**
 * The state of a crossing as people read it: no conversation, and no person, file or request of a Private session.
 * `request`: the card or the question that waits for an answer.
 */
export const CrossingStateView = union([
	obj({ kind: lit("open") }),
	obj({ kind: lit("held"), file: str(), request: str() }),
	/** `person`: who was asked; empty when nobody may read the name, or none is known. */
	obj({ kind: lit("asked"), person: str(), file: str(), request: str() }),
	obj({ kind: lit("adopting") }),
	obj({ kind: lit("aligned"), same: bool() }),
	obj({ kind: lit("proceeded") }),
	obj({ kind: lit("settled") }),
]);
export type CrossingStateView = Static<typeof CrossingStateView>;

/**
 * A crossing on the board. With a Private changer it has no export and no contract. With a Private consumer it has no
 * export, no contract and no path at all: the reach of the change is on the board, so each of them helps to find the
 * file of the consumer.
 */
export const CrossingView = obj({
	/** Names the crossing to the server. It is made with the store's salt, so it tells nothing. */
	id: str(),
	changer: SessionView,
	consumer: SessionView,
	/** The files of the consumer that use the export; none when it is Private. */
	files: arr(str()),
	export: str(),
	changedFile: union([str(), nul()]),
	line: union([int(), nul()]),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
	apart: bool(),
	landed: bool(),
	undone: bool(),
	/** Each session waits for the change of the other one. */
	together: bool(),
	others: arr(str()),
	othersCount: int({ min: 0 }),
	state: CrossingStateView,
	/** The last question to the owner; none with a Private consumer, and no names with a Private changer. */
	question: union([OwnerQuestion, nul()]),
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
	/** The branch that the sessions merge into, as the settings or the repository name it; empty: not known yet. */
	base: str(),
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
	/** Whether Fallow can read the changer's work tree. A change holds nothing when it can't any more. */
	supported: bool(),
	repository: str(),
	/** The key of the changer's work tree (`repositoryId`). */
	tree: str(),
	landed: bool(),
	undone: bool(),
	changer: SessionView,
	/** The person of the changer; `null`: not known, or the changer is Private. */
	owner: union([str(), nul()]),
	/** Empty for a Private changer (its `name` is `null`), as are the next four `null`. */
	export: str(),
	changedFile: union([str(), nul()]),
	before: union([str(), nul()]),
	/** `null`: the export is gone, or the changer is Private. */
	after: union([str(), nul()]),
	line: union([int(), nul()]),
	/** For an export that is gone: the names of new exports of the same file. */
	added: arr(str()),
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
	/** The files of the consumer; none when it is a Private other session. */
	files: arr(str()),
	export: str(),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
	state: oneOf("open", "held", "asked", "adopting", "aligned", "proceeded", "settled"),
	/** Only the consumer can check whether its card still exists after a restart. */
	request: opt(str()),
	/** The conversations of the session that got the contract. */
	told: arr(str()),
	/** The conversations that edited one of the files and did not get it. */
	untold: arr(str()),
});
export type IndexCrossing = Static<typeof IndexCrossing>;

export const GateIndex = obj({
	mode: GateMode,
	/** Whether Fallow can give contract changes in the work tree of the session, for its tools. */
	supported: bool(),
	/** The work trees of public sessions and of the session itself. `own`: the one of the session. `supported`: false when Fallow can't read it. */
	roots: arr(obj({ machine: str(), root: str(), repository: str(), tree: str(), own: bool(), supported: bool() })),
	own: arr(OwnChange),
	changes: arr(IndexChange),
	crossings: arr(IndexCrossing),
});
export type GateIndex = Static<typeof GateIndex>;
