// The gate before `edit` and `write`: what one session's worker does with a call that crosses a change.
//
// It fails open. A call waits at most `HOOK_MS` for the gate itself; on a failure, or past the bound, it goes. Nothing
// that arrives after the bound has an effect: a card that nobody waits for is withdrawn, and a crossing that the server
// marked too late is taken back. The worker checks the live index. It asks the server about a new work tree or a
// card that the index does not show.
//
// A call that waits on a card is different: a person was asked about it. When it wakes and the gate can not look, as in
// an update of the plugin, it looks again for a time (`STUMBLES_MAX`), and only then goes.
//
// Conversations in one session share a card for each contract. Only the call that raised the card gets its answer.
// Other conversations check the crossing again. If the server closes the card, the gate checks the crossing again too.
//
// A conversation gets each contract one time. All calls that it wrote before it could read the answer are held: the
// calls of one round, and each file that uses the contract. Then its calls pass. It is advice, not a security boundary:
// an agent can still change a file through the shell.

import { awaitWithContext, type Context, type JsonValue, withCancel } from "@earendil-works/pi-roam/v1";
import { RequestSettled, type RequestSettledValue, type SignalKey } from "@earendil-works/pi-roam/v1/worker";
import { ASK_WAIT_MS, type Choice, type Cross, type CrossingInput, type GateEvent } from "./contract.ts";
import {
	alreadyAsked,
	alsoReached,
	briefFor,
	changedAgain,
	crossingOf,
	decide,
	type IndexEntry,
	isPrivate,
	lateNews,
	noteFor,
	standing,
	stillOpen,
} from "./model/gate.ts";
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

/** The initial interval between checks for an answer, in ms. */
const ASK_POLL_MS = 2_000;

/** The maximum interval between checks for the card of another conversation, in ms. */
const LOOK_MAX_MS = 30_000;

/** Time for a change on the server to reach the worker, in ms. */
const UPDATE_MS = 1_000;

/** Allow time for each attempt to report a decision and for the index update, in ms. */
const DECISION_GRACE_MS = TRIES * ANSWER_MS + (TRIES - 1) * RETRY_MS + UPDATE_MS;

/** A call can retry failed checks for half a minute. */
const STUMBLES_MAX = 15;

/** The longest excerpt of the held call that the card shows. */
const EXCERPT_MAX = 1_200;

/** The memo of a call's task: the card the gate raised for it. A memo keeps its first value. */
const STAGE = commonsPlugin.id("stage");

/** What the server gets as the call of a note that is about no held call. */
const LATE_CALL = "note";

/** The memo of a call's task: until when it waits for the owner of the change. */
const ASKED_UNTIL = commonsPlugin.id("asked-until");

/** When the call first had to wait for another conversation. */
const WAITS_SINCE = commonsPlugin.id("waits-since");

/** The server records only the first change of a card. All its contracts share this reservation. */
type Card = { readonly conversation: string; readonly change: string; request?: string };
type Reservation = Card | { readonly until: number; readonly request: string };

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
	/** Checks a card when the index no longer shows its hold. */
	readonly isOpen: (request: string, context: Context) => Promise<boolean>;
	/**
	 * What the gate told in this worker (`toldKey`). `sent`: the agent did not read it yet, so each call that it sends
	 * now was written without it. The next request to the model makes it `read`.
	 */
	readonly told: Map<string, "sent" | "read">;
	/** The card or the end of the grace period for each contract. */
	readonly asking: Map<string, Reservation>;
	/** The repository of each folder the server was asked about, by `machine\nfolder`; `null`: none, or no answer. */
	readonly roots: Map<string, Promise<KnownRoot | null>>;
	/** How many times in a row a call that waits could not look, by conversation and call. */
	readonly stumbles: Map<string, number>;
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
	/** The person of the conversation's latest input, for the card and the question. */
	readonly person: (context: Context) => Promise<void>;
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
	/** The other changes that the hold is for: a decision counts for them too. */
	readonly also: IndexEntry[];
	/** What the call does (`callKey`). */
	readonly call: string;
	/** What it writes, short, for the owner of the change to read. */
	readonly excerpt: string;
};

/** The card that a call waits on, kept in the call's task across wakes. */
type Stage = { readonly request: string; readonly hold: Hold };

/** A call keeps its own card or the time it first waited for another conversation. */
type Waited = Stage | number;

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
	const name = `${api.conversation}|${call.id}`;
	let waited: Waited | undefined;
	try {
		waited =
			(await awaitWithContext(api.kept<Stage>(STAGE, bounded), bounded)) ??
			(await awaitWithContext(api.kept<number>(WAITS_SINCE, bounded), bounded));
		if (typeof waited === "object") restoreCard(env, waited, api.conversation);
		if (waited !== undefined && env.commons() === undefined) throw new Error("fallow: the Commons is not here now");
		const answer = await awaitWithContext(
			typeof waited === "object"
				? again(env, waited, call, api, bounded)
				: decideCall(env, waited, call, api, bounded),
			bounded,
		);
		env.stumbles.delete(name);
		return answer;
	} catch {
		return waited === undefined ? undefined : later(env, waited, name, api);
	} finally {
		clearTimeout(timer);
	}
}

/** Stops the work of a hook whose bound passed. */
function inTime(context: Context): void {
	context.abortSignal?.throwIfAborted();
}

async function decideCall(
	env: Env,
	since: number | undefined,
	call: GateCall,
	api: GateApi,
	context: Context,
): Promise<GateAnswer | undefined> {
	const found = await crossed(env, call, api, context);
	if (found === undefined || "block" in found) return found;
	const { hold, how } = found;
	const entries = [hold.entry, ...hold.also];
	if (entries.some(({ contract }) => ownsCard(env, contract, api.conversation)))
		return { block: alreadyAsked(hold.file) };
	if (how === "tell") return tell(env, hold, api.conversation, context);
	// No await between the check and the reservation in ask. Several calls can wake together.
	for (const { contract, key } of entries) {
		const card = env.asking.get(contract);
		if (card && "conversation" in card) {
			if (waitsForAnswer(stateOf(env, card.change))) return poll(api, since, context);
			return waitForCard(env, contract, card.request, api, since, context);
		}
		if (card && api.now() < card.until)
			return poll(api, since, context, Math.min(card.until, api.now() + ASK_POLL_MS));
		const index = env.commons()?.index;
		const crossing = index && crossingOf(index, key);
		if (crossing?.state === "asked") return poll(api, since, context);
		// A stored hold can outlive its card if the worker lost the stop report.
		if (crossing?.state === "held" && crossing.request !== card?.request)
			return waitForCard(env, contract, crossing.request, api, since, context);
	}
	return ask(env, hold, call, api, context);
}

function ownsCard(env: Env, contract: string, conversation: string): boolean {
	const card = env.asking.get(contract);
	return card !== undefined && "conversation" in card && card.conversation === conversation;
}

/** Check the request when the index and the worker disagree about a hold. */
async function waitForCard(
	env: Env,
	contract: string,
	request: string | undefined,
	api: GateApi,
	since: number | undefined,
	context: Context,
): Promise<GateAnswer> {
	if (since === undefined || request === undefined) return poll(api, since, context);
	const previous = env.asking.get(contract);
	const open = await env.isOpen(request, context);
	inTime(context);
	if (open || previous !== env.asking.get(contract)) return poll(api, since, context);
	// Only the original task receives the answer. It can still be in the process of a retry.
	const until = api.now() + DECISION_GRACE_MS;
	env.asking.set(contract, { until, request });
	return { sleep: { until } };
}

/** A card can stay open overnight. Increase the interval as the call waits. */
async function poll(api: GateApi, start: number | undefined, context: Context, until?: number): Promise<GateAnswer> {
	const now = api.now();
	const since = start ?? (await api.keep<number>(WAITS_SINCE, now, context));
	inTime(context);
	const interval = Math.min(Math.max((now - since) / 10, ASK_POLL_MS), LOOK_MAX_MS);
	return { sleep: { until: until ?? now + interval } };
}

/** What `call` crosses that its conversation did not read about, or the answer for a call written before it could. */
async function crossed(
	env: Env,
	call: GateCall,
	api: GateApi,
	context: Context,
): Promise<{ readonly block: string } | { readonly hold: Hold; readonly how: "ask" | "tell" } | undefined> {
	const commons = env.commons();
	if (commons === undefined) return undefined;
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
	const decision = decide(
		{ ...index, roots },
		{ conversation, ...place, path },
		(entry) => env.told.get(toldKey(conversation, entry)) === "read",
	);
	if (decision.kind === "pass") {
		if (decision.why !== "told") return undefined;
		return unread(env, conversation, decision.entries, decision.file);
	}
	const { file, root, how, entry, also } = decision;
	// Told, and the index does not have it yet.
	const sent = unread(env, conversation, [entry, ...also], file);
	if (sent !== undefined) return sent;
	const hold: Hold = {
		file,
		root,
		machine: place.machine,
		entry,
		also: [...also],
		call: callKey(call.name, call.arguments),
		excerpt: excerptOf(call),
	};
	return { hold, how };
}

/** Holds a call that the agent wrote before it could read what the gate told about `entries`. */
function unread(
	env: Env,
	conversation: string,
	entries: readonly IndexEntry[],
	file: string,
): { block: string } | undefined {
	const sent = entries.filter((entry) => env.told.get(toldKey(conversation, entry)) === "sent");
	const [first, ...others] = sent.filter((entry) => entry.changer.session === sent[0]?.changer.session);
	return first === undefined ? undefined : { block: briefFor(first, file, "tell", others) };
}

/** The model reads the results of its calls now: what the gate told in them counts from here. */
export function readNow(env: Env, conversation: string): void {
	for (const [key, state] of env.told)
		if (state === "sent" && key.startsWith(`${conversation}|`)) env.told.set(key, "read");
}

/**
 * What to add to the result of a call of `conversation`: a contract that another session changed after the conversation
 * edited a file that uses it. One at a time, and only when the server takes it in time.
 */
export async function lateNote(env: Env, api: GateApi, context: Context): Promise<string | undefined> {
	const commons = env.commons();
	if (commons === undefined || (env.who().private && !commons.privateSessions)) return undefined;
	const conversation = api.conversation;
	const [first] = lateNews(commons.index, conversation).filter(
		({ entry }) => !env.told.has(toldKey(conversation, entry)) && !ownsCard(env, entry.contract, conversation),
	);
	if (first === undefined) return undefined;
	const { entry, files, root } = first;
	const place = await api.location(context);
	if (place === undefined) return undefined;
	const hold: Hold = {
		file: files[0] ?? "",
		root,
		machine: place.machine,
		entry,
		also: [],
		call: LATE_CALL,
		excerpt: "",
	};
	if (!(await tells(env, hold, conversation, context))) return undefined;
	return noteFor(entry, files);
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
function toldKey(conversation: string, { contract, landed }: IndexEntry): string {
	return [conversation, contract, landed ? "merged" : ""].join("|");
}

/** Tells the agent the contract, when the server marks the crossing in time. Else the call goes, and nothing is told. */
async function tell(env: Env, hold: Hold, conversation: string, context: Context): Promise<GateAnswer | undefined> {
	const all = eachOf(hold);
	const took = await Promise.all(all.map((one) => tells(env, one, conversation, context)));
	const [first, ...others] = all.flatMap((one, index) => (took[index] === true ? [one.entry] : []));
	return first === undefined ? undefined : { block: briefFor(first, hold.file, "tell", others) };
}

/** `hold` as one hold for each of its changes. */
const eachOf = (hold: Hold): Hold[] => [hold.entry, ...hold.also].map((entry) => ({ ...hold, entry, also: [] }));

/** Restore the card after a worker restart. Keep any more recent reservation. */
function restoreCard(env: Env, { request, hold }: Stage, conversation: string): void {
	const card = { conversation, change: hold.entry.key, request };
	for (const { contract } of [hold.entry, ...hold.also]) if (!env.asking.has(contract)) env.asking.set(contract, card);
}

/** A late wake must never release the card of a newer call. */
function releaseCard(env: Env, { request, hold }: Stage, until?: number): void {
	for (const { contract } of [hold.entry, ...hold.also]) {
		const card = env.asking.get(contract);
		if (card === undefined || !("conversation" in card) || card.request !== request) continue;
		if (until === undefined) env.asking.delete(contract);
		else env.asking.set(contract, { until, request });
	}
}

/** Whether the server marked in time that the agent gets the contract. */
async function tells(env: Env, hold: Hold, conversation: string, context: Context): Promise<boolean> {
	const marked = await within(
		send(env, hold, conversation, { kind: "tell" }, Date.now() + TELL_MS, context).catch(() => undefined),
		ANSWER_MS,
	);
	if (marked === undefined || context.abortSignal?.aborted === true) {
		void note(env, hold, conversation, { kind: "passed" });
		return false;
	}
	// The change is gone, or its contract is a newer one that the index does not have yet.
	if (marked === null) return false;
	env.told.set(toldKey(conversation, hold.entry), "sent");
	return true;
}

/** Raises the card from the call. The call sleeps until a person answers it. */
async function ask(env: Env, hold: Hold, call: GateCall, api: GateApi, context: Context) {
	const card: Card = { conversation: api.conversation, change: hold.entry.key };
	const entries = [hold.entry, ...hold.also];
	const now = api.now();
	for (const [key, previous] of env.asking) if ("until" in previous && previous.until <= now) env.asking.delete(key);
	for (const { contract } of entries) env.asking.set(contract, card);
	let raising: ReturnType<GateApi["raise"]> | undefined;
	let stage: Stage;
	let open: boolean;
	try {
		// The card and the question to the owner name the person who works in this session.
		await within(api.person(context), ANSWER_MS / 2);
		inTime(context);
		raising = api.raise(cardOf(hold, call, env.person()));
		const { request, status } = await awaitWithContext(raising, context);
		card.request = request;
		open = status === "open";
		stage = await api.keep<Stage>(STAGE, { request, hold }, context);
		inTime(context);
	} catch (error) {
		// The call goes, so nobody waits for the card.
		for (const { contract } of entries) if (env.asking.get(contract) === card) env.asking.delete(contract);
		void raising?.then(({ request }) => env.withdraw(request)).catch(() => {});
		throw error;
	}
	if (!open) return again(env, stage, call, api, context);
	// A new contract or a decision can reach the server before the hold.
	void note(env, hold, api.conversation, { kind: "hold", request: stage.request }).then((taken) => {
		if (taken !== undefined && taken?.state !== "held") void close(env, stage.request);
	});
	return { sleep: { signals: [RequestSettled.key(stage.request)] } };
}

/**
 * The card of a held call. For a Private changer it has no name, no path and no code. When `person` works in both
 * sessions, the card names the session and not the person, and has nobody to ask.
 */
function cardOf({ entry, also, file, excerpt }: Hold, call: GateCall, person: Person | null): CrossingInput {
	const { changer } = entry;
	const hidden = isPrivate(entry);
	const owner = entry.owner !== null && entry.owner === person?.person ? null : changer.person;
	return {
		changer: { letter: changer.letter, name: changer.name, person: owner },
		export: entry.export,
		changedFile: entry.changedFile,
		line: entry.line,
		before: entry.before,
		after: entry.after,
		also: hidden ? [] : also.map(({ export: exported, before, after }) => ({ export: exported, before, after })),
		others: hidden ? 0 : entry.othersCount,
		apart: entry.apart,
		landed: entry.landed,
		undone: entry.undone,
		call: hidden ? { tool: call.name, file: "", excerpt: "" } : { tool: call.name, file, excerpt },
		askable: hidden || owner !== null,
	};
}

/** Closes a card that nobody waits for any more. It never rejects. */
async function close(env: Env, request: string): Promise<void> {
	await within(
		env.withdraw(request).catch(() => {}),
		ANSWER_MS,
	);
}

/** A decline or expiry lets this call pass. A server closure requires a new check. */
async function undecided(
	env: Env,
	hold: Hold,
	status: RequestSettledValue["status"],
	api: GateApi,
	context: Context,
): Promise<GateAnswer | undefined> {
	const now = standingOf(env, hold);
	const mode = env.commons()?.index.mode;
	if (now.kind === "newer") return askAgain(env, hold, now.entry, api);
	const left = now.kind === "gone" ? standingAlso(env, hold) : [];
	if (left[0] !== undefined) return askAgain(env, hold, left[0], api);
	if (now.kind === "same" && mode === "tell") {
		// First the crossing is open again: only an open one can be told.
		void note(env, hold, api.conversation, { kind: "stopped" });
		return tell(env, hold, api.conversation, context);
	}
	if (status === "closed") {
		if (mode === "off") void note(env, hold, api.conversation, { kind: "stopped" });
		return undefined;
	}
	facts(env, eachOf(hold), api.conversation, { kind: "released" });
	return undefined;
}

/** Sends the call back, because `entry` is not what the card was about. The crossing waits for that card no more. */
function askAgain(env: Env, hold: Hold, entry: IndexEntry, api: GateApi): GateAnswer {
	void note(env, hold, api.conversation, { kind: "stopped" });
	return { block: changedAgain(entry, hold.file) };
}

/** After a call that failed: when a person stopped it while it waited, its card closes and the crossing is open again. */
export async function afterFailure(env: Env, api: GateApi, context: Context): Promise<void> {
	const stage = await api.kept<Stage>(STAGE, context);
	if (stage === undefined) return;
	const { request, hold } = stage;
	const settled = await api.settled(request, context);
	if (settled === undefined) await close(env, request);
	releaseCard(env, stage, api.now() + UPDATE_MS);
	if (settled !== undefined && stateOf(env, hold.entry.key) !== "asked") return;
	void note(env, hold, api.conversation, { kind: "stopped" });
}

/** A pass after the gate raised the card. Until the call goes on, no other call raises a card for the same contract. */
async function again(
	env: Env,
	stage: Stage,
	call: GateCall,
	api: GateApi,
	context: Context,
): Promise<GateAnswer | undefined> {
	const settled = await api.settled(stage.request, context);
	inTime(context);
	const answer = (await answerOf(env, stage, settled, api, context)) ?? (await others(env, stage, call, api, context));
	if (answer?.sleep === undefined) {
		const decided = env.told.has(toldKey(api.conversation, stage.hold.entry));
		const grace = settled?.status === "resolved" ? DECISION_GRACE_MS : UPDATE_MS;
		releaseCard(env, stage, decided ? api.now() + grace : undefined);
	}
	return answer;
}

/** Check for an unanswered question or a change that the first card did not cover. */
async function others(
	env: Env,
	stage: Stage,
	call: GateCall,
	api: GateApi,
	context: Context,
): Promise<GateAnswer | undefined> {
	const found = await crossed(env, call, api, context);
	if (found === undefined || "block" in found) return found;
	const { hold, how } = found;
	if (how === "tell") return tell(env, hold, api.conversation, context);
	// Each task keeps only one card. A retry can raise a new one.
	const same = eachOf(stage.hold).some(({ entry }) => entry.contract === hold.entry.contract);
	return { block: (same ? stillOpen : alsoReached)(hold.entry, hold.file) };
}

/** Retry a failed check. After the last attempt only the call that raised the card can close it. */
function later(env: Env, waited: Waited, name: string, api: GateApi): GateAnswer | undefined {
	const count = (env.stumbles.get(name) ?? 0) + 1;
	if (count <= STUMBLES_MAX) {
		env.stumbles.set(name, count);
		return { sleep: { until: api.now() + ASK_POLL_MS } };
	}
	env.stumbles.delete(name);
	if (typeof waited === "number") return undefined;
	const { request, hold } = waited;
	releaseCard(env, waited);
	void close(env, request);
	for (const one of eachOf(hold)) void note(env, one, api.conversation, { kind: "stopped" });
	return undefined;
}

/** What the person's answer, or the owner's, does with the call. It counts for the contract of the card. */
async function answerOf(
	env: Env,
	stage: Stage,
	settled: RequestSettledValue | undefined,
	api: GateApi,
	context: Context,
): Promise<GateAnswer | undefined> {
	const conversation = api.conversation;
	const { hold } = stage;
	if (settled === undefined) {
		// The server closes a card that nobody has to answer any more. A server that stopped before it did leaves it open.
		if (standingOf(env, hold).kind !== "same" || env.commons()?.index.mode !== "ask") void close(env, stage.request);
		return { sleep: { signals: [RequestSettled.key(stage.request)] } };
	}
	const choice = choiceOf(settled);
	if (choice === undefined) return undecided(env, hold, settled.status, api, context);
	const now = standingOf(env, hold);
	const also = standingAlso(env, hold);
	if (now.kind === "gone") return also[0] === undefined ? undefined : askAgain(env, hold, also[0], api);
	// Only its owner can say something about a Private change.
	const owner = choice === "ask" || isPrivate(hold.entry);
	const shownAs = (entry: IndexEntry) => `${entry.contract}|${isPrivate(entry)}`;
	const shown = new Set(eachOf(hold).map(({ entry }) => shownAs(entry)));
	const isNew = (entry: IndexEntry) => !shown.has(shownAs(entry));
	const newest: Hold = { ...hold, entry: now.kind === "newer" ? now.entry : hold.entry, also };
	const newer = [newest.entry, ...also].find(isNew);
	if (newer !== undefined) {
		// The session became Private: the card says more than this one may know, and only the owner can decide now.
		if (owner || choice !== "adopt" || isPrivate(newer)) return askAgain(env, hold, newer, api);
		// A person chose their contract: the agent gets the newest one, not the one of the card.
		for (const one of eachOf(newest))
			fact(env, one, conversation, isNew(one.entry) ? { kind: "tell" } : { kind: "answer", choice, by: "a person" });
		return { block: briefFor(newest.entry, newest.file, "newer", also) };
	}
	const decided: Hold = { ...hold, also };
	if (owner) return waitForOwner(env, decided, api, context);
	facts(env, eachOf(decided), conversation, { kind: "answer", choice, by: "a person" });
	return choice === "adopt" ? { block: briefFor(hold.entry, hold.file, "adopt", also) } : undefined;
}

/** The person asked the owner of the change: the call looks at the crossing in the live index until it is decided. */
async function waitForOwner(env: Env, hold: Hold, api: GateApi, context: Context): Promise<GateAnswer | undefined> {
	const conversation = api.conversation;
	const asks: GateEvent = {
		kind: "answer",
		choice: "ask",
		by: "a person",
		excerpt: hold.excerpt,
		...(hold.also.length === 0 ? {} : { also: hold.also.map(({ key }) => key) }),
	};
	const until = await api.kept<number>(ASKED_UNTIL, context);
	inTime(context);
	if (until === undefined) {
		// The first pass: the index may not show the hold yet, so its state decides nothing here.
		const deadline = await api.keep<number>(ASKED_UNTIL, api.now() + ASK_WAIT_MS, context);
		inTime(context);
		await within(note(env, hold, conversation, asks), ANSWER_MS);
		return { sleep: { until: Math.min(api.now() + ASK_POLL_MS, deadline) } };
	}
	const state = stateOf(env, hold.entry.key);
	const off = env.commons()?.index.mode === "off";
	const waiting = !off && (state === undefined || waitsForAnswer(state));
	if (waiting && api.now() < until) {
		// Not asked yet: the server does not know the answer. It asks the owner once; a repeat does nothing.
		if (state !== "asked") await within(note(env, hold, conversation, asks), ANSWER_MS);
		return { sleep: { until: Math.min(api.now() + ASK_POLL_MS, until) } };
	}
	fact(env, hold, conversation, { kind: waiting || off ? "released" : "told" });
	// The reply of the owner counts for the other changes too.
	const reply: GateEvent =
		state === "adopting"
			? { kind: "tell" }
			: state === "proceeded"
				? { kind: "answer", choice: "proceed", by: "the owner" }
				: { kind: "released" };
	facts(env, eachOf(hold).slice(1), conversation, reply);
	return state === "adopting" ? { block: briefFor(hold.entry, hold.file, "adopt", hold.also) } : undefined;
}

/** The other changes of a hold that still reach its file, each as it is now. */
function standingAlso(env: Env, hold: Hold): IndexEntry[] {
	return eachOf(hold)
		.slice(1)
		.flatMap((one) => {
			const now = standingOf(env, one);
			return now.kind === "gone" ? [] : [now.kind === "newer" ? now.entry : one.entry];
		});
}

/** Whether a crossing in `state` waits for the answer to a card, or for the one of the owner. */
const waitsForAnswer = (state: string | undefined): boolean => state === "held" || state === "asked";

/** The state of a held call's crossing, as the index has it now. */
function stateOf(env: Env, change: string): GateIndex["crossings"][number]["state"] | undefined {
	const index = env.commons()?.index;
	return index === undefined ? undefined : crossingOf(index, change)?.state;
}

function standingOf(env: Env, hold: Hold): ReturnType<typeof standing> {
	const index = env.commons()?.index;
	return index === undefined ? { kind: "same" } : standing(index, hold.entry, hold.file);
}

/**
 * Marks the contract told in this worker, and sends what happened. The call does not wait for the server: a decision is
 * known here, and a slow answer must not undo it.
 */
function fact(env: Env, hold: Hold, conversation: string, event: GateEvent): void {
	env.told.set(toldKey(conversation, hold.entry), "read");
	void note(env, hold, conversation, event);
}

function facts(env: Env, holds: readonly Hold[], conversation: string, event: GateEvent): void {
	for (const hold of holds) fact(env, hold, conversation, event);
}

/** Sends what happened, a few times when the server does not take it. It never rejects. `null`: the server refused it. */
async function note(
	env: Env,
	hold: Hold,
	conversation: string,
	event: GateEvent,
): Promise<{ readonly state: string } | null | undefined> {
	for (let tries = 1; tries <= TRIES; tries++) {
		try {
			return await send(env, hold, conversation, event, null, env.background());
		} catch {
			if (tries < TRIES) await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
		}
	}
	return undefined;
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
