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
import { beforeEdit, type Env, type GateApi, HOOK_MS, knowRoot, readNow } from "../gating.ts";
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

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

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
		told: new Map(),
		asking: new Set(),
		roots: new Map(),
		stumbles: new Map(),
	};
	const api: Mutable<GateApi> = {
		conversation: "1",
		location: async () => ({ machine: "m1", folder: seen.folder }),
		raise: async (input) => {
			seen.cards.push(input);
			await seen.raise();
			return { request: `card-${seen.cards.length}`, status: "open" };
		},
		settled: async () => seen.settled,
		person: async () => {},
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
