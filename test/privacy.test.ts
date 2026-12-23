// What a reader can learn about a Private session once the settings let Private sessions join: from the board (people)
// and from the index (the worker of another session). Not only what a field says, also what two fields say together.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ContractChange } from "../fallow/contract-source.ts";
import { boardOf, indexOf } from "../model/board.ts";
import { decide } from "../model/gate.ts";
import { rootKey } from "../model/paths.ts";
import { type Board, DEFAULT_SETTINGS, EMPTY_STORE, type Store } from "../model/schemas.ts";
import { claim, claimsOf, crossingEvent, forget, ran, started } from "../model/store.ts";
import { questionInput } from "../server.ts";

const SETTINGS = { ...DEFAULT_SETTINGS, privateSessions: true };
const ROOT = "/work/app";
const SECRET = "web/SECRET-dialog.tsx";
const CHANGE: ContractChange = {
	file: "p/refund.ts",
	export: "quoteRefund",
	before: "quoteRefund(b: Booking): Quote",
	after: "quoteRefund(b: Booking, legs: LegId[]): Quote",
	line: 7,
	consumers: ["api/r.ts", SECRET],
	status: "changed",
	reason: null,
};

type Who = { readonly private?: boolean; readonly root?: string };

function claimed(store: Store, session: string, file: string, at: number, who: Who = {}): Store {
	return claim(store, {
		session,
		name: `NAME-${session}`,
		private: who.private ?? false,
		person: { person: `id-${session}`, name: `PERSON-${session}` },
		conversation: `CONVERSATION-${session}`,
		tool: "edit",
		machine: "m1",
		root: who.root ?? ROOT,
		repository: `${ROOT}/.git`,
		file,
		call: `call-${at}`,
		at,
	});
}

function delta(store: Store, changes: readonly ContractChange[], root = ROOT): Store {
	const key = rootKey("m1", root);
	const outcome = { kind: "delta", version: "4.0.0", complete: true, changes, packages: ["api", "p", "web"] } as const;
	return ran(started(store, key, 9), key, outcome, 9, 10);
}

function hide(store: Store, session: string): Store {
	return { ...store, sessions: { ...store.sessions, [session]: { ...store.sessions[session]!, private: true } } };
}

/** Public session A changed `quoteRefund`; Private session B edited one of its consumers. */
function privateConsumer(change = CHANGE): Store {
	const store = claimed(EMPTY_STORE, "sa", change.file, 1);
	return delta(claimed(store, "sb", SECRET, 2, { private: true }), [change]);
}

const stripOf = (board: Board, session: string) => board.strips.find((strip) => strip.who.session === session)!;

/** The paths that the board gives for session A's change and leaves out of its crossing: a reader can subtract too. */
function difference(board: Board): string[] {
	const [crossing] = board.crossings;
	return stripOf(board, "sa").reach.filter((file) => !crossing!.others.includes(file));
}

describe("a Private consumer on the board", () => {
	it("can't be found from the reach of the change and the other files of the crossing", () => {
		const board = boardOf(privateConsumer(), SETTINGS);
		assert.equal(board.crossings.length, 1);
		assert.deepEqual(board.crossings[0]!.files, []);
		assert.notDeepEqual(difference(board), [SECRET]);
	});

	it("gives the same board, whichever consumer the Private session edits", () => {
		const board = (file: string) =>
			boardOf(
				delta(claimed(claimed(EMPTY_STORE, "sa", CHANGE.file, 1), "sb", file, 2, { private: true }), [CHANGE]),
				SETTINGS,
			);
		assert.deepEqual(board(SECRET), board("api/r.ts"));
	});

	it("can't be found when the change has one consumer only", () => {
		const board = boardOf(privateConsumer({ ...CHANGE, consumers: [SECRET] }), SETTINGS);
		assert.equal(stripOf(board, "sa").reachCount, 1, "the count stays");
		assert.doesNotMatch(JSON.stringify(board), /SECRET/);
	});

	it("can't be found when the Private session edits every consumer", () => {
		const board = boardOf(
			delta(claimed(privateConsumer(), "sb", "api/r.ts", 3, { private: true }), [CHANGE]),
			SETTINGS,
		);
		assert.doesNotMatch(JSON.stringify(board), /SECRET|api\/r\.ts/);
	});

	it("shows no package of a Private session, not in its cells and not in the choice of packages", () => {
		const strip = stripOf(boardOf(privateConsumer(), SETTINGS), "sb");
		assert.deepEqual([...new Set(strip.cells)], ["none"]);
		assert.deepEqual(strip.crossingCells, []);
		assert.deepEqual(stripOf(boardOf(privateConsumer(), SETTINGS), "sa").crossingCells, []);
		const alone = delta(claimed(EMPTY_STORE, "sb", SECRET, 1, { private: true }), []);
		assert.deepEqual(boardOf(alone, SETTINGS).packages, []);
	});
});

describe("a session that becomes Private later", () => {
	const crossed = () => {
		const store = delta(claimed(claimed(EMPTY_STORE, "sa", CHANGE.file, 1), "sb", SECRET, 2), [CHANGE]);
		const id = Object.keys(store.crossings)[0]!;
		const held = crossingEvent(store, id, {
			kind: "hold",
			conversation: "CONVERSATION-sb",
			request: "REQUEST-1",
			file: SECRET,
		});
		const asked = crossingEvent(held, id, {
			kind: "answer",
			choice: "ask",
			by: "PERSON-sb",
			at: 11,
			asked: { person: "PERSON-sa", request: "REQUEST-2" },
		});
		const replied = crossingEvent(asked, id, {
			kind: "reply",
			request: "REQUEST-2",
			reply: "adopt",
			by: "PERSON-sa",
			at: 12,
		});
		const aligned = claimed(replied, "sb", SECRET, 13);
		return { held, asked, replied, aligned };
	};

	it("leaves no name of its person in the state of a crossing", () => {
		for (const [name, store] of Object.entries(crossed())) {
			const hidden = JSON.stringify(boardOf(hide(store, "sa"), SETTINGS));
			assert.doesNotMatch(hidden, /PERSON-sa|NAME-sa/, `${name}, the changer hidden`);
			const consumer = JSON.stringify(boardOf(hide(store, "sb"), SETTINGS).crossings);
			assert.doesNotMatch(consumer, /PERSON-sb|NAME-sb|SECRET/, `${name}, the consumer hidden`);
		}
	});

	it("still names the person who was asked while their session is public", () => {
		assert.match(JSON.stringify(boardOf(crossed().asked, SETTINGS).crossings[0]!.state), /PERSON-sa/);
	});

	it("never gives a conversation to the board, and a request of a public session only", () => {
		const { held, asked } = crossed();
		for (const store of Object.values(crossed()))
			assert.doesNotMatch(JSON.stringify(boardOf(store, SETTINGS)), /CONVERSATION-/);
		// The board leads to the card: who may see it is Roam's own check.
		assert.match(JSON.stringify(boardOf(held, SETTINGS)), /REQUEST-1/);
		assert.match(JSON.stringify(boardOf(asked, SETTINGS)), /REQUEST-2/);
		assert.doesNotMatch(JSON.stringify(boardOf(hide(held, "sb"), SETTINGS)), /REQUEST-/, "a card of B");
		assert.doesNotMatch(JSON.stringify(boardOf(hide(asked, "sa"), SETTINGS)), /REQUEST-/, "a question to A");
	});
});

describe("the index of another session's worker", () => {
	/** What the worker of session `session` holds, as text. */
	const read = (store: Store, session: string) => JSON.stringify(indexOf(store, SETTINGS, session));

	it("has no file of a Private consumer beside the public reach of the change", () => {
		const store = claimed(privateConsumer(), "sc", "docs/a.md", 3);
		const { changes, ...rest } = indexOf(store, SETTINGS, "sc");
		assert.deepEqual(changes[0]?.consumers, CHANGE.consumers, "the reach of a public change is public");
		assert.doesNotMatch(JSON.stringify(rest), /SECRET|"sb"/);
		assert.doesNotMatch(JSON.stringify(indexOf(store, SETTINGS, "sa").crossings), /SECRET/, "nor for the changer");
	});

	it("has no path, export or contract of a Private changer, and the gate still holds", () => {
		const store = delta(claimed(claimed(EMPTY_STORE, "sa", CHANGE.file, 1, { private: true }), "sb", SECRET, 2), [
			CHANGE,
		]);
		assert.doesNotMatch(read(store, "sc"), /quoteRefund|refund\.ts|SECRET|api\/r\.ts|NAME-|PERSON-/);
		assert.doesNotMatch(read(store, "sb"), /quoteRefund|refund\.ts|api\/r\.ts|NAME-sa|PERSON-/);
		const call = { session: "sb", conversation: "1", machine: "m1", folder: ROOT, path: SECRET };
		assert.equal(decide(indexOf(store, SETTINGS, "sb"), call).kind, "hold");
		assert.equal(decide(indexOf(store, SETTINGS, "sb"), { ...call, path: "web/other.tsx" }).kind, "pass");
	});

	it("has the crossings of the own session only", () => {
		const store = delta(claimed(claimed(EMPTY_STORE, "sa", CHANGE.file, 1), "sb", SECRET, 2), [CHANGE]);
		assert.equal(indexOf(store, SETTINGS, "sb").crossings.length, 1);
		assert.equal(indexOf(store, SETTINGS, "sc").crossings.length, 0);
	});

	it("has no work tree of a Private session", () => {
		const tree = "/work/SECRET-tree";
		const store = claimed(claimed(EMPTY_STORE, "sa", CHANGE.file, 1), "sb", SECRET, 2, { private: true, root: tree });
		assert.doesNotMatch(read(store, "sa"), /SECRET/);
		assert.match(read(store, "sb"), /SECRET-tree/, "its own worker has it");
	});
});

describe("a failed run in a work tree with a Private session", () => {
	const key = rootKey("m1", ROOT);
	const status = { kind: "failed", message: "Fallow stopped.", output: `Parse error in ${SECRET}` } as const;
	const both = claimed(claimed(EMPTY_STORE, "sa", "README.md", 1), "sb", SECRET, 2, { private: true });

	it("gives no output, also not after the Private session is gone", () => {
		const store = ran(started(both, key, 3), key, { kind: "status", status }, 3, 4);
		for (const one of [store, forget(store, "sb")]) {
			const { run } = boardOf(one, SETTINGS).status;
			assert.doesNotMatch(JSON.stringify(run), /SECRET/);
			assert.match(run.kind === "failed" ? run.message : "", /Fallow stopped\. Its output is not shown/);
		}
	});

	it("gives no output when a session becomes Private after the run", () => {
		const open = claimed(claimed(EMPTY_STORE, "sa", "README.md", 1), "sb", SECRET, 2);
		const store = ran(started(open, key, 3), key, { kind: "status", status }, 3, 4);
		assert.match(JSON.stringify(boardOf(store, SETTINGS).status), /SECRET/, "of public sessions it is shown");
		assert.doesNotMatch(JSON.stringify(boardOf(hide(store, "sb"), SETTINGS).status), /SECRET/);
	});
});

describe("the packages of the board", () => {
	it("come from the claims of public sessions only", () => {
		const store = claimed(claimed(EMPTY_STORE, "sa", CHANGE.file, 1), "sb", SECRET, 2, { private: true });
		const key = rootKey("m1", ROOT);
		assert.deepEqual(claimsOf(store, key, "public"), [CHANGE.file]);
		assert.deepEqual(claimsOf(store, key, "all"), [CHANGE.file, SECRET]);
		assert.deepEqual(claimsOf(store, rootKey("m1", "/other"), "all"), []);
	});
});

describe("the question to the owner of a change", () => {
	const store = claimed(EMPTY_STORE, "sb", SECRET, 1);
	const { export: exported, before, after } = CHANGE;
	const question = {
		crossing: "c",
		changer: "sa",
		file: SECRET,
		export: exported,
		before,
		after,
		also: [],
		excerpt: "SECRET code",
		private: false,
	};

	it("names a public session and shows its edit", () => {
		const input = questionInput(question, store.sessions.sb);
		assert.deepEqual([input.consumer.name, input.consumer.person, input.file], ["NAME-sb", "PERSON-sb", SECRET]);
		assert.equal(input.call.excerpt, "SECRET code");
	});

	it("has nothing of a session that is Private, was Private at the answer, or is gone", () => {
		for (const input of [
			questionInput(question, hide(store, "sb").sessions.sb),
			questionInput({ ...question, private: true }, store.sessions.sb),
			questionInput(question, undefined),
		]) {
			assert.doesNotMatch(JSON.stringify(input), /SECRET|NAME-|PERSON-/);
			assert.equal(input.export, exported, "the owner still sees their own change");
		}
	});
});
