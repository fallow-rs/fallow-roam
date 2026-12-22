// The worker of a session that holds a Commons: the gate before an edit, the claim after it, and the agent tools.
//
// The gate fails open. Each hook has a try/catch and an 800 ms bound, and on any failure or timeout it lets the call
// go. Its decision is an in-memory lookup in the index that the worker holds live; it runs no CLI. It holds a call one
// time for each crossing and conversation, then passes. It is advice, not a security boundary: an agent can still
// change a file through the shell.

import {
	agentTool,
	arr,
	type Context,
	contribute,
	defineFacet,
	type JsonValue,
	nul,
	obj,
	str,
	union,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey, INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	hook,
	RequestSettled,
	raiseAsAgents,
	type SignalKey,
	ToolTask,
	WorkerRuntime,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	answered,
	defineTool,
	type HarnessTool,
	type HeldThing,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	BoardKind,
	Brief,
	type Choice,
	type Cross,
	CrossingRequest,
	type GateEvent,
	type Report,
	Rules,
} from "./contract.ts";
import { briefFor, decide, type IndexEntry, sessionName } from "./model/gate.ts";
import { rootOf } from "./model/paths.ts";
import { CODE_MAX, DATA_NOTE, oneLine, PATH_MAX, quotable } from "./model/quote.ts";
import { type GateIndex, type Person, TOOL_NAMES, type ToolName } from "./model/schemas.ts";
import { commonsPlugin } from "./plugin.ts";

/** The built-in tools that change a file, with its path in `path`. */
const FILE_TOOLS = new Set(["edit", "write"]);

/** The bound of each hook: past it, the call goes. */
export const HOOK_MS = 800;

/** The bound of one report to the server inside a hook: the hook's decision never waits past `HOOK_MS`. */
const REPORT_MS = 500;

/** How long a call waits for the owner of a change to answer. */
const ASK_WAIT_MS = 15 * 60_000;

/** How often a call that waits for the owner looks at the crossing again. */
const ASK_POLL_MS = 2_000;

/** The longest excerpt of the held call that the card shows. */
const EXCERPT_MAX = 1_200;

/** The memo of a call's task: the card the gate raised for it. A memo keeps its first value. */
const STAGE = commonsPlugin.id("stage");

/** The memo of a call's task: until when it waits for the owner of the change. */
const ASKED_UNTIL = commonsPlugin.id("asked-until");

type Held = HeldThing<typeof BoardKind>;

/**
 * The index's roots, with the root of `place` when the index has none: a session's first edit in a work tree of its
 * own. The server reads it one time for each folder; a later call finds it here.
 */
async function rootsFor(env: Env, index: GateIndex, place: Place, context: Context): Promise<GateIndex["roots"]> {
	if (rootOf(index.roots, place.machine, place.folder) !== undefined) return index.roots;
	const key = `${place.machine}\n${place.folder}`;
	let found = env.roots.get(key);
	if (found === undefined) {
		const work = workOf(env.held);
		if (work === undefined) return index.roots;
		found = await within(
			chord((ctx) => work.visit(place, ctx), context),
			REPORT_MS,
		);
		if (found !== undefined) env.roots.set(key, found);
	}
	return found == null ? index.roots : [...index.roots, found];
}

/** The card that a call waits on, kept in the call's task across wakes. */
type Stage = { readonly request: string; readonly hold: Hold };

/** A held call's crossing, as the gate found it. */
type Hold = {
	readonly file: string;
	readonly root: string;
	readonly machine: string;
	readonly entry: IndexEntry;
};

/** What the hooks and tools of one session share. */
type Env = {
	readonly session: string;
	readonly held: Held;
	readonly location: (conversation: ConversationKey, context: Context) => Promise<Place | undefined>;
	readonly who: () => { readonly name: string; readonly private: boolean };
	readonly person: () => Person | null;
	readonly remember: (person: Person) => void;
	/** The crossings the gate told in this worker (`toldKey`). */
	readonly told: Set<string>;
	/** The repository of each folder the server was asked about, by `machine\nfolder`; `null`: none. */
	readonly roots: Map<string, GateIndex["roots"][number] | null>;
};

type Place = { readonly machine: string; readonly folder: string };

export default defineFacet((host) => {
	contribute(host, commonsPlugin.id("part"), (self) => {
		const session = String(self.registry(WorkerRuntime).value.session);
		const harness = self.registry(SessionHarness);
		let person: Person | null = null;
		const told = new Set<string>();
		const roots: Env["roots"] = new Map();
		thingHarness(self, BoardKind, (things, objects) => {
			const nearest = things.at(-1);
			const work = nearest === undefined ? undefined : withTicks(nearest.ref, "work");
			if (nearest === undefined || work === undefined) return {};
			const env: Env = {
				session,
				held: nearest,
				location: async (conversation, context) => {
					const open = harness.value;
					const where = open === undefined ? undefined : await open.location(conversation, context);
					return where === undefined
						? undefined
						: { machine: String(where.machine), folder: String(where.folder) };
				},
				who: () => {
					const info = objects.here.info.value;
					// A session whose line is not present here is taken as Private: it stays out.
					return { name: info.name, private: info.present ? info.private : true };
				},
				person: () => person,
				remember: (one) => {
					person = one;
				},
				told,
				roots,
			};
			const switches = work.settings.value.tools;
			return {
				description: DESCRIPTION,
				instructions: INSTRUCTIONS,
				hooks: [gate(env), claims(env)],
				tools: TOOL_NAMES.filter((name) => switches[name]).map((name) => TOOLS[name](env)),
				again: againWhen([work.settings], (settings) =>
					TOOL_NAMES.filter((name) => settings.tools[name]).join(","),
				),
			};
		});
	});
});

const DESCRIPTION =
	"Fallow Commons: what your change reaches in the work of other sessions, crossings with them, and project rules.";

const INSTRUCTIONS = [
	"Fallow Commons follows the sessions of this project. A crossing is when another session changed the contract of an",
	"export (its signature or type) and you are about to change a file that uses it, or the reverse.",
	"Before an edit that crosses a change, Fallow tells you the new contract one time. Write your call for it.",
	"`reach` lists what your change reaches. `crossings` lists open crossings. `rules` gives the project rules for files",
	"before you edit them. `brief` gives Fallow's review brief of the working tree.",
].join(" ");

/** `work` while the reference is live and grants it, else `undefined`. */
function workOf(held: Held) {
	return held.ref.state.value.kind === "live" ? withTicks(held.ref, "work") : undefined;
}

/** `promise`, or `undefined` after `ms`. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<undefined>((resolve) => {
				timer = setTimeout(() => resolve(undefined), ms);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** What was told: the contract is part of it, so a contract that changes again is told again. */
function toldKey(conversation: string, entry: IndexEntry, file: string): string {
	return [conversation, entry.key, file, entry.before, entry.after].join("|");
}

/** The gate before `edit` and `write`. */
function gate(env: Env) {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			if (!FILE_TOOLS.has(call.name)) return undefined;
			try {
				return await within(decideCall(env, call, api, context), HOOK_MS);
			} catch {
				return undefined;
			}
		},
	});
}

type GateCall = { readonly id: string; readonly name: string; readonly arguments: Readonly<Record<string, unknown>> };
type GateApi = Parameters<Parameters<typeof hook<typeof ToolTask>>[1]["beforeTool"] & object>[1];
type GateAnswer = {
	readonly block?: string;
	readonly sleep?: { until?: number; signals?: readonly SignalKey<unknown>[] };
};

async function decideCall(env: Env, call: GateCall, api: GateApi, context: Context) {
	const work = workOf(env.held);
	if (work === undefined) return undefined;
	const raised = await api.memo<Stage>(STAGE, context);
	if (raised !== undefined) return again(env, raised, api, context);
	const path = typeof call.arguments.path === "string" ? call.arguments.path : "";
	if (path === "") return undefined;
	const index = work.index.value;
	if (index.mode === "off" || !index.supported) return undefined;
	const who = env.who();
	if (who.private && !work.settings.value.privateSessions) return undefined;
	const conversation = String(api.conversationId);
	const place = await env.location(conversationKey(api.conversationId), context);
	if (place === undefined) return undefined;
	if (index.changes.length === 0) return undefined;
	const roots = await rootsFor(env, index, place, context);
	const decision = decide({ ...index, roots }, { conversation, ...place, path });
	if (decision.kind === "pass") return undefined;
	if (env.told.has(toldKey(conversation, decision.entry, decision.file))) return undefined;
	const hold: Hold = { file: decision.file, root: decision.root, machine: place.machine, entry: decision.entry };
	const hidden = decision.entry.changer.name === null;
	if (index.mode === "tell" || hidden) {
		await tell(env, hold, conversation, { kind: "tell" }, context);
		return { block: briefFor(decision.entry, decision.file, "tell") };
	}
	// "ask": the card, raised from this call; the call sleeps until a person answers it.
	const gated = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
	const receipt = await raiseAsAgents(
		CrossingRequest,
		{
			input: {
				changer: {
					letter: decision.entry.changer.letter,
					name: decision.entry.changer.name,
					person: decision.entry.changer.person,
				},
				export: decision.entry.export,
				changedFile: decision.entry.changedFile,
				line: decision.entry.line,
				before: decision.entry.before,
				after: decision.entry.after,
				others: decision.entry.othersCount,
				call: { tool: call.name, file: decision.file, excerpt: excerptOf(call) },
				askable: decision.entry.changer.person !== null,
			},
			why: "Another session changed the contract of an export that this file uses.",
		},
		withRequestInvocation(gated as never, context),
	);
	const stage = await api.memo<Stage>(STAGE, { request: receipt.request, hold }, context);
	if (receipt.status !== "open") return again(env, stage, api, context);
	await report(env, hold, conversation, { kind: "hold", request: receipt.request }, context);
	return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
}

/** A pass after the gate held the call: the person's answer, or the owner's. */
async function again(env: Env, stage: Stage, api: GateApi, context: Context): Promise<GateAnswer | undefined> {
	const conversation = String(api.conversationId);
	const { hold } = stage;
	const settled = await api.readSignal(RequestSettled, stage.request, context);
	if (settled?.kind !== "value") return { sleep: { signals: [RequestSettled.key(stage.request)] } };
	const choice = choiceOf(settled.value.status === "resolved" ? settled.value.result : undefined);
	if (choice === undefined) {
		// Declined, expired or closed: nobody decided, so the call goes.
		await tell(env, hold, conversation, { kind: "released" }, context);
		return undefined;
	}
	if (choice !== "ask") {
		await tell(env, hold, conversation, { kind: "answer", choice, by: "a person" }, context);
		return choice === "adopt" ? { block: briefFor(hold.entry, hold.file, "adopt") } : undefined;
	}
	return waitForOwner(env, hold, conversation, api, context);
}

/** The person asked the owner of the change: the call looks at the crossing in the live index until it is decided. */
async function waitForOwner(
	env: Env,
	hold: Hold,
	conversation: string,
	api: GateApi,
	context: Context,
): Promise<GateAnswer | undefined> {
	const ask: GateEvent = { kind: "answer", choice: "ask", by: "a person" };
	const until = await api.memo<number>(ASKED_UNTIL, context);
	if (until === undefined) {
		// The first pass: the index may not show the hold yet, so its state decides nothing here.
		const deadline = await api.memo<number>(ASKED_UNTIL, api.now() + ASK_WAIT_MS, context);
		await report(env, hold, conversation, ask, context);
		return { sleep: { until: Math.min(api.now() + ASK_POLL_MS, deadline) } };
	}
	const state = workOf(env.held)?.index.value.crossings.find(
		(one) => one.role === "consumer" && one.change === hold.entry.key && one.file === hold.file,
	)?.state;
	const waiting = state === "asked" || state === "held";
	if (waiting && api.now() < until) {
		// Still held: the server does not know the answer yet. It asks the owner once; a repeat does nothing.
		if (state === "held") await report(env, hold, conversation, ask, context);
		return { sleep: { until: Math.min(api.now() + ASK_POLL_MS, until) } };
	}
	await tell(env, hold, conversation, { kind: waiting ? "released" : "told" }, context);
	return state === "adopting" ? { block: briefFor(hold.entry, hold.file, "adopt") } : undefined;
}

/** Reports a gate event and marks the crossing told in this worker. */
async function tell(env: Env, hold: Hold, conversation: string, event: GateEvent, context: Context): Promise<void> {
	env.told.add(toldKey(conversation, hold.entry, hold.file));
	await report(env, hold, conversation, event, context);
}

/** Tells the server what the gate did; `undefined` when it does not answer in time. */
async function report(env: Env, hold: Hold, conversation: string, event: GateEvent, context: Context) {
	const work = workOf(env.held);
	if (work === undefined) return undefined;
	const who = env.who();
	const cross: Cross = {
		name: who.name,
		private: who.private,
		person: env.person(),
		conversation,
		machine: hold.machine,
		root: hold.root,
		file: hold.file,
		changer: hold.entry.changer.session,
		change: hold.entry.key,
		event,
	};
	try {
		return await within(
			chord((ctx) => work.cross(cross, ctx), context),
			REPORT_MS,
		);
	} catch {
		return undefined;
	}
}

function choiceOf(result: JsonValue | undefined): Choice | undefined {
	if (typeof result !== "object" || result === null || Array.isArray(result) || !("choice" in result))
		return undefined;
	const choice = result.choice;
	return choice === "adopt" || choice === "ask" || choice === "proceed" ? choice : undefined;
}

/** A short excerpt of the held call: the first replacement of an edit, or the start of a write. */
function excerptOf(call: GateCall): string {
	const args = call.arguments;
	if (call.name === "edit" && Array.isArray(args.edits)) {
		const first = args.edits[0] as { oldText?: unknown; newText?: unknown } | undefined;
		const oldText = typeof first?.oldText === "string" ? first.oldText : "";
		const newText = typeof first?.newText === "string" ? first.newText : "";
		return clip([...signed("- ", oldText), ...signed("+ ", newText)].join("\n"));
	}
	return clip(typeof args.content === "string" ? args.content : "");
}

function signed(sign: string, text: string): string[] {
	return text === "" ? [] : text.split("\n").map((line) => `${sign}${line}`);
}

function clip(text: string): string {
	return text.length <= EXCERPT_MAX ? text : `${text.slice(0, EXCERPT_MAX - 1)}…`;
}

/** The claim after `edit` and `write`: each file a tool changed, reported to the server. */
function claims(env: Env) {
	return hook(ToolTask, {
		afterTool: async (call, result, api, context) => {
			if (!FILE_TOOLS.has(call.name) || result.isError === true) return undefined;
			try {
				await within(claim(env, call, api, context), HOOK_MS);
			} catch {
				// Fails open: the claim is advice too.
			}
			return undefined;
		},
	});
}

async function claim(env: Env, call: GateCall, api: GateApi, context: Context): Promise<void> {
	const path = typeof call.arguments.path === "string" ? call.arguments.path : "";
	const work = workOf(env.held);
	if (path === "" || work === undefined) return;
	const who = env.who();
	if (who.private && !work.settings.value.privateSessions) return;
	const found = await personOf(api, context);
	if (found !== undefined) env.remember(found);
	const place = await env.location(conversationKey(api.conversationId), context);
	if (place === undefined) return;
	const report: Report = {
		name: who.name,
		private: who.private,
		person: env.person(),
		conversation: String(api.conversationId),
		tool: call.name,
		machine: place.machine,
		folder: place.folder,
		path,
	};
	await chord((ctx) => work.report(report, ctx), context);
}

/** The person of the conversation's latest input from a person, among its last entries. */
async function personOf(api: GateApi, context: Context): Promise<Person | undefined> {
	const page = await api.entries({}, 30, undefined, context);
	for (const entry of page.items) {
		if (entry.kind !== INPUT_ENTRY) continue;
		const author = (entry.data as { author?: { kind?: string; person?: string; name?: string } } | null)?.author;
		if (author?.kind === "person" && typeof author.person === "string")
			return { person: author.person, name: author.name ?? "" };
	}
	return undefined;
}

// The agent tools.

const ReachRow = obj({
	export: str(),
	file: union([str(), nul()]),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
	consumers: arr(str()),
});
const ReachAnswer = obj({ note: str(), changes: arr(ReachRow) });

const CrossingRow = obj({
	export: str(),
	file: union([str(), nul()]),
	role: str(),
	other: str(),
	state: str(),
	before: union([str(), nul()]),
	after: union([str(), nul()]),
});
const CrossingsAnswer = obj({ note: str(), crossings: arr(CrossingRow) });

/** A signature of another session for an agent. */
const codeOf = (text: string | null): string | null => (text === null ? null : oneLine(text, CODE_MAX));

/** Fallow's brief for an agent. It is of the whole work tree, so it can hold code of another session. */
const quotedBrief = (brief: Brief): Brief => ({
	...brief,
	message: brief.message === "" && brief.changes.length + brief.decisions.length > 0 ? DATA_NOTE : brief.message,
	decisions: brief.decisions.map((text) => oneLine(text, CODE_MAX)),
	changes: brief.changes.map((change) => ({
		...change,
		file: oneLine(change.file, PATH_MAX),
		export: quotable(change.export),
		before: codeOf(change.before),
		after: codeOf(change.after),
		consumers: change.consumers.map((file) => oneLine(file, PATH_MAX)),
	})),
});

const UNSUPPORTED_NOTE =
	"Fallow on this machine gives no contract delta, so Fallow Commons can't tell a contract change from a body edit. " +
	"It needs a newer Fallow.";

function reachTool(env: Env) {
	return defineTool({
		name: agentTool(BoardKind.name, "reach"),
		description:
			"Lists the exports whose contract your session changed and the files of other code that use them (your reach).",
		parameters: obj({}),
		structuredOutputSchema: ReachAnswer,
		replay: "safe",
		execute: async () => {
			const work = workOf(env.held);
			if (work === undefined) return answered({ note: "Fallow Commons is not available here now.", changes: [] });
			const index = work.index.value;
			const changes = index.own.map((change) => ({
				export: quotable(change.export),
				file: oneLine(change.file, PATH_MAX),
				before: codeOf(change.before),
				after: codeOf(change.after),
				consumers: change.consumers.map((file) => oneLine(file, PATH_MAX)),
			}));
			const note = !index.supported
				? UNSUPPORTED_NOTE
				: changes.length === 0
					? "Your session changed no export that other code uses."
					: DATA_NOTE;
			return answered({ note, changes });
		},
	});
}

function crossingsTool(env: Env) {
	return defineTool({
		name: agentTool(BoardKind.name, "crossings"),
		description:
			"Lists the crossings of your session with other sessions: a changed export on one side, a file that uses it on the other.",
		parameters: obj({}),
		structuredOutputSchema: CrossingsAnswer,
		replay: "safe",
		execute: async () => {
			const work = workOf(env.held);
			if (work === undefined) return answered({ note: "Fallow Commons is not available here now.", crossings: [] });
			const index = work.index.value;
			const rows = index.crossings.map((row) => ({
				export: quotable(row.export),
				file: row.file === null ? null : oneLine(row.file, PATH_MAX),
				role: row.role === "changer" ? "your change reaches their file" : "their change reaches your file",
				other: sessionName(row.other),
				state: row.state,
				before: codeOf(row.before),
				after: codeOf(row.after),
			}));
			const note = !index.supported ? UNSUPPORTED_NOTE : rows.length === 0 ? "No crossings." : DATA_NOTE;
			return answered({ note, crossings: rows });
		},
	});
}

function rulesTool(env: Env) {
	return defineTool({
		name: agentTool(BoardKind.name, "rules"),
		description:
			"Gives the project rules (boundaries, forbidden calls, policies) for up to 20 files before you edit them. Runs `fallow guard`.",
		parameters: obj({ files: arr(str({ max: 4096 }), { min: 1, max: 20 }) }),
		structuredOutputSchema: Rules,
		replay: "safe",
		execute: async ({ files }, api, context) => {
			const work = workOf(env.held);
			const place = await env.location(conversationKey(api.conversationId), context);
			if (work === undefined || place === undefined)
				return answered({
					run: "unreachable" as const,
					message: "Fallow Commons is not available here now.",
					files: [],
				});
			return answered(await chord((ctx) => work.rules({ ...place, files }, ctx), context));
		},
	});
}

function briefTool(env: Env) {
	return defineTool({
		name: agentTool(BoardKind.name, "brief"),
		description:
			"Gives Fallow's review brief of the working tree against the base: the verdict, the questions for a reviewer, and the contract changes.",
		parameters: obj({}),
		structuredOutputSchema: Brief,
		replay: "safe",
		execute: async (_args, api, context) => {
			const work = workOf(env.held);
			const place = await env.location(conversationKey(api.conversationId), context);
			if (work === undefined || place === undefined)
				return answered({
					run: "unreachable" as const,
					message: "Fallow Commons is not available here now.",
					version: null,
					verdict: null,
					changedFiles: 0,
					decisions: [],
					contracts: "none" as const,
					changes: [],
				});
			return answered(quotedBrief(await chord((ctx) => work.brief(place, ctx), context)));
		},
	});
}

const TOOLS: Record<ToolName, (env: Env) => HarnessTool> = {
	reach: reachTool,
	crossings: crossingsTool,
	rules: rulesTool,
	brief: briefTool,
};
