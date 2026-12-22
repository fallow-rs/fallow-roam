// End to end, the gate that tells the agent: a real server, real session workers, the test model and Fallow on PATH. Session A changes
// the contract of `quoteRefund`; session B is about to edit a file that uses it.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { changeContract, DIALOG, dialog, EDIT_DIALOG_NEW, EDIT_DIALOG_OLD, Scene, toolResults } from "./scene.ts";

let scene: Scene | undefined;

afterEach(async () => {
	await scene?.close();
	scene = undefined;
});

it("tell: the gate tells the agent the new contract one time, then the edit goes and the crossing is aligned", async () => {
	scene = await Scene.start({ gate: "tell" });
	const { a, ms } = await changeContract(scene);
	console.log(`MEASURE change to board: ${Math.round(ms)} ms after the write ended`);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."]);
	await scene.send(b);
	const view = await scene.said(b, "Done.");
	const [first, second] = toolResults(view);
	assert.match(
		first!,
		/Tool call blocked: Fallow Commons: session A "Partial refunds" changed the contract of `quoteRefund`/,
	);
	assert.match(first!, /Before: function quoteRefund\(booking: Booking\): Quote/);
	assert.match(first!, /After: {2}function quoteRefund\(booking: Booking, legs: readonly LegId\[\]\): Quote/);
	assert.doesNotMatch(second!, /blocked/, "told one time, then passed");
	assert.match(dialog(scene), /booking\.legs\.map/);
	const board = await scene.boardWhen(
		(now) => now.crossings.some((row) => row.state.kind === "aligned"),
		"the aligned crossing",
	);
	const [crossing] = board.crossings;
	assert.equal(crossing!.changer.session, a);
	assert.equal(crossing!.consumer.session, b);
	assert.equal(crossing!.file, DIALOG);
	const order = board.strips.filter((strip) => strip.bay === "clear").sort((x, y) => x.order! - y.order!);
	assert.deepEqual(
		order.map((strip) => strip.who.session),
		[a, b],
		"A lands before B",
	);
	assert.deepEqual(scene.changedFiles(), [DIALOG, "packages/payments/src/refund.ts"], "nothing else is written");
});

it("holds the first edit of a session in a second work tree of the repository", async () => {
	scene = await Scene.start({ gate: "tell" });
	const tree = scene.workTree("dialog-copy");
	await changeContract(scene);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."], { folder: tree });
	await scene.send(b);
	const [first, second] = toolResults(await scene.said(b, "Done."));
	assert.match(first!, /changed the contract of `quoteRefund`/);
	assert.doesNotMatch(second!, /blocked/);
	assert.match(dialog(scene, tree), /booking\.legs\.map/);
	assert.doesNotMatch(dialog(scene), /booking\.legs\.map/, "the other work tree is untouched");
	await scene.boardWhen((now) => now.crossings.some((row) => row.state.kind === "aligned"), "aligned");
});

it("tell: the held call sent again is no answer to the contract; another edit is", async () => {
	scene = await Scene.start({ gate: "tell" });
	await changeContract(scene);
	const b = await scene.session("Refund dialog copy", [
		EDIT_DIALOG_OLD,
		EDIT_DIALOG_OLD,
		"Same.",
		EDIT_DIALOG_NEW,
		"Done.",
	]);
	await scene.send(b);
	const [first, second] = toolResults(await scene.said(b, "Same."));
	assert.match(first!, /blocked/);
	assert.doesNotMatch(second!, /blocked/, "told one time, then passed");
	const same = await scene.boardWhen(
		(now) => now.strips.some((strip) => strip.claim.includes(DIALOG)) && !now.status.running,
		"the claim of the same edit",
	);
	assert.equal(same.crossings[0]!.state.kind, "adopting");
	await scene.send(b);
	await scene.said(b, "Done.");
	await scene.boardWhen((now) => now.crossings[0]?.state.kind === "aligned", "aligned");
});

it("holds the first edit in a second work tree when git is slow: the root is read before the edit", async () => {
	scene = await Scene.start({ gate: "tell" });
	const tree = scene.workTree("dialog-copy");
	await changeContract(scene);
	scene.slowGit(1_500);
	const b = await scene.session(
		"Refund dialog copy",
		[callAnswer("bash", { command: "sleep 4" }), EDIT_DIALOG_OLD, "Done."],
		{ folder: tree },
	);
	await scene.send(b);
	const [, held] = toolResults(await scene.said(b, "Done."));
	assert.match(held!, /changed the contract of `quoteRefund`/);
});
