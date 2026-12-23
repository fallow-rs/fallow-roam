// The Commons of a project: one configuration thing per place (`override`), made by a person. The sessions below it
// hold it as agents: its part installs the gate and the agent tools there, and their workers report each file their
// tools change. People read the board; the agents' gate reads the index. Both are made from one store on the server.
//
// Data only: every facet imports it.

import {
	arr,
	bool,
	editor,
	int,
	lit,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	participant,
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { Board, GateIndex, GateMode, Person, Settings, TOOL_NAMES } from "./model/schemas.ts";
import { commonsPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** An agent tool's switch. */
export const ToolName = oneOf(...TOOL_NAMES);

/** Who a session is, as its worker reports it with each call. */
const SessionFields = {
	/** The session's name. */
	name: str({ max: 200 }),
	/** Whether the session is Private. */
	private: bool(),
	/** The person of the session's latest input; `null`: none known. */
	person: union([Person, nul()]),
};

/** The most text of a call that a report gives. */
export const REPORT_TEXT_MAX = 20_000;

/** A file that a tool of the session changed (`edit` or `write`), with where it ran. */
export const Report = obj({
	...SessionFields,
	conversation: str({ max: 200 }),
	tool: str({ max: 100 }),
	machine: str({ max: 200 }),
	/** The folder the conversation works in. */
	folder: str({ max: 4096 }),
	/** The path as the tool got it: relative to `folder`, or full. */
	path: str({ max: 4096 }),
	/** The key of what the call did (`callKey`). */
	call: str({ max: 200 }),
	/** What the call wrote, cut: it says which session made a change when two of them edited the file. */
	text: str({ max: REPORT_TEXT_MAX }),
});
export type Report = Static<typeof Report>;

/** A choice of a person on the crossing card. */
export const Choice = oneOf("adopt", "ask", "proceed");
export type Choice = Static<typeof Choice>;

/** What the gate did about a crossing, or what a person answered. */
export const GateEvent = union([
	/** The gate parked the call on the crossing card `request`. */
	obj({ kind: lit("hold"), request: str({ max: 200 }) }),
	/** The gate told the agent the new contract (gate "tell"). */
	obj({ kind: lit("tell") }),
	/** A person answered the card. For "ask" the server asks the owner of the change. */
	obj({
		kind: lit("answer"),
		choice: Choice,
		by: str({ max: 200 }),
		/** For "ask": what the held call writes, for the owner to read. */
		excerpt: opt(str({ max: 2000 })),
		/** For "ask": the keys of the other changes that the held call uses. The reply counts for them too. */
		also: opt(arr(str({ max: 200 }), { max: 20 })),
	}),
	/** The card or the question ended with no answer: the gate let the call pass. */
	obj({ kind: lit("released") }),
	/** The held call ended with no decision, and the conversation was told nothing: its next edit is held again. */
	obj({ kind: lit("stopped") }),
	/** The gate let a call go after a decision: it holds no more calls of this conversation for the crossing. */
	obj({ kind: lit("told") }),
	/** The answer to a "tell" came too late: the call passed, and the agent was not told. */
	obj({ kind: lit("passed") }),
]);
export type GateEvent = Static<typeof GateEvent>;

/** A crossing that the gate found for a call of the calling session. */
export const Cross = obj({
	...SessionFields,
	conversation: str({ max: 200 }),
	machine: str({ max: 200 }),
	/** The repository root of the call. */
	root: str({ max: 4096 }),
	/** The consumer file, relative to the root. */
	file: str({ max: 4096 }),
	/** The session that changed the contract. */
	changer: str({ max: 200 }),
	/** The keys of the change and of its contract, as the index gave them to the gate. */
	change: str({ max: 200 }),
	contract: str({ max: 200 }),
	/** The key of what the held call does (`callKey`). */
	call: str({ max: 200 }),
	/** Until when the event counts (ms since the epoch): the gate lets the call go after it. `null`: always. */
	until: union([num(), nul()]),
	event: GateEvent,
});
export type Cross = Static<typeof Cross>;

/** The state of the crossing after a gate event: `null` when it has no effect (the change is gone or newer, or it is late). */
export const Crossed = union([obj({ state: str() }), nul()]);

/** How a Fallow run on a machine ended, for an agent tool. */
export const ToolRun = oneOf("ok", "no-fallow", "not-repository", "failed", "unreachable");

/** One file's rules (`fallow guard`). */
export const GuardFile = obj({
	path: str(),
	zone: union([str(), nul()]),
	allowedZones: arr(str()),
	forbiddenCalls: arr(str()),
	rules: int({ min: 0 }),
	notes: arr(str()),
});

/** The rules of some files before an edit. */
export const Rules = obj({ run: ToolRun, message: str(), files: arr(GuardFile) });
export type Rules = Static<typeof Rules>;

/** Where an agent tool runs: the machine and folder of the calling conversation. */
const WhereFields = { machine: str({ max: 200 }), folder: str({ max: 4096 }) };
export const Where = obj(WhereFields);

/** The repository of a folder: its root and the key its work trees share; `null`: none, or it can't be read now. */
export const Place = union([obj({ machine: str(), root: str(), repository: str(), tree: str(), own: bool() }), nul()]);

/** One contract change, for an agent tool. */
export const ChangeRow = obj({
	file: str(),
	export: str(),
	status: str(),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
	line: union([int(), nul()]),
	consumers: arr(str()),
	/** Why Fallow cannot tell (`incomplete`); else `null`. */
	reason: union([str(), nul()]),
});

/** Fallow's brief of the working tree, in short. */
export const Brief = obj({
	run: ToolRun,
	message: str(),
	version: union([str(), nul()]),
	verdict: union([str(), nul()]),
	changedFiles: int({ min: 0 }),
	decisions: arr(str()),
	/** Whether this Fallow gives a contract delta. */
	contracts: oneOf("delta", "unsupported", "invalid", "none"),
	changes: arr(ChangeRow),
});
export type Brief = Static<typeof Brief>;

/** The Commons of a project. */
export const BoardKind = commonsPlugin.thing("board", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	override: true,
	state: { settings: Settings, board: Board, index: GateIndex },
	methods: {
		setGate: method(obj({ gate: GateMode })),
		/** Empty: the default branch of the repository. */
		setBase: method(obj({ base: str({ max: 200 }) })),
		setPrivateSessions: method(obj({ on: bool() })),
		switchTool: method(obj({ tool: ToolName, on: bool() })),
		refresh: method(obj({})),
		/** A person says that a crossing is done; `id` as the board has it. */
		settle: method(obj({ id: str({ max: 200 }) })),
		/** The session ran a command that can change the history of its work tree. */
		look: method(Where),
		visit: method(Where, Place),
		report: method(Report),
		cross: method(Cross, Crossed),
		rules: method(obj({ ...WhereFields, files: arr(str({ max: 4096 }), { max: 20 }) }), Rules),
		brief: method(Where, Brief),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["settings", "board"], atLeast: viewer },
		work: {
			label: messages.message("tickWork"),
			for: "agents",
			gives: ["read", "index", "visit", "look", "report", "cross", "rules", "brief"],
			atLeast: participant,
		},
		decide: {
			label: messages.message("tickDecide"),
			for: "people",
			gives: ["read", "settle"],
			atLeast: participant,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: ["read", "settle", "setGate", "setBase", "setPrivateSessions", "switchTool", "refresh"],
			atLeast: editor,
		},
	},
	input: obj({ gate: opt(GateMode), base: opt(str({ max: 200 })) }),
});

/** Another change of the same session that the held call uses. */
const AlsoChanged = obj({ export: str(), before: union([str(), nul()]), after: union([str(), nul()]) });
export type AlsoChanged = Static<typeof AlsoChanged>;

/**
 * The crossing card: a person in the consumer session decides before the held edit runs. For a Private changer it has
 * no name, no path and no code, of the held call neither, and its one choice is to ask the owner.
 */
export const CrossingInput = obj({
	/** The session that changed the contract: `null` name for a Private one. */
	changer: obj({ letter: str(), name: union([str(), nul()]), person: union([str(), nul()]) }),
	export: str(),
	changedFile: union([str(), nul()]),
	line: union([int(), nul()]),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
	/** The other changes: the choice counts for them too. None for a Private changer. */
	also: arr(AlsoChanged),
	others: int({ min: 0 }),
	/** Whether the change is in another work tree, and whether it is merged. */
	apart: bool(),
	landed: bool(),
	/** Whether the changer took back a change that this session had followed. */
	undone: bool(),
	/** The held call. */
	call: obj({ tool: str(), file: str(), excerpt: str({ max: 2000 }) }),
	/** Whether the owner can be asked: a person is known, or the changer is Private. */
	askable: bool(),
});
export type CrossingInput = Static<typeof CrossingInput>;

export const CrossingRequest = commonsPlugin.request("crossing", {
	version: 2,
	// Version 1 was about one change, in one work tree.
	migrate: {
		input: (old) => ({
			...{ also: [], apart: false, landed: false, undone: false },
			...(old as Omit<CrossingInput, "also" | "apart" | "landed" | "undone">),
		}),
		answer: (old) => old as { choice: Choice },
	},
	input: CrossingInput,
	answer: obj({ choice: Choice }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("crossingTitle"),
	describe: ({ changer, export: exported, also }) =>
		exported === ""
			? "A Private session changed an export that this edit uses."
			: `${changer.person ?? `Session ${changer.letter}`} changed ${exported}${also.length === 0 ? ". This edit uses it." : ` and ${also.length} more. This edit uses them.`}`,
	waiting: "Waits for your answer",
});

/** How long a held call waits for the owner of a change, in ms. The question ends then too. */
export const ASK_WAIT_MS = 15 * 60_000;

/** The question to the owner of the change, raised by the server in the owner's session. */
export const AskInput = obj({
	/** Who asks: the consumer session. */
	consumer: obj({ letter: str(), name: union([str(), nul()]), person: union([str(), nul()]) }),
	file: str(),
	export: str(),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
	/** The other changes of the owner that the call uses: the reply counts for them too. */
	also: arr(AlsoChanged),
	/** What the held call writes; empty for a Private consumer. */
	call: obj({ tool: str(), excerpt: str({ max: 2000 }) }),
});
export type AskInput = Static<typeof AskInput>;

export const Reply = oneOf("adopt", "proceed");
export type Reply = Static<typeof Reply>;

export const AskRequest = commonsPlugin.request("ask", {
	version: 2,
	// Version 1 did not show the held call.
	migrate: {
		input: (old) => ({
			...{ also: [], call: { tool: "edit", excerpt: "" } },
			...(old as Omit<AskInput, "also" | "call">),
		}),
		answer: (old) => old as { reply: Reply },
	},
	input: AskInput,
	answer: obj({ reply: Reply }),
	answeredBy: { atLeast: participant },
	title: messages.message("askTitle"),
	describe: ({ consumer, export: exported }) =>
		`Must ${consumer.person ?? (consumer.name === null ? "a Private session" : `session ${consumer.letter}`)} use your new ${exported}?`,
	waiting: "Waits for your answer",
});

/**
 * The cards of one session, served by its worker for the server. Only the session that raised a card can close it, and
 * the worker of a session that waits is not there: a call of the server starts it.
 */
export const Cards = commonsPlugin.remote("cards", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { close: method(obj({ request: str({ max: 200 }) })) },
});
