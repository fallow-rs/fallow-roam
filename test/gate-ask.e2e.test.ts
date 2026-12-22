// End to end, the gate that asks a person: a real server, real session workers, the test model and Fallow on PATH. Session A changes
// the contract of `quoteRefund`; session B is about to edit a file that uses it.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import {
	CHANGE_AGAIN,
	CHANGE_CONTRACT,
	changeContract,
	DIALOG,
	dialog,
	EDIT_DIALOG_NEW,
	EDIT_DIALOG_OLD,
	Scene,
	toolResults,
} from "./scene.ts";

let scene: Scene | undefined;

afterEach(async () => {
	await scene?.close();
	scene = undefined;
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

it("ask: the contract changes again while the card is open; Adopt gives the newest one, and only that one aligns", async () => {
	scene = await Scene.start({ gate: "ask" });
	const { a } = await changeContract(scene, [CHANGE_AGAIN, "Again."]);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."]);
	await scene.send(b);
	const card = await scene.request("crossing");
	await scene.send(a);
	await scene.said(a, "Again.");
	await scene.boardWhen((now) => /at: Date/.test(now.crossings[0]?.after ?? ""), "the newest contract");
	await scene.answer(card.request, { choice: "adopt" });
	const [first] = toolResults(await scene.said(b, "Done."));
	assert.match(first!, /After: .*legs: readonly LegId\[\], at: Date\)/);
	assert.match(first!, /changed again after that/);
	const board = await scene.boardWhen(
		(now) => now.crossings.some((row) => row.state.kind === "aligned"),
		"the aligned crossing",
	);
	assert.match(board.crossings[0]!.after!, /at: Date/, "aligned on the newest contract");
});

it("ask: the owner of a Private change is asked, and the card tells nothing of the change", async () => {
	scene = await Scene.start({ gate: "ask", privateSessions: true });
	const hidden = await scene.session("Secret work", [CHANGE_CONTRACT, "Done."], { private: true });
	await scene.send(hidden);
	await scene.said(hidden, "Done.");
	await scene.boardWhen((now) => now.strips.some((strip) => strip.reachCount > 0), "the reach of the change");
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."]);
	await scene.send(b);
	const card = await scene.request("crossing");
	assert.doesNotMatch(JSON.stringify(card.input), /Secret work|quoteRefund|refund|You get back/);
	await scene.answer(card.request, { choice: "ask" });
	const question = await scene.request("ask");
	const asked = await scene.boardWhen((now) => now.crossings[0]?.state.kind === "asked", "the asked crossing");
	assert.deepEqual(asked.crossings[0]!.state, { kind: "asked", person: "" });
	await scene.answer(question.request, { reply: "adopt" });
	const [first] = toolResults(await scene.said(b, "Done."));
	assert.match(first!, /the owner of a private session says that .* must follow their new contract/);
	assert.doesNotMatch(first!, /quoteRefund|refund\.ts|Secret work/);
});
