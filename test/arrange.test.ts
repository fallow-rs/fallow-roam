// How the board's strips and crossings stand together in the bays, and what a strip and the chip say.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { baysOf, chipOf, diffLines, doingOf, shortNames } from "../model/arrange.ts";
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
		const { clear, aligned, open } = baysOf(
			boardWith({
				strips: [strip("A", { bay: "clear", order: 2 }), strip("B", { bay: "clear", order: 1 })],
				crossings: [crossing("B", "A", { kind: "aligned", by: "agent", at: 1 })],
			}),
		);
		assert.deepEqual(
			clear.map((one) => one.who.letter),
			["B", "A"],
		);
		assert.equal(aligned.length, 1);
		assert.equal(open, 0);
	});
});

describe("doingOf", () => {
	it("says the crossing of a session's own edit before the one of its change", () => {
		const doing = doingOf(strip("B", { bay: "crossing" }), [crossing("B", "C"), crossing("A", "B")]);
		assert.equal(doing.kind === "consumer" && doing.crossing.changer.letter, "A");
	});

	it("says the changed contract of a session at work", () => {
		assert.deepEqual(doingOf(strip("A", { changed: ["quoteRefund"] }), []), {
			kind: "changed",
			exports: ["quoteRefund"],
		});
	});
});

describe("chipOf", () => {
	it("counts the open crossings of the session only", () => {
		const board = boardWith({ strips: [strip("A"), strip("B"), strip("C")], crossings: [crossing("A", "B")] });
		assert.deepEqual(chipOf(board, "session-a"), { kind: "crossing", count: 1 });
		assert.deepEqual(chipOf(board, "session-c"), { kind: "clear" });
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

it("shortNames takes the last part of each package path", () => {
	assert.deepEqual(shortNames(["apps/web", "packages/payments", "ui"]), ["web", "pay", "ui"]);
});
