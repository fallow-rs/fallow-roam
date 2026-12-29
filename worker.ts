// The worker of a session that holds a Commons: the gate before an edit, the claim after it, and the agent tools.
//
// This file connects them to Roam. What the gate does is in `gating.ts`.

import {
	agentTool,
	allow,
	arr,
	BACKGROUND_CONTEXT,
	type Context,
	constant,
	contribute,
	defineFacet,
	deny,
	nul,
	obj,
	type RequestId,
	SessionRequests,
	SessionRequestWrites,
	str,
	union,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey, INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	GenerationTask,
	hook,
	RequestSettled,
	raiseAsAgents,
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
import { BoardKind, Brief, Cards, CrossingRequest, REPORT_TEXT_MAX, type Report, Rules } from "./contract.ts";
import {
	afterFailure,
	beforeEdit,
	type Env,
	FILE_TOOLS,
	type GateApi,
	type GateCall,
	HOOK_MS,
	knowRoot,
	lateNote,
	type Place,
	readNow,
	within,
} from "./gating.ts";
import { unsettled } from "./model/crossing.ts";
import { sessionName } from "./model/gate.ts";
import { callKey } from "./model/keys.ts";
import { CODE_MAX, DATA_NOTE, oneLine, PATH_MAX, quotable } from "./model/quote.ts";
import { type Person, TOOL_NAMES, type ToolName } from "./model/schemas.ts";
import { commonsPlugin } from "./plugin.ts";

/** Durable's shell tool. */
const SHELL = "bash";

/** The most rows, and the most files of a row, that a tool gives. */
const ROWS_MAX = 20;

/** The longest name of a session that the server takes. */
const NAME_MAX = 200;

/** How often the report of an edit looks for a Commons that is away, and the time between, in ms: half a minute. */
const AWAY_LOOKS = 60;
const AWAY_MS = 500;

type Held = HeldThing<typeof BoardKind>;

type HookApi = Parameters<Parameters<typeof hook<typeof ToolTask>>[1]["afterTool"] & object>[2];

/** What the hooks and tools of one session share. */
type SessionEnv = Env & {
	readonly held: Held;
	readonly placeOf: (conversation: HookApi["conversationId"], context: Context) => Promise<Place | undefined>;
	readonly remember: (person: Person) => void;
};

export default defineFacet((host) => {
	host.serve(
		Cards,
		({ session }) => ({
			close: async ({ request }, ctx) => {
				const writes = await ctx.get(SessionRequestWrites, { session });
				await writes.withdraw({ request: request as RequestId }, ctx);
				return null;
			},
		}),
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("fallow.commons: only the server closes a card")),
		},
	);
	contribute(host, commonsPlugin.id("part"), (self) => {
		const { session } = self.registry(WorkerRuntime).value;
		const harness = self.registry(SessionHarness);
		let person: Person | null = null;
		const told: Env["told"] = new Map();
		const asking: Env["asking"] = new Map();
		const known: Env["roots"] = new Map();
		const stumbles: Env["stumbles"] = new Map();
		// Set by the part's effect, which runs before any work. A plain background context can not reach the server.
		let life: Context = BACKGROUND_CONTEXT;
		thingHarness(self, BoardKind, (things, objects) => {
			const nearest = things.at(-1);
			const work = nearest === undefined ? undefined : withTicks(nearest.ref, "work");
			if (nearest === undefined || work === undefined) {
				// Without a gate the calls resume and release their cards.
				asking.clear();
				stumbles.clear();
				return {};
			}
			const env: SessionEnv = {
				held: nearest,
				commons: () => {
					const held = workOf(nearest);
					if (held === undefined) return undefined;
					return {
						index: held.index.value,
						privateSessions: held.settings.value.privateSessions,
						visit: (place, context) => chord((ctx) => held.visit(place, ctx), context),
						cross: (cross, context) => chord((ctx) => held.cross(cross, ctx), context),
					};
				},
				isOpen: (request, context) =>
					chord(async (ctx) => {
						const requests = await ctx.get(SessionRequests, { session });
						return (await requests.read({ request: request as RequestId }, ctx)).status === "open";
					}, context),
				withdraw: (request) =>
					chord(async (ctx) => {
						const writes = await ctx.get(SessionRequestWrites, { session });
						await writes.withdraw({ request: request as RequestId }, ctx);
					}, life),
				background: () => life,
				placeOf: async (conversation, context) => {
					const open = harness.value;
					const where =
						open === undefined ? undefined : await open.location(conversationKey(conversation), context);
					return where === undefined
						? undefined
						: { machine: String(where.machine), folder: String(where.folder) };
				},
				who: () => {
					const info = objects.here.info.value;
					// A session whose line is not present here is taken as Private: it stays out.
					return { name: info.name.slice(0, NAME_MAX), private: info.present ? info.private : true };
				},
				person: () => person,
				remember: (one) => {
					person = one;
				},
				told,
				asking,
				roots: known,
				stumbles,
			};
			const switches = work.settings.value.tools;
			return {
				description: DESCRIPTION,
				instructions: INSTRUCTIONS,
				hooks: [gate(env), roots(env), claims(env)],
				tools: TOOL_NAMES.filter((name) => switches[name]).map((name) => TOOLS[name](env)),
				effect: async (_effects, context) => {
					life = context;
				},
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
	"The check runs by itself after each `edit` or `write`: you run no Fallow command for it. When a person asks if the",
	"check ran, call `brief`. It waits for the check and gives its result.",
	"Before an edit that crosses a change, Fallow tells you the new contract one time. Write your call for it.",
	"`reach` lists what your change reaches. `crossings` lists open crossings. `rules` gives the project rules for files",
	"before you edit them. `brief` gives Fallow's review brief of the working tree.",
].join(" ");

/** `work` while the reference is live and grants it, else `undefined`. */
function workOf(held: Held) {
	return held.ref.state.value.kind === "live" ? withTicks(held.ref, "work") : undefined;
}

/** `workOf`, or what it is a moment later: in an update of the plugin the Commons is away for a short time. */
async function workSoon(env: SessionEnv) {
	for (let looks = 0; ; looks++) {
		const work = workOf(env.held);
		if (work !== undefined || looks === AWAY_LOOKS) return work;
		await new Promise((resolve) => setTimeout(resolve, AWAY_MS));
	}
}

/** The gate before `edit` and `write`. */
function gate(env: SessionEnv) {
	return hook(ToolTask, {
		beforeTool: (call, api, context) => beforeEdit(env, call, taskOf(env, call.id, api), context),
	});
}

/** The task of the call `callId`, as the gate uses it. */
function taskOf(env: SessionEnv, callId: string, api: HookApi): GateApi {
	const { conversationId, taskId } = api;
	return {
		conversation: String(conversationId),
		location: (context) => env.placeOf(conversationId, context),
		raise: (input) =>
			raiseAsAgents(
				CrossingRequest,
				{ input, why: "" },
				withRequestInvocation({ conversationId, callId, taskId }, env.background()),
			),
		settled: async (request, context) => {
			const signal = await api.readSignal(RequestSettled, request, context);
			return signal?.kind === "value" ? signal.value : undefined;
		},
		person: async (context) => {
			const found = await personOf(api, context);
			if (found !== undefined) env.remember(found);
		},
		now: () => api.now(),
		keep: (name, candidate, context) => api.memo(name, candidate, context),
		kept: (name, context) => api.memo(name, context),
	};
}

/**
 * Before each request to the model: it now reads what the gate told, and the root of the work tree is read, so that the
 * gate has it at the first edit.
 */
function roots(env: SessionEnv) {
	return hook(GenerationTask, {
		beforeRequest: (_request, api) => {
			readNow(env, String(api.conversationId));
			// Not awaited: the request to the model does not wait for git.
			void knowRoot(env, { location: (context) => env.placeOf(api.conversationId, context) }, env.background());
			return undefined;
		},
	});
}

/**
 * After a tool call: the claim of each file that `edit` and `write` changed, and a look at the history after a command.
 * A call that a person stopped lets go of its card. A contract that changed after an edit is added to the result: so the
 * agent reads it at once, and not only at its next edit of that file.
 */
function claims(env: SessionEnv) {
	return hook(ToolTask, {
		afterTool: async (call, result, api, context) => {
			const task = taskOf(env, call.id, api);
			try {
				if (FILE_TOOLS.has(call.name))
					await within(
						result.isError === true ? afterFailure(env, task, env.background()) : claim(env, call, api, context),
						HOOK_MS,
					);
				else if (call.name === SHELL) void look(env, api).catch(() => {});
				// A nested call gives its result to a script and not to the model.
				if (call.parent !== undefined || result.output === undefined) return undefined;
				const note = await within(lateNote(env, task, context), HOOK_MS);
				return note === undefined
					? undefined
					: { ...result, output: [...result.output, { type: "text" as const, text: note }] };
			} catch {
				// Fails open: the claim and the note are advice too.
				return undefined;
			}
		},
	});
}

/** After a shell command: the server looks whether it committed or merged something. */
async function look(env: SessionEnv, api: HookApi): Promise<void> {
	const work = workOf(env.held);
	const who = env.who();
	if (work === undefined || (who.private && !work.settings.value.privateSessions)) return;
	const place = await env.placeOf(api.conversationId, env.background());
	if (place !== undefined) await chord((ctx) => work.look(place, ctx), env.background());
}

/** What `edit` and `write` put in the file, for the server to tell who made a change. */
function textOf(call: GateCall): string {
	const { edits, content } = call.arguments;
	const parts = Array.isArray(edits) ? edits.map((one: { newText?: unknown }) => one?.newText) : [content];
	return parts
		.filter((one) => typeof one === "string")
		.join("\n")
		.slice(0, REPORT_TEXT_MAX);
}

async function claim(env: SessionEnv, call: GateCall, api: HookApi, context: Context): Promise<void> {
	const path = typeof call.arguments.path === "string" ? call.arguments.path : "";
	if (path === "") return;
	const found = await personOf(api, context);
	if (found !== undefined) env.remember(found);
	const place = await env.placeOf(api.conversationId, context);
	const work = await workSoon(env);
	if (place === undefined || work === undefined) return;
	const who = env.who();
	if (who.private && !work.settings.value.privateSessions) return;
	const report: Report = {
		name: who.name,
		private: who.private,
		person: env.person(),
		conversation: String(api.conversationId),
		tool: call.name,
		machine: place.machine,
		folder: place.folder,
		path,
		call: callKey(call.name, call.arguments),
		text: textOf(call),
	};
	// The hook can be over by now: the report goes on without it.
	await chord((ctx) => work.report(report, ctx), env.background());
}

/** The person of the conversation's latest input from a person, among its last entries. */
async function personOf(api: HookApi, context: Context): Promise<Person | undefined> {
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
	files: arr(str()),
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

/** What goes with a list: that it is data, and how much of it is left out. */
const noteOf = (count: number, what: string): string =>
	count > ROWS_MAX ? `${DATA_NOTE} These are ${ROWS_MAX} of ${count} ${what}.` : DATA_NOTE;

const UNSUPPORTED_NOTE =
	"Fallow on this machine gives no contract delta, so Fallow Commons can't tell a contract change from a body edit. " +
	"It needs a newer Fallow.";

function reachTool(env: SessionEnv) {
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
			const changes = index.own.slice(0, ROWS_MAX).map((change) => ({
				export: quotable(change.export),
				file: oneLine(change.file, PATH_MAX),
				before: codeOf(change.before),
				after: codeOf(change.after),
				consumers: change.consumers.slice(0, ROWS_MAX).map((file) => oneLine(file, PATH_MAX)),
			}));
			const note = !index.supported
				? UNSUPPORTED_NOTE
				: changes.length === 0
					? "Your session changed no export that other code uses."
					: noteOf(index.own.length, "changes");
			return answered({ note, changes });
		},
	});
}

function crossingsTool(env: SessionEnv) {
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
			// The ones that still need something go first.
			const sorted = [...index.crossings].sort(
				(a, b) => Number(unsettled({ kind: b.state })) - Number(unsettled({ kind: a.state })),
			);
			const rows = sorted.slice(0, ROWS_MAX).map((row) => ({
				export: quotable(row.export),
				files: row.files.slice(0, ROWS_MAX).map((file) => oneLine(file, PATH_MAX)),
				role: row.role === "changer" ? "your change reaches their file" : "their change reaches your file",
				other: sessionName(row.other),
				state: row.state,
				before: codeOf(row.before),
				after: codeOf(row.after),
			}));
			const note = !index.supported
				? UNSUPPORTED_NOTE
				: rows.length === 0
					? "No crossings."
					: noteOf(sorted.length, "crossings");
			return answered({ note, crossings: rows });
		},
	});
}

function rulesTool(env: SessionEnv) {
	return defineTool({
		name: agentTool(BoardKind.name, "rules"),
		description:
			"Gives the project rules (boundaries, forbidden calls, policies) for up to 20 files before you edit them. Runs `fallow guard`.",
		parameters: obj({ files: arr(str({ max: 4096 }), { min: 1, max: 20 }) }),
		structuredOutputSchema: Rules,
		replay: "safe",
		execute: async ({ files }, api, context) => {
			const work = workOf(env.held);
			const place = await env.placeOf(api.conversationId, context);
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

function briefTool(env: SessionEnv) {
	return defineTool({
		name: agentTool(BoardKind.name, "brief"),
		description:
			"Gives Fallow's review brief of the working tree against the base: the verdict, the questions for a reviewer, and the contract changes.",
		parameters: obj({}),
		structuredOutputSchema: Brief,
		replay: "safe",
		execute: async (_args, api, context) => {
			const work = workOf(env.held);
			const place = await env.placeOf(api.conversationId, context);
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

const TOOLS: Record<ToolName, (env: SessionEnv) => HarnessTool> = {
	reach: reachTool,
	crossings: crossingsTool,
	rules: rulesTool,
	brief: briefTool,
};
