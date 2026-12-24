// The life of a crossing after the first hold: merges, changes that are taken back, work trees, subagents, sessions
// that stop. A board that only grows, or an "aligned" that is not true, is worse than no board.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ContractChange } from "../fallow/contract-source.ts";
import { boardOf, indexOf } from "../model/board.ts";
import { briefFor, decide, lateNews, noteFor } from "../model/gate.ts";
import { rootKey } from "../model/paths.ts";
import { DEFAULT_SETTINGS, EMPTY_STORE, type Store } from "../model/schemas.ts";
import {
	type Claim,
	claim,
	crossingEvent,
	ensureCrossing,
	type GitView,
	measuredFrom,
	ran,
	started,
} from "../model/store.ts";
import { makerByText } from "../server.ts";

const ROOT = "/work/a";
const TREE = "/work/tree-b";
const DIALOG = "web/dialog.tsx";
const PAGE = "web/page.tsx";
const V1: ContractChange = {
	file: "p/refund.ts",
	export: "quote",
	before: "quote(b: B): Q",
	after: "quote(b: B, legs: L[]): Q",
	line: 7,
	consumers: [DIALOG, PAGE],
	status: "changed",
	reason: null,
};
const HOUR = 3_600_000;

function claimed(store: Store, session: string, file: string, at: number, more: Partial<Claim> = {}): Store {
	return claim(store, {
		session,
		name: session,
		private: false,
		person: null,
		conversation: "1",
		tool: "edit",
		machine: "m1",
		root: ROOT,
		repository: `${ROOT}/.git`,
		file,
		call: `call-${at}`,
		at,
		...more,
	});
}

type Delta = Extract<Parameters<typeof ran>[2], { kind: "delta" }>;

function delta(store: Store, changes: readonly ContractChange[], at: number, more: Partial<Delta> = {}, root = ROOT) {
	const key = rootKey("m1", root);
	const outcome: Delta = { kind: "delta", version: "4.0.0", complete: true, changes, packages: [], ...more };
	return ran(started(store, key, at - 1), key, outcome, at - 1, at);
}

const only = (store: Store) => Object.values(store.crossings)[0]!;
const index = (store: Store, session = "sb") => indexOf(store, DEFAULT_SETTINGS, session);
const call = (path: string, conversation = "1", folder = ROOT) => ({ conversation, machine: "m1", folder, path });
const told = (store: Store, conversation = "1") =>
	crossingEvent(store, only(store).id, { kind: "tell" }, { call: "held", told: conversation });

/** A changed the contract, B edited the dialog in work tree `root`. */
const crossed = (more: Partial<Claim> = {}) =>
	delta(claimed(claimed(EMPTY_STORE, "sa", V1.file, 1), "sb", DIALOG, 2, more), [V1], 10);

describe("one crossing for one change", () => {
	it("has every file of the consumer, and is told one time for all of them", () => {
		const store = told(delta(claimed(crossed(), "sb", PAGE, 11), [V1], 20));
		assert.equal(Object.keys(store.crossings).length, 1);
		assert.deepEqual(Object.keys(only(store).files).sort(), [DIALOG, PAGE]);
		assert.equal(decide(index(store), call(PAGE)).kind, "pass");
	});

	it("is aligned only when each file was edited after the contract was told", () => {
		let store = told(delta(claimed(crossed(), "sb", PAGE, 11), [V1], 20));
		store = claimed(store, "sb", DIALOG, 21);
		assert.equal(only(store).state.kind, "adopting");
		store = claimed(store, "sb", PAGE, 22);
		assert.equal(only(store).state.kind, "aligned");
	});

	it("is not aligned any more while the gate holds an edit of another file", () => {
		const aligned = claimed(told(crossed()), "sb", DIALOG, 21);
		assert.equal(only(aligned).state.kind, "aligned");
		const decision = decide(index(aligned), call(PAGE, "subagent"));
		assert.ok(decision.kind === "hold");
		const { key: change, contract } = decision.entry;
		const consumer = { session: "sb", name: "sb", private: false, person: null, machine: "m1", root: ROOT };
		const held = ensureCrossing(aligned, { changer: "sa", consumer, file: PAGE, change, contract }, 22);
		assert.equal(held.row?.state.kind, "adopting");
		assert.ok(boardOf(held.store, DEFAULT_SETTINGS).strips.every((strip) => strip.bay === "crossing"));
		const followed = claimed(told(held.store, "subagent"), "sb", PAGE, 23, { conversation: "subagent" });
		assert.equal(only(followed).state.kind, "aligned");
	});

	it("holds a subagent that was told nothing, and does not count its edit", () => {
		const store = told(crossed());
		assert.equal(decide(index(store), call(DIALOG, "subagent")).kind, "hold");
		const edited = claimed(store, "sb", DIALOG, 21, { conversation: "subagent" });
		assert.equal(only(edited).state.kind, "adopting");
	});
});

describe("two work trees", () => {
	const apart = () => crossed({ root: TREE });

	it("tells an agent to keep to the old contract while the change is not merged", () => {
		const decision = decide(index(apart()), call(DIALOG, "1", TREE));
		assert.ok(decision.kind === "hold");
		const text = briefFor(decision.entry, DIALOG, "tell");
		assert.match(text, /That change is in another work tree/);
		assert.match(text, /keep to the old one/);
	});

	it("is never aligned before the merge, and starts again after it", () => {
		let store = claimed(told(apart()), "sb", DIALOG, 21, { root: TREE });
		assert.equal(only(store).state.kind, "adopting");
		store = delta(store, [V1], 30, { pending: [] });
		assert.deepEqual([only(store).landed, only(store).state.kind, only(store).told], [true, "open", []]);
		const decision = decide(index(store), call(DIALOG, "1", TREE));
		assert.ok(decision.kind === "hold");
		assert.match(briefFor(decision.entry, DIALOG, "tell"), /That change is merged now/);
		store = claimed(told(store), "sb", DIALOG, 31, { root: TREE });
		assert.equal(only(store).state.kind, "aligned");
	});
});

describe("a change that is merged", () => {
	it("takes its files off the board, and the crossing goes when both sides are merged", () => {
		let store = claimed(told(crossed()), "sb", DIALOG, 21);
		store = delta(store, [V1], 30, { pending: [DIALOG] });
		const [a] = boardOf(store, DEFAULT_SETTINGS).strips;
		assert.deepEqual([a!.claim, a!.changed], [[], []]);
		assert.equal(only(store).landed, true);
		store = delta(store, [V1], 40, { pending: [] });
		assert.deepEqual(store.crossings, {});
	});

	it("is not new to a session that began after it", () => {
		const uuid = (at: number) => {
			const hex = at.toString(16).padStart(12, "0");
			return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-000000000000`;
		};
		const landed = delta(claimed(EMPTY_STORE, uuid(1), V1.file, 1), [V1], 10 * HOUR, { pending: [] });
		const early = claimed(landed, uuid(9 * HOUR), "x.ts", 10 * HOUR + 1);
		assert.equal(decide(index(early, uuid(9 * HOUR)), call(DIALOG)).kind, "hold");
		const late = claimed(landed, uuid(11 * HOUR), "x.ts", 11 * HOUR + 1);
		assert.equal(decide(index(late, uuid(11 * HOUR)), call(DIALOG)).kind, "pass");
	});
});

describe("a change that is taken back", () => {
	const followed = () => claimed(told(crossed()), "sb", DIALOG, 21);

	it("holds the consumer that had followed it, with the sides swapped", () => {
		const store = delta(followed(), [], 30);
		const decision = decide(index(store), call(DIALOG));
		assert.ok(decision.kind === "hold");
		const text = briefFor(decision.entry, DIALOG, "tell");
		assert.match(text, /took back its change of `quote`/);
		assert.match(text, /New contract: «quote\(b: B\): Q»/);
	});

	it("is over when the consumer edited its file again, and at the next run it is gone", () => {
		let store = claimed(told(delta(followed(), [], 30)), "sb", DIALOG, 31);
		assert.equal(only(store).state.kind, "aligned");
		store = delta(store, [], 40);
		assert.deepEqual(store.crossings, {});
	});

	it("leaves nothing for a consumer that had not followed it", () => {
		assert.deepEqual(delta(crossed(), [], 30).crossings, {});
	});

	it("does not follow from a comparison with another commit", () => {
		const at = (commit: string) => ({ measured: { from: { commit, at: 1 }, tip: { commit, at: 1 } } });
		const store = delta(followed(), [V1], 30, at("one"));
		assert.deepEqual(delta(store, [], 40, at("two")).crossings, {});
	});
});

describe("a change found after the consumer's edit", () => {
	it("is news for the conversation that edited, one time", () => {
		const store = crossed();
		const [news] = lateNews(index(store), "1");
		assert.deepEqual(news?.files, [DIALOG]);
		const text = noteFor(news!.entry, news!.files);
		assert.match(text, /about an earlier edit of yours/);
		assert.match(text, /Read web\/dialog\.tsx again/);
		assert.deepEqual(lateNews(index(store), "other"), []);
		assert.deepEqual(lateNews(index(told(store)), "1"), []);
	});
});

describe("a person settles a crossing", () => {
	it("holds nothing more, and leaves the sessions ready to merge", () => {
		const store = crossingEvent(crossed(), only(crossed()).id, { kind: "settle", at: 12 });
		assert.equal(decide(index(store), call(DIALOG)).kind, "pass");
		assert.deepEqual(
			boardOf(store, DEFAULT_SETTINGS).strips.map((strip) => [strip.bay, strip.after]),
			[
				["clear", []],
				["clear", ["A"]],
			],
		);
	});
});

describe("two sessions that wait for each other", () => {
	it("merge together: neither one goes first", () => {
		const back: ContractChange = { ...V1, file: "web/api.ts", export: "open", consumers: ["p/refund.ts"] };
		let store = claimed(claimed(EMPTY_STORE, "sa", V1.file, 1), "sb", DIALOG, 2);
		store = delta(claimed(store, "sb", back.file, 3), [V1, back], 10);
		assert.equal(Object.keys(store.crossings).length, 2);
		const board = boardOf(store, DEFAULT_SETTINGS);
		assert.deepEqual(
			board.strips.map((strip) => [strip.together, strip.after]),
			[
				[true, []],
				[true, []],
			],
		);
		assert.ok(board.crossings.every((row) => row.together));
	});
});

describe("who made a change", () => {
	const change = { export: "quote", before: V1.before, after: V1.after };

	it("is the session whose calls have the new words", () => {
		const editors = [
			{ session: "sa", text: "export function quote(b: B, legs: L[]): Q {" },
			{ session: "sb", text: "const rounded = Math.round(total);" },
		];
		assert.equal(makerByText(change, editors), "sa");
		assert.equal(makerByText(change, [...editors].reverse()), "sa");
	});

	it("is not said when nothing tells them apart", () => {
		const same = { text: "quote legs L" };
		assert.equal(
			makerByText(change, [
				{ session: "sa", ...same },
				{ session: "sb", ...same },
			]),
			undefined,
		);
		assert.equal(makerByText(change, [{ session: "sa", text: "" }]), undefined);
	});

	it("goes before the last editor of the file", () => {
		const store = claimed(claimed(EMPTY_STORE, "sa", V1.file, 1), "sb", V1.file, 2);
		const by = (maker?: Delta["maker"]) =>
			Object.values(delta(store, [V1], 10, maker === undefined ? {} : { maker }).roots)[0]!.changes[0]!.by;
		assert.equal(by(), "sb");
		assert.equal(
			by(() => "sa"),
			"sa",
		);
	});
});

describe("what the board forgets", () => {
	it("is a session with nothing open after half a day, and every session after two weeks", () => {
		const idle = claimed(claimed(EMPTY_STORE, "sa", "x.ts", 1), "sb", "y.ts", 13 * HOUR);
		const merged = delta(idle, [], 13 * HOUR + 1, { pending: [] });
		assert.deepEqual(Object.keys(merged.sessions), ["sb"]);
		const busy = delta(idle, [], 13 * HOUR + 1, { pending: ["x.ts", "y.ts"] });
		assert.deepEqual(Object.keys(busy.sessions), ["sa", "sb"], "work that is not merged stays");
		const old = claimed(idle, "sb", "y.ts", 15 * 24 * HOUR);
		assert.deepEqual(Object.keys(delta(old, [], 15 * 24 * HOUR + 1).sessions), ["sb"]);
	});
});

describe("the commit that changes are measured from", () => {
	const key = rootKey("m1", ROOT);
	const view = (more: Partial<GitView>): GitView => ({ tip: "t1", fork: "f1", pending: [], fromHolds: true, ...more });

	it("stays behind while a session works that began before the base moved", () => {
		let store = claimed(EMPTY_STORE, "sa", V1.file, 1);
		const first = measuredFrom(store, key, view({}), 10);
		assert.equal(first.from?.commit, "f1");
		store = delta(store, [], 10, { measured: first });
		const moved = measuredFrom(store, key, view({ tip: "t2", fork: "t2" }), 20);
		assert.deepEqual([moved.from?.commit, moved.tip], ["f1", { commit: "t2", at: 20 }]);
	});

	it("moves on when that commit is gone, or after three days", () => {
		const store = delta(claimed(EMPTY_STORE, "sa", V1.file, 1), [], 10, {
			measured: { from: { commit: "f1", at: 10 }, tip: { commit: "t1", at: 0 } },
		});
		const gone = measuredFrom(store, key, view({ tip: "t2", fork: "t2", fromHolds: false }), 20);
		assert.equal(gone.from?.commit, "t2");
		const later = measuredFrom(store, key, view({ tip: "t2", fork: "t2" }), 73 * HOUR);
		assert.equal(later.from?.commit, "t2");
	});
});
