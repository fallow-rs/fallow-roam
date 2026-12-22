// The gate of one worker, with a server and a task that the test makes: an answer that fails or comes too late lets the
// edit go and leaves nothing behind, a decision counts for the contract it was about, and a Private change asks its
// owner only.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { BACKGROUND_CONTEXT, type JsonValue } from "@earendil-works/pi-roam/v1";
import type { RequestSettledValue } from "@earendil-works/pi-roam/v1/worker";
import type { Cross, CrossingInput } from "../contract.ts";
import type { ContractChange } from "../fallow/contract-source.ts";
import { beforeEdit, type Env, type GateApi, HOOK_MS, knowRoot } from "../gating.ts";
import { indexOf } from "../model/board.ts";
import { rootKey } from "../model/paths.ts";
import { DEFAULT_SETTINGS, EMPTY_STORE, type GateIndex, type GateMode } from "../model/schemas.ts";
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

function indexWith(change: ContractChange | null, mode: GateMode, hidden = false): GateIndex {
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
	const changes = change === null ? [] : [change];
	const outcome = { kind: "delta", version: "4.0.0", complete: true, changes, packages: [] } as const;
	const index = indexOf(ran(started(store, key, 9), key, outcome, 9, 10), { ...DEFAULT_SETTINGS, gate: mode }, "sb");
	// The own work tree of session B, as the index has it once B claims a file.
	const [root] = index.changes.map(({ repository }) => ({ machine: "m1", root: ROOT, repository, supported: true }));
	return { ...index, roots: root === undefined ? index.roots : [root] };
}

type Reply = { readonly state: string } | null;

/** A worker with a held Commons. `cross`: how the server answers each event. */
function worker(mode: GateMode, options: { hidden?: boolean; cross?: (cross: Cross) => Promise<Reply> } = {}) {
	const { hidden = false, cross = async () => ({ state: "adopting" }) } = options;
	const seen = {
		index: indexWith(V1, mode, hidden),
		events: [] as Cross[],
		cards: [] as CrossingInput[],
		withdrawn: [] as string[],
		visits: 0,
		folder: ROOT,
		memos: new Map<string, JsonValue>(),
		settled: undefined as RequestSettledValue | undefined,
		raise: async () => {},
		visit: async () => null as { machine: string; root: string; repository: string } | null,
	};
	const env: Env = {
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
		told: new Set(),
		roots: new Map(),
	};
	const api: GateApi = {
		conversation: "1",
		location: async () => ({ machine: "m1", folder: seen.folder }),
		raise: async (input) => {
			seen.cards.push(input);
			await seen.raise();
			return { request: `card-${seen.cards.length}`, status: "open" };
		},
		settled: async () => seen.settled,
		now: () => Date.now(),
		keep: async <T extends JsonValue>(name: string, candidate: T) => {
			if (!seen.memos.has(name)) seen.memos.set(name, candidate);
			return seen.memos.get(name) as T;
		},
		kept: async <T extends JsonValue>(name: string) => seen.memos.get(name) as T | undefined,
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

const failures: unknown[] = [];
const note = (error: unknown) => failures.push(error);
process.on("unhandledRejection", note);
afterEach(() => assert.deepEqual(failures.splice(0), [], "no error is left with nobody to take it"));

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
		assert.match((await one.answered("adopt")).answer?.block ?? "", /A person chose: adopt their contract/);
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
			assert.deepEqual(one.kinds(), ["hold"], "the earlier decision is not reported");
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

describe("a Private changer in the Ask mode", () => {
	it("gives a card with no name, no path and no code, and asks the owner only", async () => {
		const one = worker("ask", { hidden: true });
		assert.ok((await one.edit()).answer?.sleep);
		const [card] = one.seen.cards;
		assert.doesNotMatch(JSON.stringify(card), /Secret|Mira|quoteRefund|refund\.ts|dialog\.tsx|booking/);
		assert.equal(card?.askable, true);
		assert.ok((await one.answered("ask")).answer?.sleep, "the call waits for the owner");
		const { event } = one.seen.events.at(-1)!;
		assert.deepEqual(event, { kind: "answer", choice: "ask", by: "a person" });
	});

	it("takes no other choice than to ask", async () => {
		const one = worker("ask", { hidden: true });
		await one.edit();
		assert.ok((await one.answered("proceed")).answer?.sleep);
		assert.deepEqual(one.seen.events.at(-1)?.event, { kind: "answer", choice: "ask", by: "a person" });
	});
});

describe("the root of a new work tree", () => {
	const place = { machine: "m1", root: "/work/tree", repository: indexWith(V1, "tell").changes[0]!.repository };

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
