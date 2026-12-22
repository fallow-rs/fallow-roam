// The gate before `edit` and `write`: what one session's worker does with a call that crosses a change.
//
// It fails open. A call waits at most `HOOK_MS` for the gate itself; on a failure, or past the bound, it goes. Nothing
// that arrives after the bound has an effect: a card that nobody waits for is withdrawn, and a crossing that the server
// marked too late is taken back. The decision is a lookup in the index that the worker holds live. The one thing that
// can need the server is the root of a new work tree: `knowRoot` reads it before the edit, at each model request.
//
// It holds a call one time for each contract, file and conversation, then passes. It is advice, not a security
// boundary: an agent can still change a file through the shell.

import { awaitWithContext, type Context, type JsonValue, withCancel } from "@earendil-works/pi-roam/v1";
import { RequestSettled, type RequestSettledValue, type SignalKey } from "@earendil-works/pi-roam/v1/worker";
import { ASK_WAIT_MS, type Choice, type Cross, type CrossingInput, type GateEvent } from "./contract.ts";
import { briefFor, changedAgain, decide, type IndexEntry, standing } from "./model/gate.ts";
import { callKey } from "./model/keys.ts";
import { rootOf } from "./model/paths.ts";
import type { GateIndex, Person } from "./model/schemas.ts";
import { commonsPlugin } from "./plugin.ts";

/** The built-in tools that change a file, with its path in `path`. */
export const FILE_TOOLS = new Set(["edit", "write"]);

/** The bound of each hook, in ms: past it, the call goes. */
export const HOOK_MS = 800;

/** How long a hook waits for one answer of the server, in ms. */
export const ANSWER_MS = 500;

/** How long the server may take to mark a crossing as told, in ms: less than the hook waits for the answer. */
const TELL_MS = 350;

/** How often a fact is sent to the server when it does not answer, and the time between, in ms. */
const TRIES = 3;
const RETRY_MS = 1_000;

/** How often a call that waits for the owner looks at the crossing again, in ms. */
const ASK_POLL_MS = 2_000;

/** The longest excerpt of the held call that the card shows. */
const EXCERPT_MAX = 1_200;

/** The memo of a call's task: the card the gate raised for it. A memo keeps its first value. */
const STAGE = commonsPlugin.id("stage");

/** The memo of a call's task: until when it waits for the owner of the change. */
const ASKED_UNTIL = commonsPlugin.id("asked-until");

export type Place = { readonly machine: string; readonly folder: string };

type KnownRoot = Omit<GateIndex["roots"][number], "supported">;

/** The Commons as the gate uses it. */
export type Commons = {
	readonly index: GateIndex;
	readonly privateSessions: boolean;
	readonly visit: (place: Place, context: Context) => Promise<KnownRoot | null>;
	readonly cross: (cross: Cross, context: Context) => Promise<{ readonly state: string } | null>;
};

/** What the hooks of one session share. */
export type Env = {
	/** The Commons while the session holds it. */
	readonly commons: () => Commons | undefined;
	/** The context of work that goes on after a hook returned: it lives as long as the session's part. */
	readonly background: () => Context;
	readonly who: () => { readonly name: string; readonly private: boolean };
	readonly person: () => Person | null;
	/** Closes the card `request`: nobody waits for its answer. */
	readonly withdraw: (request: string) => Promise<void>;
	/** What the gate told in this worker (`toldKey`). */
	readonly told: Set<string>;
	/** The repository of each folder the server was asked about, by `machine\nfolder`; `null`: none, or no answer. */
	readonly roots: Map<string, Promise<KnownRoot | null>>;
};

export type GateCall = {
	readonly id: string;
	readonly name: string;
	readonly arguments: Readonly<Record<string, unknown>>;
};

/** What the gate uses of the call's task. */
export type GateApi = {
	/** The conversation, as the server names it. */
	readonly conversation: string;
	/** Where the conversation works. */
	readonly location: (context: Context) => Promise<Place | undefined>;
	/** Raises the crossing card from the call. It is never cancelled: so its request is always known. */
	readonly raise: (input: CrossingInput) => Promise<{ readonly request: string; readonly status: string }>;
	/** How the card `request` settled; `undefined`: not yet. */
	readonly settled: (request: string, context: Context) => Promise<RequestSettledValue | undefined>;
	readonly now: () => number;
	/** The first value kept under `name` in the task: `candidate` when there is none. */
	readonly keep: <T extends JsonValue>(name: string, candidate: T, context: Context) => Promise<T>;
	readonly kept: <T extends JsonValue>(name: string, context: Context) => Promise<T | undefined>;
};

export type GateAnswer = {
	readonly block?: string;
	readonly sleep?: { until?: number; signals?: readonly SignalKey<unknown>[] };
};

/** A held call's crossing, as the gate found it. */
type Hold = {
	readonly file: string;
	readonly root: string;
	readonly machine: string;
	readonly entry: IndexEntry;
	/** What the call does (`callKey`). */
	readonly call: string;
};

/** The card that a call waits on, kept in the call's task across wakes. */
type Stage = { readonly request: string; readonly hold: Hold };

/** The gate's answer to `call`: `undefined` lets it go. It never rejects, and never takes longer than `HOOK_MS`. */
export async function beforeEdit(
	env: Env,
	call: GateCall,
	api: GateApi,
	context: Context,
): Promise<GateAnswer | undefined> {
	if (!FILE_TOOLS.has(call.name)) return undefined;
	const { context: bounded, cancel } = withCancel(context);
	const timer = setTimeout(() => cancel(new Error("fallow: the bound of the gate passed")), HOOK_MS);
	try {
		return await awaitWithContext(decideCall(env, call, api, bounded), bounded);
	} catch {
		return undefined;
	} finally {
		clearTimeout(timer);
	}
}

/** Stops the work of a hook whose bound passed. */
function inTime(context: Context): void {
	context.abortSignal?.throwIfAborted();
}

async function decideCall(env: Env, call: GateCall, api: GateApi, context: Context): Promise<GateAnswer | undefined> {
	const commons = env.commons();
	if (commons === undefined) return undefined;
	const raised = await api.kept<Stage>(STAGE, context);
	inTime(context);
	if (raised !== undefined) return again(env, raised, api, context);
	const path = typeof call.arguments.path === "string" ? call.arguments.path : "";
	const { index } = commons;
	if (path === "" || index.mode === "off" || index.changes.length === 0) return undefined;
	if (env.who().private && !commons.privateSessions) return undefined;
	const conversation = api.conversation;
	const place = await api.location(context);
	inTime(context);
	if (place === undefined) return undefined;
	const roots = await rootsFor(env, index, place);
	inTime(context);
	const decision = decide({ ...index, roots }, { conversation, ...place, path });
	if (decision.kind === "pass") return undefined;
	const { file, root, entry } = decision;
	const hold: Hold = { file, root, machine: place.machine, entry, call: callKey(call.name, call.arguments) };
	if (env.told.has(toldKey(conversation, hold))) return undefined;
	return index.mode === "tell" ? tell(env, hold, conversation, context) : ask(env, hold, call, api, context);
}

/**
 * The index's roots, with the root of `place` when the index has none: a session's first edit in a work tree of its
 * own. `knowRoot` asked for it before the edit. Only when that has no answer yet, the call waits for it, for a time.
 */
async function rootsFor(env: Env, index: GateIndex, place: Place): Promise<GateIndex["roots"]> {
	if (rootOf(index.roots, place.machine, place.folder) !== undefined) return index.roots;
	const found = await within(visited(env, place), ANSWER_MS);
	// No run ended there yet: that says nothing against it.
	return found == null ? index.roots : [...index.roots, { ...found, supported: true }];
}

/** The repository of `place`, asked for one time. A folder with no repository can get one, so `null` is not kept. */
function visited(env: Env, place: Place): Promise<KnownRoot | null> {
	const key = `${place.machine}\n${place.folder}`;
	const known = env.roots.get(key);
	if (known !== undefined) return known;
	const commons = env.commons();
	if (commons === undefined) return Promise.resolve(null);
	const asked = commons.visit(place, env.background()).then(
		(root) => root,
		() => null,
	);
	env.roots.set(key, asked);
	void asked.then((root) => {
		if (root === null) env.roots.delete(key);
	});
	return asked;
}

/** Reads the root of the conversation's folder before an edit needs it. It never rejects. */
export async function knowRoot(env: Env, api: Pick<GateApi, "location">, context: Context): Promise<void> {
	try {
		const commons = env.commons();
		if (commons === undefined || commons.index.mode === "off") return;
		if (env.who().private && !commons.privateSessions) return;
		const place = await api.location(context);
		if (place === undefined || rootOf(commons.index.roots, place.machine, place.folder) !== undefined) return;
		await visited(env, place);
	} catch {
		// The hook of the edit asks again.
	}
}

/** What was told: the contract is part of it, so a contract that changes again is told again. */
function toldKey(conversation: string, { entry, file }: Hold): string {
	return [conversation, entry.contract, file].join("|");
}

/** Tells the agent the contract, when the server marks the crossing in time. Else the call goes, and nothing is told. */
async function tell(env: Env, hold: Hold, conversation: string, context: Context): Promise<GateAnswer | undefined> {
	const marked = await within(
		send(env, hold, conversation, { kind: "tell" }, Date.now() + TELL_MS, context).catch(() => undefined),
		ANSWER_MS,
	);
	if (marked === undefined || context.abortSignal?.aborted === true) {
		void note(env, hold, conversation, { kind: "passed" });
		return undefined;
	}
	// The change is gone, or its contract is a newer one that the index does not have yet.
	if (marked === null) return undefined;
	env.told.add(toldKey(conversation, hold));
	return { block: briefFor(hold.entry, hold.file, "tell") };
}

/** Raises the card from the call. The call sleeps until a person answers it. */
async function ask(env: Env, hold: Hold, call: GateCall, api: GateApi, context: Context) {
	const raising = api.raise(cardOf(hold, call));
	let stage: Stage;
	let open: boolean;
	try {
		const { request, status } = await awaitWithContext(raising, context);
		open = status === "open";
		stage = await api.keep<Stage>(STAGE, { request, hold }, context);
		inTime(context);
	} catch (error) {
		// The call goes, so nobody waits for the card.
		void raising.then(({ request }) => env.withdraw(request)).catch(() => {});
		throw error;
	}
	if (!open) return again(env, stage, api, context);
	void note(env, hold, api.conversation, { kind: "hold", request: stage.request });
	return { sleep: { signals: [RequestSettled.key(stage.request)] } };
}

/** The card of a held call. For a Private changer it has no name, no path and no code. */
function cardOf({ entry, file }: Hold, call: GateCall): CrossingInput {
	const { changer } = entry;
	const hidden = changer.name === null;
	return {
		changer: { letter: changer.letter, name: changer.name, person: changer.person },
		export: entry.export,
		changedFile: entry.changedFile,
		line: entry.line,
		before: entry.before,
		after: entry.after,
		others: hidden ? 0 : entry.othersCount,
		call: hidden ? { tool: call.name, file: "", excerpt: "" } : { tool: call.name, file, excerpt: excerptOf(call) },
		askable: hidden || changer.person !== null,
	};
}

/** A pass after the gate held the call: the person's answer, or the owner's. It counts for the contract of the card. */
async function again(env: Env, stage: Stage, api: GateApi, context: Context): Promise<GateAnswer | undefined> {
	const conversation = api.conversation;
	const { hold } = stage;
	const settled = await api.settled(stage.request, context);
	inTime(context);
	if (settled === undefined) return { sleep: { signals: [RequestSettled.key(stage.request)] } };
	const choice = choiceOf(settled);
	if (choice === undefined) {
		// Declined, expired or closed: nobody decided, so the call goes.
		await fact(env, hold, conversation, { kind: "released" });
		return undefined;
	}
	const now = standingOf(env, hold);
	if (now.kind === "gone") return undefined;
	// Only its owner can say something about a Private change.
	const owner = choice === "ask" || hold.entry.changer.name === null;
	if (now.kind === "newer") {
		if (owner || choice !== "adopt") return { block: changedAgain(now.entry, hold.file) };
		// A person chose their contract: the agent gets the newest one, not the one of the card.
		const newest: Hold = { ...hold, entry: now.entry };
		await fact(env, newest, conversation, { kind: "tell" });
		return { block: briefFor(newest.entry, newest.file, "newer") };
	}
	if (owner) return waitForOwner(env, hold, api, context);
	await fact(env, hold, conversation, { kind: "answer", choice, by: "a person" });
	return choice === "adopt" ? { block: briefFor(hold.entry, hold.file, "adopt") } : undefined;
}

/** The person asked the owner of the change: the call looks at the crossing in the live index until it is decided. */
async function waitForOwner(env: Env, hold: Hold, api: GateApi, context: Context): Promise<GateAnswer | undefined> {
	const conversation = api.conversation;
	const asks: GateEvent = { kind: "answer", choice: "ask", by: "a person" };
	const until = await api.kept<number>(ASKED_UNTIL, context);
	inTime(context);
	if (until === undefined) {
		// The first pass: the index may not show the hold yet, so its state decides nothing here.
		const deadline = await api.keep<number>(ASKED_UNTIL, api.now() + ASK_WAIT_MS, context);
		inTime(context);
		await within(note(env, hold, conversation, asks), ANSWER_MS);
		return { sleep: { until: Math.min(api.now() + ASK_POLL_MS, deadline) } };
	}
	const state = env
		.commons()
		?.index.crossings.find(
			(one) => one.role === "consumer" && one.change === hold.entry.key && one.file === hold.file,
		)?.state;
	const waiting = state === undefined || state === "held" || state === "asked";
	if (waiting && api.now() < until) {
		// Not asked yet: the server does not know the answer. It asks the owner once; a repeat does nothing.
		if (state !== "asked") await within(note(env, hold, conversation, asks), ANSWER_MS);
		return { sleep: { until: Math.min(api.now() + ASK_POLL_MS, until) } };
	}
	await fact(env, hold, conversation, { kind: waiting ? "released" : "told" });
	return state === "adopting" ? { block: briefFor(hold.entry, hold.file, "adopt") } : undefined;
}

function standingOf(env: Env, hold: Hold): ReturnType<typeof standing> {
	const index = env.commons()?.index;
	return index === undefined ? { kind: "same" } : standing(index, hold.entry, hold.file);
}

/** Marks the crossing told in this worker, and sends what happened. The answer changes nothing for the call. */
async function fact(env: Env, hold: Hold, conversation: string, event: GateEvent): Promise<void> {
	env.told.add(toldKey(conversation, hold));
	await within(note(env, hold, conversation, event), ANSWER_MS);
}

/** Sends what happened, a few times when the server does not take it. It never rejects. */
async function note(env: Env, hold: Hold, conversation: string, event: GateEvent): Promise<void> {
	for (let tries = 1; tries <= TRIES; tries++) {
		try {
			await send(env, hold, conversation, event, null, env.background());
			return;
		} catch {
			if (tries < TRIES) await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
		}
	}
}

/** Tells the server what the gate did. `undefined`: there is no Commons now. */
async function send(
	env: Env,
	{ entry, file, root, machine, call }: Hold,
	conversation: string,
	event: GateEvent,
	until: number | null,
	context: Context,
): Promise<{ readonly state: string } | null | undefined> {
	const who = env.who();
	return env.commons()?.cross(
		{
			name: who.name,
			private: who.private,
			person: env.person(),
			conversation,
			machine,
			root,
			file,
			changer: entry.changer.session,
			change: entry.key,
			contract: entry.contract,
			call,
			until,
			event,
		},
		context,
	);
}

/** `promise`, or `undefined` after `ms`. */
export async function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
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

/** The choice in how a card settled; `undefined`: nobody chose. */
function choiceOf({ status, result }: RequestSettledValue): Choice | undefined {
	if (status !== "resolved" || typeof result !== "object" || result === null || Array.isArray(result))
		return undefined;
	const { choice } = result;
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
