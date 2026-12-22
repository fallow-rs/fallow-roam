// End to end, the gate: a real server, real session workers, the test model and the stand-in Fallow on PATH. Session A changes
// the contract of `quoteRefund`; session B is about to edit a file that uses it.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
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
	assert.match(first!, /Before: quoteRefund\(booking: Booking\): Quote/);
	assert.match(first!, /After: {2}quoteRefund\(booking: Booking, legs: readonly LegId\[\]\): Quote/);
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
});

it("ask: a person adopts their contract; the agent rewrites the call; the crossing is aligned", async () => {
	scene = await Scene.start({ gate: "ask" });
	const { a } = await changeContract(scene);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."]);
	await scene.send(b);
	const started = performance.now();
	const card = await scene.request("crossing");
	console.log(`MEASURE edit to card: ${Math.round(performance.now() - started)} ms`);
	const input = card.input as { export: string; before: string; after: string; call: { file: string } };
	assert.equal(input.export, "quoteRefund");
	assert.equal(input.call.file, DIALOG);
	assert.match(input.after, /legs/);
	assert.doesNotMatch(dialog(scene), /You get back/, "the call waits for the answer");
	await scene.answer(card.request, { choice: "adopt" });
	const view = await scene.said(b, "Done.");
	const [first] = toolResults(view);
	assert.match(first!, /A person chose: adopt their contract/);
	assert.match(dialog(scene), /booking\.legs\.map/);
	const board = await scene.boardWhen(
		(now) => now.crossings.some((row) => row.state.kind === "aligned"),
		"the aligned crossing",
	);
	assert.equal(board.crossings[0]!.changer.session, a);
});

it("ask: a person proceeds on the old contract; the edit runs and the crossing stays on the board", async () => {
	scene = await Scene.start({ gate: "ask" });
	await changeContract(scene);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, "Done."]);
	await scene.send(b);
	const card = await scene.request("crossing");
	await scene.answer(card.request, { choice: "proceed" });
	const view = await scene.said(b, "Done.");
	assert.doesNotMatch(toolResults(view)[0]!, /blocked/);
	assert.match(dialog(scene), /You get back/);
	const board = await scene.boardWhen(
		(now) => now.crossings.some((row) => row.state.kind === "proceeded"),
		"the proceeded crossing",
	);
	assert.ok(
		board.strips.every((strip) => strip.bay !== "clear"),
		"a proceeded crossing is not clear to land",
	);
});

it("ask: the person asks the owner; the owner's answer reaches the held call", async () => {
	scene = await Scene.start({ gate: "ask" });
	await changeContract(scene);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."]);
	await scene.send(b);
	const card = await scene.request("crossing");
	assert.equal((card.input as { askable: boolean }).askable, true);
	await scene.answer(card.request, { choice: "ask" });
	const question = await scene.request("ask");
	const input = question.input as { export: string; file: string };
	assert.equal(input.export, "quoteRefund");
	assert.equal(input.file, DIALOG);
	await scene.boardWhen((now) => now.crossings.some((row) => row.state.kind === "asked"), "the asked crossing");
	await scene.answer(question.request, { reply: "adopt" });
	const view = await scene.said(b, "Done.");
	assert.match(toolResults(view)[0]!, /adopt their contract/);
	await scene.boardWhen((now) => now.crossings.some((row) => row.state.kind === "aligned"), "aligned");
});
