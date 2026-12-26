// The gate of one session worker. Each conversation has its own calls and shares the same server.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { BACKGROUND_CONTEXT, type JsonValue } from "@earendil-works/pi-roam/v1";
import type { RequestSettledValue } from "@earendil-works/pi-roam/v1/worker";
import type { Cross, CrossingInput } from "../contract.ts";
import type { ContractChange } from "../fallow/contract-source.ts";
import { afterFailure, beforeEdit, type Env, type GateApi, HOOK_MS, knowRoot, readNow } from "../gating.ts";
import { indexOf } from "../model/board.ts";
import { step } from "../model/crossing.ts";
import { rootKey } from "../model/paths.ts";
import {
	type CrossingState,
	DEFAULT_SETTINGS,
	EMPTY_STORE,
	type GateIndex,
	type GateMode,
	type IndexCrossing,
} from "../model/schemas.ts";
import { claim, ran, started } from "../model/store.ts";

const ROOT = "/work/a";
const DIALOG = "web/dialog.tsx";
const V1: ContractChange = {
	file: "p/refund.ts",
	export: "quoteRefund",
	before: "quoteRefund(b: B): Q",
	after: "quoteRefund(b: B, legs: L[]): Q",
	line: 7,
	consumers: [DIALOG],
	status: "changed",
	reason: null,
};
const V2: ContractChange = { ...V1, after: "quoteRefund(b: B, legs: L[], at: Date): Q" };
const CALL = {
	id: "c1",
	name: "edit",
	arguments: { path: DIALOG, edits: [{ oldText: "a", newText: "quoteRefund(booking)" }] },
};

function indexWith(
	change: ContractChange | readonly ContractChange[] | null,
	mode: GateMode,
	hidden = false,
): GateIndex {
	const store = claim(EMPTY_STORE, {
		session: "sa",
		name: "Secret name",
		private: hidden,
		person: { person: "p-mira", name: "Mira" },
		conversation: "1",
		tool: "edit",
		machine: "m1",
		root: ROOT,
		repository: `${ROOT}/.git`,
		file: V1.file,
		call: "c",
		at: 1,
	});
	const key = rootKey("m1", ROOT);
	const changes = change === null ? [] : [change].flat();
	const outcome = { kind: "delta", version: "4.0.0", complete: true, changes, packages: [] } as const;
	const index = indexOf(ran(started(store, key, 9), key, outcome, 9, 10), { ...DEFAULT_SETTINGS, gate: mode }, "sb");
	// The own work tree of session B, as the index has it once B claims a file.
	const [root] = index.changes.map(({ repository, tree }) => ({
		machine: "m1",
		root: ROOT,
		repository,
		tree,
		own: true,
		supported: true,
	}));
	return { ...index, roots: root === undefined ? index.roots : [root] };
}

/** Publish the first crossing and the conversations that received its contract. */
function crossedIn(index: GateIndex, state: IndexCrossing["state"], told: string[] = []): GateIndex {
	const { key, changer, export: exported, before, after } = index.changes[0]!;
	const sides = { change: key, other: changer, files: [DIALOG], export: exported, before, after };
	const card = state === "held" ? { request: "card-1" } : {};
	return { ...index, crossings: [{ role: "consumer", ...sides, ...card, state, told, untold: [] }] };
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

type Reply = { readonly state: string } | null;

/** A task keeps the first value of each memo. */
const memosIn = (memos: Map<string, JsonValue>): Pick<GateApi, "keep" | "kept"> => ({
	keep: async <T extends JsonValue>(name: string, candidate: T) => {
		if (!memos.has(name)) memos.set(name, candidate);
		return memos.get(name) as T;
	},
	kept: async <T extends JsonValue>(name: string) => memos.get(name) as T | undefined,
});

/** The server takes each event of an open crossing. */
const takes = async ({ event }: Cross): Promise<Reply> => ({ state: event.kind === "hold" ? "held" : "adopting" });

/** A worker with a held Commons. `cross`: how the server answers each event. */
function worker(mode: GateMode, options: { hidden?: boolean; cross?: (cross: Cross) => Promise<Reply> } = {}) {
	const { hidden = false, cross = takes } = options;
	const seen = {
		index: indexWith(V1, mode, hidden),
		events: [] as Cross[],
		cards: [] as CrossingInput[],
		withdrawn: [] as string[],
		visits: 0,
		now: 0,
		folder: ROOT,
		memos: new Map<string, JsonValue>(),
		settled: undefined as RequestSettledValue | undefined,
		raise: async () => {},
		visit: async () => null as Omit<GateIndex["roots"][number], "supported"> | null,
	};
	const env: Mutable<Env> = {
		commons: () => ({
			index: seen.index,
			privateSessions: true,
			visit: async () => {
				seen.visits++;
				return seen.visit();
			},
			cross: async (one) => {
				seen.events.push(one);
				return cross(one);
			},
		}),
		background: () => BACKGROUND_CONTEXT,
		who: () => ({ name: "B", private: false }),
		person: () => null,
		withdraw: async (request) => void seen.withdrawn.push(request),
		isOpen: async (request) => seen.settled === undefined && !seen.withdrawn.includes(request),
		told: new Map(),
		asking: new Map(),
		roots: new Map(),
		stumbles: new Map(),
	};
	const api: Mutable<GateApi> = {
		conversation: "1",
		location: async () => ({ machine: "m1", folder: seen.folder }),
		raise: async (input) => {
			const id = seen.cards.push(input);
			await seen.raise();
			return { request: `card-${id}`, status: "open" };
		},
		settled: async () => seen.settled,
		person: async () => {},
		now: () => seen.now,
		...memosIn(seen.memos),
	};
	const edit = async () => {
		const at = performance.now();
		const answer = await beforeEdit(env, CALL, api, BACKGROUND_CONTEXT);
		return { answer, ms: performance.now() - at };
	};
	/** A person answers the card, and the call wakes. */
	const answered = (choice: string) => {
		seen.settled = { status: "resolved", result: { choice } };
		return edit();
	};
	const kinds = () => seen.events.map((one) => one.event.kind);
	return { seen, env, api, edit, answered, kinds };
}

/** Another conversation shares the worker and the server. Each call keeps its own memos. */
function peerOf({ env, api, seen }: ReturnType<typeof worker>, conversation = "2", path = DIALOG) {
	const own: Mutable<GateApi> = {
		...api,
		conversation,
		...memosIn(new Map()),
	};
	/** Advance the clock to the next check after each call. */
	const edit = async () => {
		const call = { ...CALL, id: `c${conversation}`, arguments: { ...CALL.arguments, path } };
		const at = seen.now;
		const answer = await beforeEdit(env, call, own, BACKGROUND_CONTEXT);
		const slept = (answer?.sleep?.until ?? at) - at;
		seen.now = Math.max(seen.now, at + slept);
		return { answer, slept };
	};
	return { api: own, edit };
}

const failures: unknown[] = [];
const note = (error: unknown) => failures.push(error);
process.on("unhandledRejection", note);
afterEach(() => assert.deepEqual(failures.splice(0), [], "no error is left with nobody to take it"));

describe("a held call that wakes when the gate can not look", () => {
	it("waits on while the Commons is away, as in an update of the plugin, and then takes the answer", async () => {
		const one = worker("ask");
		assert.ok((await one.edit()).answer?.sleep);
		const { commons } = one.env;
		one.env.commons = () => undefined;
		assert.ok((await one.answered("adopt")).answer?.sleep, "not let go");
		assert.ok((await one.edit()).answer?.sleep);
		one.env.commons = commons;
		assert.match((await one.edit()).answer?.block ?? "", /quoteRefund/);
	});

	it("waits on when a look takes too long", async () => {
		const one = worker("ask");
		await one.edit();
		const { settled } = one.api;
		one.api.settled = () => sleep(1_200).then(() => undefined);
		assert.ok((await one.edit()).answer?.sleep, "not let go");
		one.api.settled = settled;
		assert.match((await one.answered("adopt")).answer?.block ?? "", /quoteRefund/);
	});

	it("goes on after a time, and holds no other call for it", async () => {
		const one = worker("ask");
		await one.edit();
		one.env.commons = () => undefined;
		let looks = 0;
		while ((await one.edit()).answer !== undefined) assert.ok(++looks < 100, "it ends");
		assert.ok(looks > 5, `${looks} looks`);
		assert.equal(one.env.asking.size, 0);
	});

	it("lets a call with no card go at once", async () => {
		const one = worker("ask");
		one.env.commons = () => undefined;
		assert.equal((await one.edit()).answer, undefined);
	});
});

describe("conversations that use one contract", () => {
	it("opens one card when two conversations start their edits together", async () => {
		const one = worker("ask");
		const other = peerOf(one);
		const edits = await Promise.all([one.edit(), other.edit()]);
		assert.equal(one.seen.cards.length, 1);
		assert.equal(edits.filter(({ answer }) => answer?.sleep?.signals).length, 1);
		assert.equal(edits.filter(({ answer }) => answer?.sleep?.until !== undefined).length, 1);
	});

	it("applies one decision for either first caller and each poll order", async () => {
		for (const choice of ["adopt", "proceed"] as const) {
			for (const first of ["main", "helper"]) {
				for (const poll of ["before hold", "held", "before update", "after update"]) {
					const one = worker("ask");
					const other = peerOf(one);
					const [owner, peer] = first === "main" ? [one, other] : [other, one];
					const trace = `${choice}, ${first} first, poll ${poll}`;
					assert.ok((await owner.edit()).answer?.sleep?.signals, trace);
					const [{ conversation, event }] = one.seen.events;
					assert.equal(event.kind, "hold");
					const held = step({ kind: "open" }, { ...event, conversation, file: DIALOG });
					const check = async (state: CrossingState) => {
						one.seen.index = crossedIn(one.seen.index, state.kind);
						const { answer } = await peer.edit();
						assert.ok(answer?.sleep?.until, trace);
					};
					if (poll === "before hold") await check({ kind: "open" });
					if (poll === "held") await check(held);
					one.seen.settled = { status: "resolved", result: { choice } };
					assert.equal((await owner.edit()).answer?.block !== undefined, choice === "adopt", trace);
					const decision = one.seen.events[1]!.event;
					assert.equal(decision.kind, "answer");
					const next = step(held, { ...decision, at: one.seen.now });
					if (poll === "before update") await check(held);
					one.seen.index = crossedIn(one.seen.index, next.kind, [conversation]);
					const { answer } = await peer.edit();
					if (choice === "adopt") assert.match(answer?.block ?? "", /New contract: .*legs/, trace);
					else assert.equal(answer, undefined, trace);
					assert.equal(one.seen.cards.length, 1, trace);
				}
			}
		}
	});

	it("keeps the card open if the hold reaches the server late", async () => {
		const one = worker("ask");
		const peer = peerOf(one);
		one.seen.index = crossedIn(one.seen.index, "open");
		await one.edit();
		for (let look = 0; look < 4; look++) assert.equal((await peer.edit()).slept, 2_000);
		assert.equal(one.seen.cards.length, 1);
	});

	it("allows the server to retry an answer before a peer asks again", async () => {
		let attempts = 0;
		const one = worker("ask", {
			cross: async (cross) => {
				if (cross.event.kind === "answer" && ++attempts === 1) throw new Error("offline");
				return takes(cross);
			},
		});
		const peer = peerOf(one);
		await one.edit();
		one.seen.index = crossedIn(one.seen.index, "held");
		await one.answered("adopt");
		await afterFailure(one.env, one.api, BACKGROUND_CONTEXT);
		one.seen.now += 1_000;
		assert.ok((await peer.edit()).slept > 0, "the first retry is still in flight");
		assert.equal(one.seen.cards.length, 1);
		await sleep(1_100);
		assert.equal(attempts, 2);
		one.seen.index = crossedIn(one.seen.index, "adopting", ["1"]);
		assert.match((await peer.edit()).answer?.block ?? "", /New contract: .*legs/);
	});

	it("lets only one waiter replace a card after the grace period", async () => {
		const one = worker("ask");
		const peers = [peerOf(one), peerOf(one, "3")];
		const wake = () => Promise.all(peers.map((peer) => peer.edit()));
		await one.edit();
		await wake();
		one.seen.settled = { status: "declined" };
		await one.edit();
		one.seen.settled = undefined;
		for (const { slept } of await wake()) assert.equal(slept, 1_000);
		const edits = await wake();
		assert.equal(edits.filter(({ answer }) => answer?.sleep?.signals).length, 1);
		assert.equal(edits.filter(({ slept }) => slept > 0).length, 1);
		assert.equal(one.seen.cards.length, 2);
	});

	/** The main conversation has the card. The helper waits for it. */
	const both = async () => {
		const main = worker("ask");
		const peer = peerOf(main);
		assert.ok((await main.edit()).answer?.sleep?.signals, "the main waits on its card");
		const { answer, slept } = await peer.edit();
		assert.equal(answer?.sleep?.signals, undefined, "the peer has no card");
		assert.ok(slept > 0, "it looks again later");
		main.seen.index = crossedIn(main.seen.index, "held");
		return { main, peer };
	};
	/** The helper can ask only after the grace period. */
	const expectReplacement = async ({ main, peer }: Awaited<ReturnType<typeof both>>) => {
		assert.ok((await peer.edit()).slept > 0);
		assert.equal(main.seen.cards.length, 1);
		assert.ok((await peer.edit()).answer?.sleep?.signals);
		assert.equal(main.seen.cards.length, 2);
	};

	it("holds both edits while the card stays open", async () => {
		const { main, peer } = await both();
		for (let look = 0; look < 50; look++) assert.ok((await peer.edit()).slept > 0);
		assert.equal((await peer.edit()).slept, 30_000, "it looks less often after a time");
		assert.ok((await main.edit()).answer?.sleep);
		assert.equal(main.seen.cards.length, 1);
		assert.deepEqual(main.kinds(), ["hold"]);
		assert.deepEqual(main.seen.withdrawn, []);
	});

	it("gives the helper the new contract after a person chose it", async () => {
		const { main, peer } = await both();
		await main.answered("adopt");
		assert.ok((await peer.edit()).slept > 0, "the server does not have the decision yet");
		main.seen.index = crossedIn(main.seen.index, "adopting", ["1"]);
		assert.match((await peer.edit()).answer?.block ?? "", /New contract: .*legs/);
		assert.equal(main.seen.cards.length, 1);
	});

	it("lets the helper proceed on the old contract", async () => {
		const { main, peer } = await both();
		assert.equal((await main.answered("proceed")).answer, undefined);
		main.seen.index = crossedIn(main.seen.index, "proceeded", ["1"]);
		assert.equal((await peer.edit()).answer, undefined);
		assert.equal(main.seen.cards.length, 1);
	});

	it("asks about the other edit after a person declines the first card", async () => {
		const one = await both();
		one.main.seen.settled = { status: "declined" };
		assert.equal((await one.main.edit()).answer, undefined, "the edit of the main goes");
		one.main.seen.index = crossedIn(one.main.seen.index, "open", ["1"]);
		await expectReplacement(one);
	});

	it("asks about the other edit after a person stops the first call", async () => {
		const one = await both();
		await afterFailure(one.main.env, one.main.api, BACKGROUND_CONTEXT);
		assert.deepEqual(one.main.seen.withdrawn, ["card-1"]);
		await expectReplacement(one);
	});

	it("recovers when the server closes the card before its call wakes", async () => {
		const one = await both();
		one.main.seen.withdrawn.push("card-1");
		one.main.seen.index = crossedIn(one.main.seen.index, "open");
		await expectReplacement(one);
	});

	it("keeps the card after a restart when the helper wakes first", async () => {
		const { main, peer } = await both();
		main.env.asking.clear();
		for (let look = 0; look < 3; look++) assert.ok((await peer.edit()).slept > 0);
		assert.ok((await main.edit()).answer?.sleep?.signals);
		for (let look = 0; look < 5; look++) assert.ok((await peer.edit()).slept > 0);
		assert.equal(main.seen.cards.length, 1);
	});

	it("recovers a stale hold when the worker lost the stop report", async () => {
		const { main, peer } = await both();
		const { commons } = main.env;
		main.env.commons = () => undefined;
		for (let look = 0; look < 16; look++) await main.edit();
		assert.deepEqual(main.seen.withdrawn, ["card-1"]);
		main.env.commons = commons;
		for (let look = 0; look < 5; look++) {
			if ((await peer.edit()).answer?.sleep?.signals) break;
		}
		assert.equal(main.seen.cards.length, 2, "the old card cannot receive an answer");
	});

	it("limits retries when the helper loses access to the Commons", async () => {
		const { main, peer } = await both();
		const { commons } = main.env;
		main.env.commons = () => undefined;
		assert.ok((await peer.edit()).slept > 0, "not let go");
		main.env.commons = commons;
		assert.ok((await peer.edit()).slept > 0, "the card is still open");
		main.env.commons = () => undefined;
		let looks = 0;
		while ((await peer.edit()).answer !== undefined) assert.ok(++looks < 100, "it ends");
		assert.ok(looks > 5, `${looks} looks`);
		assert.equal(main.env.asking.size, 1, "the card of the main stays");
	});

	it("keeps the helper on hold after a timeout", async () => {
		const { peer } = await both();
		const { location } = peer.api;
		peer.api.location = () => sleep(1_200).then(() => undefined);
		assert.ok((await peer.edit()).slept > 0, "not let go");
		peer.api.location = location;
		assert.ok((await peer.edit()).slept > 0);
	});
});

it("blocks a second edit from the same conversation while a person decides", async () => {
	const one = worker("ask");
	await one.edit();
	one.seen.memos.clear();
	assert.match((await one.edit()).answer?.block ?? "", /decides about another edit of yours/);
	assert.equal(one.seen.cards.length, 1);
});

describe("a card that the server closed", () => {
	/** Wake the call after the server closed its card. */
	const closed = async (state: IndexCrossing["state"]) => {
		const one = worker("ask");
		await one.edit();
		one.seen.settled = { status: "closed" };
		one.seen.index = crossedIn(one.seen.index, state);
		return { one, answer: (await one.edit()).answer };
	};

	it("blocks an undecided edit and asks again on retry", async () => {
		const { one, answer } = await closed("open");
		assert.match(answer?.block ?? "", /a person must still decide.*\nSend the same edit again/);
		assert.deepEqual(one.kinds(), ["hold"], "the crossing is not released");
		one.seen.memos.clear();
		one.seen.settled = undefined;
		assert.ok((await one.edit()).answer?.sleep?.signals);
		assert.equal(one.seen.cards.length, 2);
	});

	it("asks again on retry if the index still shows the closed card", async () => {
		const { one, answer } = await closed("held");
		assert.match(answer?.block ?? "", /a person must still decide/);
		one.seen.withdrawn.push("card-1");
		one.seen.settled = undefined;
		const retry = peerOf(one, "1");
		assert.ok((await retry.edit()).slept > 0);
		assert.ok((await retry.edit()).slept > 0);
		assert.ok((await retry.edit()).answer?.sleep?.signals);
		assert.equal(one.seen.cards.length, 2);
	});

	it("uses a decision to adopt the new contract", async () => {
		const { answer } = await closed("adopting");
		assert.match(answer?.block ?? "", /New contract: .*legs/);
	});

	it("uses a decision to proceed on the old contract", async () => {
		assert.equal((await closed("proceeded")).answer, undefined);
	});

	it("closes the card when a decision reaches the server before the hold", async () => {
		const one = worker("ask", { cross: async () => ({ state: "adopting" }) });
		assert.ok((await one.edit()).answer?.sleep);
		await sleep(10);
		assert.deepEqual(one.seen.withdrawn, ["card-1"], "nobody decides about one change twice");
	});
});

describe("a server that does not answer", () => {
	it("tell: a rejected report lets the edit go, and the agent counts as not told", async () => {
		const one = worker("tell", { cross: async () => Promise.reject(new Error("no")) });
		assert.equal((await one.edit()).answer, undefined);
		assert.equal(one.env.told.size, 0);
	});

	it("tell: a slow report lets the edit go within the bound, and takes the late mark back", async () => {
		const one = worker("tell", {
			cross: async ({ event }) => {
				if (event.kind === "tell") await sleep(1_500);
				return { state: "adopting" };
			},
		});
		const { answer, ms } = await one.edit();
		assert.equal(answer, undefined);
		assert.ok(ms < HOOK_MS + 100, `${Math.round(ms)} ms`);
		const [tell] = one.seen.events;
		assert.ok(tell!.until !== null && tell!.until < Date.now() + HOOK_MS, "the server refuses it after a time");
		assert.deepEqual(one.kinds(), ["tell", "passed"]);
		await sleep(1_600);
		assert.equal(one.env.told.size, 0, "the late answer has no effect");
	});

	it("tell: an event that the server refuses holds nothing", async () => {
		const one = worker("tell", { cross: async () => null });
		assert.equal((await one.edit()).answer, undefined);
		assert.equal(one.env.told.size, 0);
	});

	it("ask: a card that comes after the bound is withdrawn, and the call has no stage", async () => {
		const one = worker("ask");
		one.seen.raise = () => sleep(1_100).then(() => {});
		const { answer, ms } = await one.edit();
		assert.equal(answer, undefined);
		assert.ok(ms < HOOK_MS + 100, `${Math.round(ms)} ms`);
		await sleep(500);
		assert.deepEqual(one.seen.withdrawn, ["card-1"]);
		assert.equal(one.seen.memos.size, 0);
		assert.deepEqual(one.kinds(), []);
	});

	it("ask: a rejected card lets the edit go", async () => {
		const one = worker("ask");
		one.seen.raise = () => Promise.reject(new Error("no"));
		assert.equal((await one.edit()).answer, undefined);
	});

	it("ask: a rejected hold report leaves the call on its card, and the answer still counts", async () => {
		const one = worker("ask", { cross: async () => Promise.reject(new Error("no")) });
		assert.ok((await one.edit()).answer?.sleep);
		assert.match((await one.answered("adopt")).answer?.block ?? "", /A person decided: follow the new contract/);
		// The reports are tried again; let them end before the test does.
		await sleep(2_300);
	});
});

describe("a decision about an earlier contract", () => {
	it("Adopt gives the agent the newest contract, and reports that one", async () => {
		const one = worker("ask");
		await one.edit();
		one.seen.index = indexWith(V2, "ask");
		const { answer } = await one.answered("adopt");
		assert.match(answer?.block ?? "", /at: Date/);
		assert.match(answer?.block ?? "", /changed again after that/);
		const last = one.seen.events.at(-1)!;
		assert.deepEqual([last.event.kind, last.contract], ["tell", one.seen.index.changes[0]!.contract]);
	});

	for (const choice of ["proceed", "ask"])
		it(`"${choice}" holds again: the next edit asks about the newest contract`, async () => {
			const one = worker("ask");
			await one.edit();
			one.seen.index = indexWith(V2, "ask");
			assert.match((await one.answered(choice)).answer?.block ?? "", /changed the contract again while a person/);
			assert.deepEqual(one.kinds(), ["hold", "stopped"], "the earlier decision is not reported");
			one.seen.memos.clear();
			assert.ok((await one.edit()).answer?.sleep, "a new card");
			assert.equal(one.seen.cards.at(-1)?.after, V2.after);
		});

	it("lets the call go when the change is gone", async () => {
		const one = worker("ask");
		await one.edit();
		one.seen.index = indexWith(null, "ask");
		assert.equal((await one.answered("adopt")).answer, undefined);
	});

	it("holds again when the contract changes while the owner is asked", async () => {
		const one = worker("ask");
		await one.edit();
		assert.ok((await one.answered("ask")).answer?.sleep);
		one.seen.index = indexWith(V2, "ask");
		assert.match((await one.edit()).answer?.block ?? "", /changed the contract again/);
	});
});

describe("an edit that uses several changed exports", () => {
	const FEE: ContractChange = {
		...V1,
		export: "feeOf",
		before: "feeOf(b: B): number",
		after: "feeOf(b: B): Money",
		line: 20,
	};
	const TAX: ContractChange = {
		...V1,
		export: "taxOf",
		before: "taxOf(b: B): number",
		after: null,
		status: "removed",
		line: null,
	};
	const all = [V1, FEE, TAX];

	it("tell: one hold gives all of them, and the next edit goes", async () => {
		const one = worker("tell");
		one.seen.index = indexWith(all, "tell");
		const text = (await one.edit()).answer?.block ?? "";
		assert.match(text, /changed 3 contracts that web\/dialog\.tsx uses/);
		for (const { export: name } of all) assert.match(text, new RegExp(`\\d\\. \`${name}\`, at p/refund\\.ts`));
		assert.match(text, /none, the export is gone/);
		assert.deepEqual(one.kinds(), ["tell", "tell", "tell"]);
		assert.match((await one.edit()).answer?.block ?? "", /changed 3 contracts/, "a call of the same round");
		readNow(one.env, "1");
		assert.equal((await one.edit()).answer, undefined);
	});

	it("tell: a change that the server refuses is not in the text", async () => {
		const [, fee] = indexWith(all, "tell").changes;
		const one = worker("tell", { cross: async ({ change }) => (change === fee?.key ? null : { state: "adopting" }) });
		one.seen.index = indexWith(all, "tell");
		const text = (await one.edit()).answer?.block ?? "";
		assert.match(text, /changed 2 contracts/);
		assert.doesNotMatch(text, /feeOf/);
	});

	it("ask: one card shows all of them, and the choice counts for each", async () => {
		for (const [choice, kind] of [
			["adopt", "answer"],
			["proceed", "answer"],
		] as const) {
			const one = worker("ask");
			one.seen.index = indexWith(all, "ask");
			assert.ok((await one.edit()).answer?.sleep);
			assert.deepEqual(
				one.seen.cards.map((card) => [card.export, card.also.map((other) => other.export)]),
				[["quoteRefund", ["feeOf", "taxOf"]]],
			);
			const { answer } = await one.answered(choice);
			assert.equal(answer?.block !== undefined, choice === "adopt");
			assert.deepEqual(one.kinds(), ["hold", kind, kind, kind]);
			assert.equal(new Set(one.seen.events.slice(1).map(({ change }) => change)).size, 3);
		}
	});

	it("ask: the owner is asked one time, with the other changes", async () => {
		const one = worker("ask");
		one.seen.index = indexWith(all, "ask");
		await one.edit();
		assert.ok((await one.answered("ask")).answer?.sleep);
		const [, asks] = one.seen.events;
		assert.deepEqual(
			asks?.event.kind === "answer" ? asks.event.also : undefined,
			one.seen.index.changes.slice(1).map(({ key }) => key),
		);
	});

	it("keeps an edit of a second contract on the same card while the owner decides", async () => {
		const one = worker("ask");
		const path = "web/fee.ts";
		one.seen.index = indexWith([V1, { ...FEE, consumers: [DIALOG, path] }], "ask");
		const peer = peerOf(one, "2", path);
		await one.edit();
		await one.answered("ask");
		one.seen.index = crossedIn(one.seen.index, "asked");
		for (let look = 0; look < 4; look++) assert.ok((await peer.edit()).slept > 0);
		assert.equal(one.seen.cards.length, 1);
	});

	it("ask: when another one of them changes again, only a choice for the new contracts stands", async () => {
		const later = [V1, { ...FEE, after: "feeOf(b: B, at: Date): Money" }, TAX];
		const kept = worker("ask");
		kept.seen.index = indexWith(all, "ask");
		await kept.edit();
		kept.seen.index = indexWith(later, "ask");
		assert.match((await kept.answered("proceed")).answer?.block ?? "", /changed the contract again/);
		const adopted = worker("ask");
		adopted.seen.index = indexWith(all, "ask");
		await adopted.edit();
		adopted.seen.index = indexWith(later, "ask");
		assert.match((await adopted.answered("adopt")).answer?.block ?? "", /at: Date[\s\S]*These are the newest ones/);
	});

	it("ask: when the first one is gone, the next edit asks about the others", async () => {
		const one = worker("ask");
		one.seen.index = indexWith(all, "ask");
		await one.edit();
		one.seen.index = indexWith([FEE, TAX], "ask");
		assert.match((await one.answered("adopt")).answer?.block ?? "", /Send the edit again/);
	});
});

describe("a decision that the server takes slowly", () => {
	it("still counts: the reports of several changes do not add up past the bound", async () => {
		const one = worker("ask", {
			cross: async ({ event }) => {
				if (event.kind === "tell" || event.kind === "told") await sleep(450);
				return { state: "adopting" };
			},
		});
		one.seen.index = indexWith([V1, { ...V1, export: "feeOf" }], "ask");
		await one.edit();
		assert.ok((await one.answered("ask")).answer?.sleep);
		const { key: change, changer: other, export: exported, before, after } = one.seen.index.changes[0]!;
		const row = { role: "consumer", change, other, export: exported, before, after } as const;
		one.seen.index = {
			...one.seen.index,
			crossings: [{ ...row, state: "adopting", told: [], untold: [], files: [DIALOG] }],
		};
		const { answer, ms } = await one.edit();
		assert.match(answer?.block ?? "", /A person decided: follow the new contracts/);
		assert.ok(ms < 200, `${Math.round(ms)} ms`);
		await sleep(500);
	});
});

describe("a file that uses the changes of two sessions", () => {
	const both = (mode: GateMode): GateIndex => {
		const index = indexWith([V1, { ...V1, export: "feeOf" }], mode);
		const [first, other] = index.changes;
		return { ...index, changes: [first!, { ...other!, changer: { ...other!.changer, session: "sc", letter: "C" } }] };
	};

	it("ask: a card is about one session, so the edit that goes on is held for the other one", async () => {
		const one = worker("ask");
		one.seen.index = both("ask");
		await one.edit();
		assert.match((await one.answered("proceed")).answer?.block ?? "", /But session C .* changed a contract/);
		one.seen.memos.clear();
		one.seen.settled = undefined;
		assert.ok((await one.edit()).answer?.sleep, "the edit that is sent again gets a card");
		assert.deepEqual(
			one.seen.cards.map((card) => card.changer.letter),
			["A", "C"],
		);
		assert.equal((await one.answered("proceed")).answer, undefined, "both are decided");
	});

	it("tell: the agent gets the second one after it read the first one", async () => {
		const one = worker("tell");
		one.seen.index = both("tell");
		assert.match((await one.edit()).answer?.block ?? "", /quoteRefund/);
		readNow(one.env, "1");
		assert.match((await one.edit()).answer?.block ?? "", /feeOf/);
		readNow(one.env, "1");
		assert.equal((await one.edit()).answer, undefined);
	});
});

describe("a session that becomes Private while a card about its change is open", () => {
	for (const choice of ["adopt", "proceed", "ask"])
		it(`"${choice}" gives nothing of it: the next edit asks its owner`, async () => {
			const one = worker("ask");
			await one.edit();
			one.seen.index = indexWith(V1, "ask", true);
			const text = (await one.answered(choice)).answer?.block ?? "";
			assert.match(text, /A private session/);
			assert.doesNotMatch(text, /quoteRefund|refund\.ts|Secret|Mira/);
			one.seen.memos.clear();
			one.seen.settled = undefined;
			assert.ok((await one.edit()).answer?.sleep);
			assert.equal(one.seen.cards.at(-1)?.changer.name, null);
		});
});

it("Adopt counts for a contract that is the same, also when another one of the card changed", async () => {
	const fee = { ...V1, export: "feeOf" };
	const one = worker("ask");
	one.seen.index = indexWith([V1, fee], "ask");
	await one.edit();
	one.seen.index = indexWith([V1, { ...fee, after: V2.after }], "ask");
	assert.match((await one.answered("adopt")).answer?.block ?? "", /the newest ones/);
	assert.deepEqual(one.kinds(), ["hold", "answer", "tell"]);
});

/** The held call, for the owner to read. */
const EXCERPT = "- a\n+ quoteRefund(booking)";

describe("a Private changer in the Ask mode", () => {
	it("gives a card with no name, no path and no code, and asks the owner only", async () => {
		const one = worker("ask", { hidden: true });
		assert.ok((await one.edit()).answer?.sleep);
		const [card] = one.seen.cards;
		assert.doesNotMatch(JSON.stringify(card), /Secret|Mira|quoteRefund|refund\.ts|dialog\.tsx|booking/);
		assert.equal(card?.askable, true);
		assert.ok((await one.answered("ask")).answer?.sleep, "the call waits for the owner");
		const { event } = one.seen.events.at(-1)!;
		assert.deepEqual(event, { kind: "answer", choice: "ask", by: "a person", excerpt: EXCERPT });
	});

	it("takes no other choice than to ask", async () => {
		const one = worker("ask", { hidden: true });
		await one.edit();
		assert.ok((await one.answered("proceed")).answer?.sleep);
		assert.deepEqual(one.seen.events.at(-1)?.event, {
			kind: "answer",
			choice: "ask",
			by: "a person",
			excerpt: EXCERPT,
		});
	});
});

describe("the root of a new work tree", () => {
	const { repository } = indexWith(V1, "tell").changes[0]!;
	const place = { machine: "m1", root: "/work/tree", repository, tree: "tree-b", own: true };

	it("is read before the edit, so the gate asks the server nothing", async () => {
		const one = worker("tell");
		one.seen.folder = "/work/tree";
		one.seen.visit = () => sleep(1_000).then(() => place);
		await knowRoot(one.env, one.api, BACKGROUND_CONTEXT);
		const { answer, ms } = await one.edit();
		assert.match(answer?.block ?? "", /quoteRefund/);
		assert.equal(one.seen.visits, 1);
		assert.ok(ms < 400, `${Math.round(ms)} ms`);
	});

	it("is read in the gate only when it is not known yet, for a time", async () => {
		const one = worker("tell");
		one.seen.folder = "/work/tree";
		one.seen.visit = () => sleep(1_000).then(() => place);
		const { answer, ms } = await one.edit();
		assert.equal(answer, undefined);
		assert.ok(ms < HOOK_MS, `${Math.round(ms)} ms`);
		await sleep(700);
		assert.match((await one.edit()).answer?.block ?? "", /quoteRefund/, "the next edit has it");
	});
});

it("names the session and not the person, and asks nobody, when one person works in both sessions", async () => {
	const one = worker("ask");
	one.env.person = () => ({ person: "p-mira", name: "Mira" });
	await one.edit();
	const [card] = one.seen.cards;
	assert.deepEqual(card?.changer, { letter: "A", name: "Secret name", person: null });
	assert.equal(card?.askable, false);
	const other = worker("ask");
	other.env.person = () => ({ person: "p-jonas", name: "Jonas" });
	await other.edit();
	assert.equal(other.seen.cards[0]?.changer.person, "Mira");
	assert.equal(other.seen.cards[0]?.askable, true);
});
