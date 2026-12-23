// How the board's strips and crossings stand together in the bays, and what a strip and the chip say.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	baysOf,
	chipOf,
	diffLines,
	doingOf,
	flowOf,
	IDLE_MS,
	mergeOf,
	packageNames,
	signatureLines,
} from "../model/arrange.ts";
import { boardWith, crossing, strip } from "./board-fixtures.ts";

describe("baysOf", () => {
	it("puts the session of the change, the crossing and the consumer in that order", () => {
		const {
			crossing: groups,
			working,
			open,
		} = baysOf(
			boardWith({
				strips: [strip("A", { bay: "crossing" }), strip("B", { bay: "crossing" }), strip("C")],
				crossings: [crossing("A", "B")],
			}),
		);
		assert.equal(open, 1);
		assert.deepEqual(
			groups.map((group) => group.rows.map((row) => (row.kind === "strip" ? row.strip.who.letter : "x"))),
			[["A", "x", "B"]],
		);
		assert.deepEqual(
			working.map((one) => one.who.letter),
			["C"],
		);
	});

	it("shows a session of two crossings one time, in one group", () => {
		const { crossing: groups } = baysOf(
			boardWith({
				strips: ["A", "B", "C"].map((letter) => strip(letter, { bay: "crossing" })),
				crossings: [crossing("A", "B"), crossing("A", "C")],
			}),
		);
		assert.deepEqual(
			groups.map((group) => group.rows.map((row) => (row.kind === "strip" ? row.strip.who.letter : "x"))),
			[["A", "x", "B", "x", "C"]],
		);
	});

	it("keeps crossings of other sessions in groups of their own", () => {
		const { crossing: groups } = baysOf(
			boardWith({
				strips: ["A", "B", "C", "D"].map((letter) => strip(letter, { bay: "crossing" })),
				crossings: [crossing("A", "B"), crossing("C", "D")],
			}),
		);
		assert.equal(groups.length, 2);
	});

	it("joins two groups that a later crossing ties together", () => {
		const { crossing: groups } = baysOf(
			boardWith({
				strips: ["A", "B", "C", "D"].map((letter) => strip(letter, { bay: "crossing" })),
				crossings: [crossing("A", "B"), crossing("C", "D"), crossing("B", "C")],
			}),
		);
		assert.equal(groups.length, 1);
		assert.equal(groups[0]!.rows.filter((row) => row.kind === "strip").length, 4);
	});

	it("puts sessions that are clear in landing order, with their settled crossing", () => {
		const { clear, done, open } = baysOf(
			boardWith({
				strips: [strip("A", { bay: "clear", order: 2 }), strip("B", { bay: "clear", order: 1 })],
				crossings: [crossing("B", "A", { kind: "aligned", same: false })],
			}),
		);
		assert.deepEqual(
			clear.map((one) => one.who.letter),
			["B", "A"],
		);
		assert.equal(done.length, 1);
		assert.equal(open, 0);
	});
});

describe("doingOf", () => {
	it("says the crossing of a session's own edit before the one of its change", () => {
		const doing = doingOf(
			strip("B", { bay: "crossing" }),
			{ strips: [], crossings: [crossing("B", "C"), crossing("A", "B")] },
			1,
		);
		assert.equal(doing.kind === "consumer" && doing.crossing.changer.letter, "A");
	});

	it("says the changed contract of a session at work", () => {
		const none = { strips: [], crossings: [] };
		assert.deepEqual(doingOf(strip("A", { changed: ["quoteRefund"] }), none, 1), {
			kind: "changed",
			exports: ["quoteRefund"],
		});
		assert.deepEqual(doingOf(strip("A"), none, 1), { kind: "works" });
		assert.deepEqual(doingOf(strip("A"), none, IDLE_MS + 2), { kind: "idle", at: 1 });
	});

	it("says who uses the change of a session", () => {
		const crossings = [crossing("A", "C"), crossing("A", "B")];
		assert.deepEqual(doingOf(strip("A", { bay: "crossing" }), { strips: [], crossings }, 1), {
			kind: "changer",
			letters: ["B", "C"],
		});
	});
});

describe("chipOf", () => {
	it("counts the open crossings of the session only", () => {
		const board = boardWith({ strips: [strip("A"), strip("B"), strip("C")], crossings: [crossing("A", "B")] });
		assert.deepEqual(chipOf(board, "session-a"), { kind: "crossing", count: 1 });
		assert.deepEqual(chipOf(board, "session-c"), { kind: "clear" });
	});

	it("says who must answer, to the session that waits and to the session that is asked", () => {
		const asked = { kind: "asked", person: "Mira", file: "apps/web/src/b.ts", request: "request-1" } as const;
		const board = boardWith({ strips: [strip("A"), strip("B")], crossings: [crossing("A", "B", asked)] });
		assert.deepEqual(chipOf(board, "session-a"), { kind: "answer" });
		assert.deepEqual(chipOf(board, "session-b"), { kind: "waits", person: "Mira" });
	});

	it("never says clear when Fallow gives no contract changes", () => {
		for (const run of [
			{ kind: "no-fallow" },
			{ kind: "unsupported", version: "3.59.1" },
			{ kind: "failed", message: "", output: "" },
		] as const)
			assert.deepEqual(chipOf(boardWith({ run }), "session-a"), { kind: "problem" });
	});
});

it("diffLines reads the signs of an edit and leaves a written file alone", () => {
	assert.deepEqual(diffLines("- a\n+ b", true), [
		{ sign: "-", text: "a" },
		{ sign: "+", text: "b" },
	]);
	assert.deepEqual(diffLines("- a list item", false), [{ sign: " ", text: "- a list item" }]);
});

describe("mergeOf", () => {
	it("says first only when another session waits for the merge", () => {
		const a = strip("A", { bay: "clear" });
		const b = strip("B", { bay: "clear", after: ["A"] });
		assert.deepEqual(mergeOf(a, [a, b]), { kind: "first" });
		assert.deepEqual(mergeOf(b, [a, b]), { kind: "after", letters: ["A"] });
		assert.deepEqual(mergeOf(a, [a]), { kind: "ready" });
		assert.deepEqual(mergeOf(strip("A", { together: true }), []), { kind: "together" });
	});
});

describe("packages", () => {
	it("have the last part of their path as a name, and the full path when two are the same", () => {
		assert.deepEqual(packageNames(["apps/web", "packages/payments", "ui"]), ["web", "payments", "ui"]);
		assert.deepEqual(packageNames(["apps/web", "e2e/web"]), ["apps/web", "e2e/web"]);
	});

	it("give the flow of a strip: what it changed, and what that affects", () => {
		assert.deepEqual(flowOf({ cells: ["reach", "claim", "none"] }, ["apps/web", "packages/payments", "ui"]), {
			from: ["payments"],
			to: ["web"],
		});
	});
});

describe("the two sides of a signature", () => {
	const marked = (before: string | null, after: string | null) =>
		signatureLines(before, after).map(({ sign, text, changed }) => [
			sign,
			changed === undefined ? null : text.slice(...changed),
		]);

	it("marks what the other side lacks, by whole names", () => {
		assert.deepEqual(marked("f(a: Booking): Quote", "f(a: Booking, b: Leg[]): Quote"), [
			["-", null],
			["+", "b: Leg[]"],
		]);
		assert.deepEqual(marked("f(a: Booking): Quote", "f(a: Booked): Quote"), [
			["-", "Booking"],
			["+", "Booked"],
		]);
		assert.deepEqual(marked("f(): number", "f(): numberOrNull"), [
			["-", "number"],
			["+", "numberOrNull"],
		]);
	});

	it("marks nothing when there is one side, or nothing is the same", () => {
		assert.deepEqual(marked("f()", null), [["-", null]]);
		assert.deepEqual(marked("a", "b"), [
			["-", null],
			["+", null],
		]);
	});

	it("shows the part of a long signature that changed", () => {
		const rest = "x: string, ".repeat(100);
		const [before, after] = signatureLines(`f(${rest}y: A)`, `f(${rest}y: A, z: B)`);
		assert.ok(before!.text.length <= 400 && after!.text.length <= 400);
		assert.equal(after!.text.slice(...after!.changed!), "z: B");
	});
});
