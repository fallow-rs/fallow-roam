// A decision is about one contract. The contract can change again while a person decides, two files can export the same
// name, and Fallow can fail in one work tree and work in another one.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ContractChange } from "../fallow/contract-source.ts";
import { boardOf, indexOf } from "../model/board.ts";
import type { CrossingEvent } from "../model/crossing.ts";
import { decide, standing } from "../model/gate.ts";
import { rootKey } from "../model/paths.ts";
import { DEFAULT_SETTINGS, EMPTY_STORE, type Store } from "../model/schemas.ts";
import { claim, crossingEvent, ensureCrossing, ran, started, untold } from "../model/store.ts";

const ROOT = "/work/a";
const OTHER = "/work/other";
const DIALOG = "web/dialog.tsx";
const V1: ContractChange = {
	file: "p/refund.ts",
	export: "quote",
	before: "quote(b: B): Q",
	after: "quote(b: B, legs: L[]): Q",
	line: 7,
	consumers: [DIALOG],
	status: "changed",
	reason: null,
};
const V2: ContractChange = { ...V1, after: "quote(b: B, legs: L[], at: Date): Q" };
const CALL = { conversation: "1", machine: "m1", folder: ROOT, path: DIALOG };

function claimed(store: Store, session: string, file: string, at: number, call = `call-${at}`, root = ROOT): Store {
	return claim(store, {
		session,
		name: session,
		private: false,
		person: null,
		conversation: "1",
		tool: "edit",
		machine: "m1",
		root,
		repository: `${root}/.git`,
		file,
		call,
		at,
	});
}

function delta(store: Store, changes: readonly ContractChange[], at: number, root = ROOT): Store {
	const key = rootKey("m1", root);
	const outcome = { kind: "delta", version: "4.0.0", complete: true, changes, packages: [] } as const;
	return ran(started(store, key, at - 1), key, outcome, at - 1, at);
}

function fails(store: Store, status: "failed" | "unsupported" | "no-fallow", root: string): Store {
	const outcomes = {
		failed: { kind: "failed", message: "x" },
		unsupported: { kind: "unsupported", version: "3.59.1" },
		"no-fallow": { kind: "no-fallow" },
	} as const;
	return ran(store, rootKey("m1", root), { kind: "status", status: outcomes[status] }, 40, 41);
}

/** Session A made the change V1; session B claims the file that uses it. */
const crossed = (): Store => delta(claimed(claimed(EMPTY_STORE, "sa", V1.file, 1), "sb", DIALOG, 2), [V1], 10);
const only = (store: Store) => Object.values(store.crossings)[0]!;
const index = (store: Store) => indexOf(store, { ...DEFAULT_SETTINGS, gate: "ask" }, "sb");

/** The gate's event about the contract that `seen` has, as the server applies it to `store`. */
function reports(store: Store, seen: Store, event: CrossingEvent): Store {
	const [change] = index(seen).changes;
	const consumer = { session: "sb", name: "sb", private: false, person: null, machine: "m1", root: ROOT };
	const { key, contract } = change!;
	const found = ensureCrossing(store, { changer: "sa", consumer, file: DIALOG, change: key, contract }, 50);
	return found.row === undefined
		? store
		: crossingEvent(found.store, found.row.id, event, { call: "held", told: "1" });
}

const HOLD = { kind: "hold", conversation: "1", request: "r1", file: DIALOG } as const;
const ADOPT = { kind: "answer", choice: "adopt", by: "Jonas", at: 30 } as const;
const ASK = { kind: "answer", choice: "ask", by: "Jonas", at: 30, asked: { person: "Mira", request: "r2" } } as const;

describe("a contract that changes again before the decision", () => {
	it("opens a held crossing again, and Adopt on the earlier contract aligns nothing", () => {
		const v1 = crossed();
		const v2 = delta(reports(v1, v1, HOLD), [V2], 20);
		assert.deepEqual([only(v2).state.kind, only(v2).after, only(v2).told], ["open", V2.after, []]);
		const answered = reports(v2, v1, ADOPT);
		assert.equal(only(answered).state.kind, "open", "the answer was about the earlier contract");
		const edited = claimed(answered, "sb", DIALOG, 31);
		assert.equal(only(edited).state.kind, "open");
		assert.ok(boardOf(edited, DEFAULT_SETTINGS).strips.every((strip) => strip.bay === "crossing"));
		const decision = decide(index(edited), CALL);
		assert.equal(decision.kind === "hold" && decision.entry.after, V2.after, "held again, for the newest one");
	});

	it("opens an asked crossing again, and the owner's answer to the earlier question decides nothing", () => {
		const v1 = crossed();
		const asked = reports(reports(v1, v1, HOLD), v1, ASK);
		assert.equal(only(asked).state.kind, "asked");
		const v2 = delta(asked, [V2], 20);
		assert.equal(only(v2).state.kind, "open");
		const again = reports(reports(v2, v2, HOLD), v2, { ...ASK, asked: { person: "Mira", request: "r9" } });
		const late = crossingEvent(again, only(again).id, {
			kind: "reply",
			request: "r2",
			reply: "adopt",
			by: "Mira",
			at: 32,
		});
		assert.equal(only(late).state.kind, "asked", "still waits for the answer to the new question");
	});

	it("says to a held call whether its contract is the newest one", () => {
		const v1 = crossed();
		const decision = decide(index(v1), CALL);
		assert.ok(decision.kind === "hold");
		assert.deepEqual(standing(index(v1), decision.entry, DIALOG), { kind: "same" });
		const newer = standing(index(delta(v1, [V2], 20)), decision.entry, DIALOG);
		assert.equal(newer.kind === "newer" && newer.entry.after, V2.after);
		assert.deepEqual(standing(index(delta(v1, [], 20)), decision.entry, DIALOG), { kind: "gone" });
	});
});

describe("aligned", () => {
	const adopted = () => reports(crossed(), crossed(), ADOPT);

	it("says whether the edit is the held one, sent again as it was", () => {
		const view = (store: Store) => boardOf(store, DEFAULT_SETTINGS).crossings[0]!.state;
		const again = claimed(adopted(), "sb", DIALOG, 31, "held");
		assert.deepEqual(view(again), { kind: "aligned", same: true });
		assert.deepEqual(view(claimed(again, "sb", DIALOG, 32, "another")), { kind: "aligned", same: false });
	});

	it("does not follow from an edit of a conversation that got no contract", () => {
		const other = claim(adopted(), {
			session: "sb",
			name: "sb",
			private: false,
			person: null,
			conversation: "a subagent",
			tool: "edit",
			machine: "m1",
			root: ROOT,
			repository: `${ROOT}/.git`,
			file: DIALOG,
			call: "x",
			at: 31,
		});
		assert.equal(only(other).state.kind, "adopting");
	});

	it("follows from an answer that came before the hold", () => {
		assert.equal(only(adopted()).state.kind, "adopting");
	});
});

describe("a tell that came too late", () => {
	it("is taken back: the crossing is open, and the next call is held", () => {
		const v1 = crossed();
		const told = reports(v1, v1, { kind: "tell" });
		assert.equal(decide(index(told), CALL).kind, "pass");
		const back = untold(told, only(told).id, { call: "held", told: "1" });
		assert.deepEqual([only(back).state.kind, only(back).told, only(back).calls], ["open", [], []]);
		assert.equal(decide(index(back), CALL).kind, "hold");
	});

	it("leaves what another conversation was told", () => {
		const v1 = crossed();
		const told = reports(v1, v1, { kind: "tell" });
		const back = untold(told, only(told).id, { call: "held", told: "2" });
		assert.deepEqual([only(back).state.kind, only(back).told], ["adopting", ["1"]]);
	});
});

describe("the support of each side", () => {
	const healthy = (store: Store) => delta(claimed(store, "sc", "x.ts", 3, "c", OTHER), [], 12, OTHER);

	for (const status of ["unsupported", "no-fallow"] as const)
		it(`holds nothing for an old change after a ${status} run, also beside a healthy repository`, () => {
			assert.equal(decide(index(healthy(crossed())), CALL).kind, "hold");
			assert.equal(decide(index(fails(crossed(), status, ROOT)), CALL).kind, "pass");
			assert.equal(decide(index(fails(healthy(crossed()), status, ROOT)), CALL).kind, "pass");
		});

	it("still holds for the last good changes after a failed run, and the crossing is stale", () => {
		const store = fails(crossed(), "failed", ROOT);
		assert.equal(decide(index(store), CALL).kind, "hold");
		assert.equal(only(store).stale, true);
	});

	it("is stale until a run of the root of the change is good, whatever another root does", () => {
		const failed = fails(healthy(crossed()), "failed", ROOT);
		const other = delta(failed, [], 50, OTHER);
		assert.equal(only(other).stale, true, "the good run was in another repository");
		assert.equal(only(delta(other, [V1], 60)).stale, false);
		assert.equal(only(fails(delta(failed, [V1], 60), "failed", OTHER)).stale, false, "the other root failed");
	});

	it("is stale when the gate finds it after a failed run", () => {
		const elsewhere = claimed(claimed(EMPTY_STORE, "sa", V1.file, 1), "sb", "notes.md", 2);
		const failed = fails(delta(elsewhere, [V1], 10), "failed", ROOT);
		assert.deepEqual(failed.crossings, {});
		assert.equal(only(reports(failed, failed, { kind: "tell" })).stale, true);
	});

	it("is not stale when a good run finds that the change was taken back", () => {
		const followed = claimed(reports(crossed(), crossed(), { kind: "tell" }), "sb", DIALOG, 31);
		const back = delta(fails(followed, "failed", ROOT), [], 50);
		assert.deepEqual([only(back).undone, only(back).stale], [true, false]);
		const again = delta(fails(back, "failed", ROOT), [], 60);
		assert.deepEqual([only(again).undone, only(again).stale], [true, false]);
	});

	it("is not stale when the session of the change goes on in a work tree that has no run yet", () => {
		const followed = claimed(reports(crossed(), crossed(), { kind: "tell" }), "sb", DIALOG, 31);
		const back = claimed(delta(followed, [], 50), "sa", "notes.md", 55, "c", OTHER);
		const moved = delta(back, [], 60);
		assert.deepEqual([only(moved).undone, only(moved).stale], [true, false], "no run failed");
	});

	it("looks at the root of the call and at the root of the change", () => {
		const tree = "/work/tree";
		const inTree = (store: Store) => {
			const next = claim(store, {
				session: "sb",
				name: "sb",
				private: false,
				person: null,
				conversation: "1",
				tool: "edit",
				machine: "m1",
				root: tree,
				repository: `${ROOT}/.git`,
				file: "notes.md",
				call: "c",
				at: 4,
			});
			return next;
		};
		const call = { ...CALL, folder: tree };
		assert.equal(decide(index(inTree(crossed())), call).kind, "hold", "no run ended in the new work tree yet");
		assert.equal(
			decide(index(fails(inTree(crossed()), "unsupported", tree)), call).kind,
			"pass",
			"the root of the call",
		);
		assert.equal(
			decide(index(fails(inTree(crossed()), "unsupported", ROOT)), call).kind,
			"pass",
			"the root of the change",
		);
	});

	it("still holds when another repository fails", () => {
		assert.equal(decide(index(fails(healthy(crossed()), "unsupported", OTHER)), CALL).kind, "hold");
	});
});

describe("two exports with one name", () => {
	const twin: ContractChange = { ...V1, file: "p/fare.ts", after: "quote(f: F): Q" };
	const store = () => delta(claimed(claimed(crossed(), "sa", twin.file, 3), "sb", DIALOG, 4), [V1, twin], 20);

	it("give two crossings, each with its own contract and its own state", () => {
		const both = store();
		const rows = Object.values(both.crossings);
		assert.deepEqual(rows.map((row) => row.changedFile).sort(), ["p/fare.ts", "p/refund.ts"]);
		assert.equal(boardOf(both, DEFAULT_SETTINGS).crossings.length, 2);
		const first = rows.find((row) => row.changedFile === V1.file)!;
		const told = crossingEvent(both, first.id, { kind: "tell" }, { call: "held", told: "1" });
		const decision = decide(index(told), CALL);
		assert.equal(decision.kind === "hold" && decision.entry.changedFile, twin.file, "the other one still holds");
		const states = Object.values(told.crossings).map((row) => [row.changedFile, row.state.kind]);
		assert.deepEqual(states.sort(), [
			["p/fare.ts", "open"],
			["p/refund.ts", "adopting"],
		]);
	});
});
