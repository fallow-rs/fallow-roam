// The Commons' model, pure: the crossing state machine, claims and runs into crossings, the board's bays and landing
// order, the privacy of Private sessions, and the gate's decision (hold one time per conversation, else pass).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ContractChange } from "../fallow/contract-source.ts";
import { boardOf, indexOf, landingOrder } from "../model/board.ts";
import { step } from "../model/crossing.ts";
import { briefFor, decide } from "../model/gate.ts";
import { changeKey, contractKey } from "../model/keys.ts";
import { normalize, repoPath, rootKey } from "../model/paths.ts";
import { DEFAULT_SETTINGS, EMPTY_STORE, type Store } from "../model/schemas.ts";
import {
	ACTIVE_MS,
	changesOf,
	claim,
	crossingEvent,
	crossingsOf,
	ensureCrossing,
	forget,
	letterOf,
	newRoot,
	ran,
	started,
} from "../model/store.ts";

const ROOT = "/work/harbourline";
const KEY = rootKey("m1", ROOT);
const PACKAGES = ["apps/api", "apps/web", "packages/fares", "packages/manifest", "packages/payments", "packages/ui"];
const CHANGE: ContractChange = {
	file: "packages/payments/src/refund.ts",
	export: "quoteRefund",
	before: "quoteRefund(booking: Booking): Quote",
	after: "quoteRefund(booking: Booking, legs: LegId[]): Quote",
	line: 7,
	consumers: ["apps/api/src/routes/refunds.ts", "apps/web/src/account/refund-dialog.tsx"],
	status: "changed",
	reason: null,
};

/** The key of the change of session A, as the index gives it. */
const REFUND = changeKey("", "sa", CHANGE.file, CHANGE.export);
const CONTRACT = contractKey("", "sa", CHANGE);

/** Session B is about to edit the refund dialog. */
const DIALOG_CALL = {
	conversation: "1",
	machine: "m1",
	folder: ROOT,
	path: "apps/web/src/account/refund-dialog.tsx",
};

function claimed(
	store: Store,
	session: string,
	file: string,
	at = 1,
	extra: { private?: boolean; root?: string; repository?: string } = {},
): Store {
	return claim(store, {
		session,
		name: session === "sa" ? "Refund partial sailings" : session === "sb" ? "Cancel flow on mobile web" : "Other",
		private: extra.private ?? false,
		person: session === "sa" ? { person: "p-mira", name: "Mira" } : { person: "p-jonas", name: "Jonas" },
		conversation: "1",
		tool: "edit",
		machine: "m1",
		root: extra.root ?? ROOT,
		repository: extra.repository ?? `${ROOT}/.git`,
		file,
		call: `call-${at}`,
		at,
	});
}

function delta(store: Store, changes: readonly ContractChange[], at = 10): Store {
	return ran(
		started(store, KEY, at - 1),
		KEY,
		{ kind: "delta", version: "4.0.0", complete: true, changes, packages: PACKAGES },
		at - 1,
		at,
	);
}

/** Mira's session A changed quoteRefund; Jonas's session B edited a file elsewhere. */
function scene(): Store {
	let store = claimed(EMPTY_STORE, "sa", CHANGE.file, 1);
	store = claimed(store, "sb", "apps/web/src/cancel/summary.tsx", 2);
	return delta(store, [CHANGE]);
}

describe("the crossing state machine", () => {
	it("goes open, held, adopting, aligned", () => {
		let state = step({ kind: "open" }, { kind: "hold", conversation: "1", request: "r1", file: "f" });
		assert.deepEqual(state, { kind: "held", conversation: "1", request: "r1", file: "f" });
		state = step(state, { kind: "answer", choice: "adopt", by: "Jonas", at: 5 });
		assert.deepEqual(state, { kind: "adopting", by: "Jonas" });
		assert.deepEqual(step(state, { kind: "edited", at: 9 }), { kind: "aligned", by: "Jonas", at: 9 });
	});

	it("goes held, asked, then the owner's reply decides", () => {
		const held = step({ kind: "open" }, { kind: "hold", conversation: "1", request: "r1", file: "f" });
		const asked = step(held, {
			kind: "answer",
			choice: "ask",
			by: "Jonas",
			at: 5,
			asked: { person: "Mira", request: "r2" },
		});
		assert.deepEqual(asked, { kind: "asked", person: "Mira", request: "r2", file: "f" });
		assert.deepEqual(step(asked, { kind: "reply", request: "r2", reply: "proceed", by: "Mira", at: 6 }), {
			kind: "proceeded",
			by: "Mira",
			at: 6,
		});
		assert.deepEqual(step(asked, { kind: "reply", request: "r2", reply: "adopt", by: "Mira", at: 6 }), {
			kind: "adopting",
			by: "Mira",
		});
	});

	it("ignores an event that does not apply, and releases a hold with no answer", () => {
		const aligned = { kind: "aligned", by: "Jonas", at: 9 } as const;
		assert.equal(step(aligned, { kind: "hold", conversation: "1", request: "r", file: "f" }), aligned);
		assert.equal(step(aligned, { kind: "released" }), aligned);
		assert.deepEqual(step({ kind: "held", conversation: "1", request: "r", file: "f" }, { kind: "released" }), {
			kind: "open",
		});
		assert.deepEqual(step({ kind: "open" }, { kind: "tell" }), { kind: "adopting", by: "agent" });
	});
});

describe("claims and runs", () => {
	it("gives letters in order of the first claim", () => {
		assert.deepEqual([0, 1, 25, 26, 27].map(letterOf), ["A", "B", "Z", "AA", "AB"]);
		const store = scene();
		assert.equal(store.sessions.sa?.letter, "A");
		assert.equal(store.sessions.sb?.letter, "B");
	});

	it("finds no crossing while the consumer has not claimed a file in the reach", () => {
		assert.deepEqual(scene().crossings, {});
	});

	it("finds a crossing once the consumer claims a file in the reach, and keeps its state on the next run", () => {
		let store = claimed(scene(), "sb", "apps/web/src/account/refund-dialog.tsx", 11);
		store = delta(store, [CHANGE], 20);
		const [row] = Object.values(store.crossings);
		assert.equal(row?.changer, "sa");
		assert.equal(row?.consumer, "sb");
		assert.deepEqual(row?.others, ["apps/api/src/routes/refunds.ts"]);
		store = crossingEvent(store, row!.id, { kind: "hold", conversation: "1", request: "r1", file: "f" });
		store = delta(store, [CHANGE], 30);
		assert.equal(store.crossings[row!.id]?.state.kind, "held");
	});

	it("drops a crossing whose change is gone, and turns one that the consumer had followed", () => {
		let store = claimed(scene(), "sb", "apps/web/src/account/refund-dialog.tsx", 11);
		store = delta(store, [CHANGE], 20);
		const id = Object.keys(store.crossings)[0]!;
		assert.deepEqual(delta(store, [], 30).crossings, {}, "reverted: gone");
		store = crossingEvent(store, id, { kind: "tell" }, { call: "held", told: "1" });
		store = claimed(store, "sb", "apps/web/src/account/refund-dialog.tsx", 25);
		assert.equal(store.crossings[id]?.state.kind, "aligned", "the consumer's edit after adopt aligns it");
		const back = delta(store, [], 30).crossings[id]!;
		assert.deepEqual(
			[back.state.kind, back.undone, back.before, back.after],
			["open", true, CHANGE.after, CHANGE.before],
			"the consumer now uses a contract that is not there",
		);
	});

	it("raises no crossing for an added export or a body-only edit", () => {
		const added: ContractChange = { ...CHANGE, status: "added", before: null };
		let store = claimed(scene(), "sb", "apps/web/src/account/refund-dialog.tsx", 11);
		assert.deepEqual(delta(store, [added], 20).crossings, {});
		store = claimed(store, "sb", "apps/api/src/routes/refunds.ts", 12);
		assert.deepEqual(delta(store, [], 20).crossings, {});
	});

	it("keeps the last good changes when a run fails, marked stale, and the root dirty", () => {
		let store = claimed(scene(), "sb", "apps/web/src/account/refund-dialog.tsx", 11);
		store = delta(store, [CHANGE], 20);
		store = claimed(store, "sa", CHANGE.file, 21);
		store = ran(store, KEY, { kind: "status", status: { kind: "failed", message: "exit 2" } }, 22, 23);
		assert.equal(store.roots[KEY]?.changes.length, 1);
		assert.equal(store.roots[KEY]?.dirtySince, 21);
		assert.equal(Object.values(store.crossings)[0]?.stale, true);
	});

	it("stays marked for a new run after an edit during the run, also when it was marked before", () => {
		const running = started(claimed(EMPTY_STORE, "sa", CHANGE.file, 1), KEY, 2);
		const store = claimed(running, "sb", "README.md", 3);
		const outcome = { kind: "delta", version: "4.0.0", complete: true, changes: [], packages: [] } as const;
		assert.equal(ran(store, KEY, outcome, 2, 4).roots[KEY]?.dirtySince, 3);
		assert.equal(ran(running, KEY, outcome, 2, 4).roots[KEY]?.dirtySince, null);
	});

	it("keeps a work tree with no edit yet for a time: a session can know it from a brief", () => {
		const tree = rootKey("m1", "/work/tree");
		const store = scene();
		const known = {
			...store,
			roots: { ...store.roots, [tree]: newRoot("m1", "/work/tree", `${ROOT}/.git`) },
		};
		const outcome = { kind: "delta", version: "4.0.0", complete: true, changes: [], packages: [] } as const;
		const briefed = ran(started(known, tree, 20), tree, outcome, 20, 21);
		assert.ok(tree in briefed.roots);
		assert.ok(!(tree in delta(briefed, [CHANGE], 22 + ACTIVE_MS).roots), "not for ever");
	});

	it("makes a crossing for the gate before the consumer claims the file", () => {
		const consumer = { session: "sb", name: "B", private: false, person: null, machine: "m1", root: ROOT };
		const made = ensureCrossing(
			scene(),
			{ changer: "sa", consumer, file: CHANGE.consumers[1]!, change: REFUND, contract: CONTRACT },
			15,
		);
		assert.equal(made.row?.state.kind, "open");
		const none = ensureCrossing(
			scene(),
			{ changer: "sa", consumer, file: "apps/web/src/main.ts", change: REFUND, contract: CONTRACT },
			15,
		);
		assert.equal(none.row, undefined, "a file outside the reach");
	});

	it("gives a change to the session that made it, not to a later body edit of the same file", () => {
		let store = claimed(scene(), "sb", CHANGE.file, 11);
		store = delta(store, [CHANGE], 20);
		assert.deepEqual(
			["sa", "sb"].map((session) => changesOf(store, session).length),
			[1, 0],
		);
		const again = { ...CHANGE, after: "quoteRefund(booking: Booking, legs: LegId[], at: Date): Quote" };
		store = delta(store, [again], 30);
		assert.deepEqual(
			["sa", "sb"].map((session) => changesOf(store, session).length),
			[0, 1],
			"a new contract is of the last session that edited the file",
		);
	});

	it("crosses two work trees of one repository, and never two repositories", () => {
		const dialog = CHANGE.consumers[1]!;
		const tree = claimed(scene(), "sb", dialog, 11, { root: "/work/tree-b" });
		assert.equal(Object.keys(delta(tree, [CHANGE], 20).crossings).length, 1);
		const other = claimed(scene(), "sb", dialog, 11, { root: "/work/other", repository: "/work/other/.git" });
		assert.deepEqual(delta(other, [CHANGE], 20).crossings, {});
		assert.deepEqual(Object.keys(other.sessions.sb!.files), [dialog], "its claim starts again there");
	});

	it("opens an aligned crossing again when the contract changes again", () => {
		let store = delta(claimed(scene(), "sb", CHANGE.consumers[1]!, 11), [CHANGE], 20);
		const id = Object.keys(store.crossings)[0]!;
		store = crossingEvent(store, id, { kind: "tell" }, { call: "held", told: "1" });
		store = claimed(store, "sb", CHANGE.consumers[1]!, 25);
		assert.equal(store.crossings[id]?.state.kind, "aligned");
		store = claimed(store, "sa", CHANGE.file, 26);
		store = delta(store, [{ ...CHANGE, after: "quoteRefund(id: string): Quote" }], 30);
		assert.deepEqual([store.crossings[id]?.state.kind, store.crossings[id]?.told], ["open", []]);
	});

	it("forgets a session and its crossings", () => {
		let store = claimed(scene(), "sb", "apps/web/src/account/refund-dialog.tsx", 11);
		store = delta(store, [CHANGE], 20);
		store = forget(store, "sa");
		assert.deepEqual(Object.keys(store.sessions), ["sb"]);
		assert.deepEqual(store.crossings, {});
		assert.deepEqual(crossingsOf(store, 1), {});
	});
});

describe("the board", () => {
	it("puts a crossing's two sessions in the Crossing bay and the others in Working", () => {
		let store = claimed(scene(), "sb", "apps/web/src/account/refund-dialog.tsx", 11);
		store = claimed(store, "sc", "packages/fares/src/season.ts", 12);
		store = delta(store, [CHANGE], 20);
		const board = boardOf(store, DEFAULT_SETTINGS);
		assert.deepEqual(
			board.strips.map((strip) => [strip.who.letter, strip.bay]),
			[
				["A", "crossing"],
				["B", "crossing"],
				["C", "working"],
			],
		);
		const a = board.strips[0]!;
		assert.deepEqual(a.reach, CHANGE.consumers, "the consumers of A's change, B's file among them");
		assert.equal(board.packages[a.cells.indexOf("claim")], "packages/payments");
		assert.equal(board.crossings[0]?.export, "quoteRefund");
		assert.equal(board.status.run.kind, "ok");
	});

	it("moves aligned sessions to Clear to land, the changer first", () => {
		let store = claimed(scene(), "sb", "apps/web/src/account/refund-dialog.tsx", 11);
		store = delta(store, [CHANGE], 20);
		const id = Object.keys(store.crossings)[0]!;
		store = crossingEvent(store, id, { kind: "tell" }, { call: "held", told: "1" });
		store = claimed(store, "sb", "apps/web/src/account/refund-dialog.tsx", 25);
		const board = boardOf(store, DEFAULT_SETTINGS);
		assert.deepEqual(
			board.strips.map((strip) => [strip.who.letter, strip.bay, strip.order]),
			[
				["A", "clear", 1],
				["B", "clear", 2],
			],
		);
	});

	it("orders landing so each changer lands before its consumers", () => {
		const letters: Record<string, string> = { x: "A", y: "B", z: "C" };
		assert.deepEqual(
			landingOrder(
				[
					["z", "x"],
					["x", "y"],
				],
				(s) => letters[s]!,
			),
			["z", "x", "y"],
		);
	});

	it("orders sessions that wait for each other by letter, and before a session that only waits for them", () => {
		const own = (session: string) => session;
		const both = [
			["B", "C"],
			["C", "B"],
		] as const;
		assert.deepEqual(landingOrder(both, own), ["B", "C"]);
		assert.deepEqual(landingOrder([...both, ["C", "A"]], own), ["B", "C", "A"]);
		assert.deepEqual(landingOrder([["D", "C"], ...both, ["C", "A"]], own), ["D", "B", "C", "A"]);
		assert.deepEqual(landingOrder([...both, ["B", "A"]], own), ["B", "C", "A"], "B merges together with C");
		const first = [
			["D", "E"],
			["E", "D"],
		] as const;
		assert.deepEqual(landingOrder([...both, ...first, ["E", "C"], ["B", "A"]], own), ["D", "E", "B", "C", "A"]);
	});

	it("hides a Private session's name, paths and code", () => {
		let store = claimed(EMPTY_STORE, "sa", CHANGE.file, 1, { private: true });
		store = claimed(store, "sb", "apps/web/src/account/refund-dialog.tsx", 2);
		store = delta(store, [CHANGE]);
		const board = boardOf(store, DEFAULT_SETTINGS);
		const a = board.strips[0]!;
		assert.equal(a.who.name, null);
		assert.deepEqual([a.claim, a.reach, a.changed], [[], [], []]);
		assert.equal(a.claimCount, 1, "the count stays");
		const crossing = board.crossings[0]!;
		assert.deepEqual(
			[crossing.changedFile, crossing.before, crossing.after, crossing.export],
			[null, null, null, ""],
		);
		assert.doesNotMatch(crossing.id, /refund/i, "the id says nothing");
		const decision = decide(indexOf(store, DEFAULT_SETTINGS, "sb"), DIALOG_CALL);
		assert.equal(decision.kind, "hold");
		if (decision.kind !== "hold") return;
		const { entry } = decision;
		assert.deepEqual([entry.before, entry.after, entry.changedFile, entry.changer.name], [null, null, null, null]);
		const text = briefFor(entry, "x.tsx", "tell");
		assert.match(text, /A private session/);
		assert.doesNotMatch(text, /quoteRefund|refund\.ts/);
	});

	it("lists what Fallow cannot tell quietly, never for a Private session, and holds nothing for it", () => {
		const unclear: ContractChange = {
			...CHANGE,
			status: "incomplete",
			before: null,
			after: null,
			reason: "inferred_return_type",
		};
		let store = claimed(EMPTY_STORE, "sa", CHANGE.file, 1);
		store = delta(claimed(store, "sb", CHANGE.consumers[1]!, 2), [unclear]);
		const board = boardOf(store, DEFAULT_SETTINGS);
		assert.deepEqual(board.unclear, [{ file: CHANGE.file, export: "quoteRefund", reason: "inferred_return_type" }]);
		assert.deepEqual(board.crossings, []);
		assert.equal(decide(indexOf(store, DEFAULT_SETTINGS, "sb"), DIALOG_CALL).kind, "pass");
		const hidden = delta(claimed(EMPTY_STORE, "sa", CHANGE.file, 1, { private: true }), [unclear]);
		assert.deepEqual(boardOf(hidden, DEFAULT_SETTINGS).unclear, []);
	});
});

describe("the gate", () => {
	const call = DIALOG_CALL;

	it("holds a call on a file in another session's reach", () => {
		const decision = decide(indexOf(scene(), { ...DEFAULT_SETTINGS, gate: "ask" }, "sb"), call);
		assert.equal(decision.kind, "hold");
		assert.equal(decision.kind === "hold" ? decision.entry.export : "", "quoteRefund");
	});

	it("passes the changer's own call, a file outside the reach, a path outside the root, and mode off", () => {
		const index = indexOf(scene(), DEFAULT_SETTINGS, "sb");
		assert.equal(decide(indexOf(scene(), DEFAULT_SETTINGS, "sa"), call).kind, "pass");
		assert.equal(decide(index, { ...call, path: "apps/web/src/main.ts" }).kind, "pass");
		assert.equal(decide(index, { ...call, folder: "/elsewhere", path: "x.ts" }).kind, "pass");
		assert.equal(decide(indexOf(scene(), { ...DEFAULT_SETTINGS, gate: "off" }, "sb"), call).kind, "pass");
	});

	it("passes every call while Fallow gives no contract delta", () => {
		const store = ran(scene(), KEY, { kind: "status", status: { kind: "unsupported", version: "3.59.1" } }, 30, 31);
		const index = indexOf(store, DEFAULT_SETTINGS, "sb");
		assert.deepEqual(decide(index, call), { kind: "pass", why: "unsupported" });
	});

	it("tells each conversation one time, then passes", () => {
		const consumer = { session: "sb", name: "B", private: false, person: null, machine: "m1", root: ROOT };
		const made = ensureCrossing(
			scene(),
			{ changer: "sa", consumer, file: call.path, change: REFUND, contract: CONTRACT },
			15,
		);
		const told = crossingEvent(made.store, made.row!.id, { kind: "tell" }, { call: "held", told: "1" });
		const passed = decide(indexOf(told, DEFAULT_SETTINGS, "sb"), call);
		assert.equal(passed.kind === "pass" && passed.why, "told");
		assert.equal(decide(indexOf(made.store, DEFAULT_SETTINGS, "sb"), { ...call, conversation: "20" }).kind, "hold");
	});

	it("resolves relative and full paths against the conversation's folder", () => {
		assert.equal(repoPath(ROOT, `${ROOT}/apps/web`, "src/x.ts"), "apps/web/src/x.ts");
		assert.equal(repoPath(ROOT, ROOT, `${ROOT}/a/../b.ts`), "b.ts");
		assert.equal(repoPath(ROOT, ROOT, "../outside.ts"), undefined);
		assert.equal(normalize("C:\\a\\.\\b\\..\\c"), "C:/a/c");
	});

	it("words the brief with both sides and what to do", () => {
		const index = indexOf(scene(), DEFAULT_SETTINGS, "sb");
		const decision = decide(index, call);
		assert.equal(decision.kind, "hold");
		if (decision.kind !== "hold") return;
		const text = briefFor(decision.entry, decision.file, "adopt");
		assert.match(text, /Session A "Refund partial sailings" changed the contract of `quoteRefund`/);
		assert.match(text, /New contract: «quoteRefund\(booking: Booking, legs: LegId\[\]\): Quote»/);
		assert.match(text, /A person decided: follow the new contract/);
	});

	it("holds an edit that uses a removed export, and says that it is gone", () => {
		const store = delta(scene(), [{ ...CHANGE, status: "removed", after: null }], 20);
		const decision = decide(indexOf(store, DEFAULT_SETTINGS, "sb"), call);
		assert.equal(decision.kind, "hold");
		if (decision.kind !== "hold") return;
		const text = briefFor(decision.entry, decision.file, "tell");
		assert.match(text, /removed `quoteRefund`/);
		assert.match(text, /New contract: none, the export is gone/);
		assert.doesNotMatch(text, /private/);
	});
});
