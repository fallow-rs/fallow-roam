// End to end, the gate that asks a person: a real server, real session workers, the test model and Fallow on PATH. Session A changes
// the contract of `quoteRefund`; session B is about to edit a file that uses it.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import {
	CHANGE_AGAIN,
	CHANGE_CONTRACT,
	changeContract,
	DIALOG,
	dialog,
	EDIT_DIALOG_NEW,
	EDIT_DIALOG_OLD,
	EDIT_ROUTE_OLD,
	REFUND,
	REVERT_CONTRACT,
	ROUTE,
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
	assert.match(first!, /A person decided: follow the new contract/);
	assert.match(dialog(scene), /booking\.legs\.map/);
	const board = await scene.boardWhen(
		(now) => now.crossings.some((row) => row.state.kind === "aligned"),
		"the aligned crossing",
	);
	assert.equal(board.crossings[0]!.changer.session, a);
});

it("ask: one card holds edits to two files in different conversations", async () => {
	scene = await Scene.start({ gate: "ask" });
	await changeContract(scene);
	const spawn = await scene.subagent([EDIT_ROUTE_OLD, "I leave it."], { wait: false });
	const b = await scene.session("Refund dialog copy", [spawn, EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."]);
	await scene.send(b);
	const card = await scene.request("crossing");
	const closed = scene.settled(card.request).then(({ kind, why }) => `the card closed: ${why ?? kind}`);
	const held = Promise.all([scene.onHold(b, "agent"), scene.onHold(b, "subagent")]).then(() => "both on hold");
	assert.equal(await Promise.race([closed, held]), "both on hold", "nobody answered the card");
	assert.equal(await scene.openRequests("crossing"), 1);
	await scene.answer(card.request, { choice: "adopt" });
	const [ofSubagent] = toolResults(await scene.said(b, "I leave it.", "subagent"));
	const [, ofAgent] = toolResults(await scene.said(b, "Done."));
	for (const result of [ofSubagent, ofAgent]) assert.match(result!, /changed the contract of `quoteRefund`/);
	const answers = [ofSubagent, ofAgent].filter((result) => /A person decided/.test(result!));
	assert.equal(answers.length, 1, "the first of the two calls has the card");
	assert.match(scene.read(ROUTE), /status: 200/, "the edit of the subagent did not run");
	assert.doesNotMatch(dialog(scene), /You get back/, "the edit of the agent did not run");
	assert.match(dialog(scene), /booking\.legs\.map/);
	assert.equal(await scene.openRequests("crossing"), 0, "nobody is asked again");
});

it("ask: a merge closes the card and the next edit needs a new decision", async () => {
	scene = await Scene.start({ gate: "ask" });
	const folder = scene.workTree("dialog-copy");
	await changeContract(scene);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_OLD, "Done."], { folder });
	await scene.send(b);
	const card = await scene.request("crossing");
	await scene.onHold(b, "agent");
	scene.git("commit", "--quiet", "--message", "Refund some legs", "--", REFUND);
	// A shell command makes the worker check the history.
	const c = await scene.session("Look", [callAnswer("bash", { command: "git log -1 --format=%s" }), "Looked."]);
	await scene.send(c);
	assert.equal((await scene.settled(card.request)).why, "withdrawn");
	const next = await scene.request("crossing");
	assert.equal((next.input as { landed: boolean }).landed, true, "the card is about the merged change");
	assert.doesNotMatch(dialog(scene, folder), /You get back/, "nobody decided yet");
	await scene.answer(next.request, { choice: "proceed" });
	const [first] = toolResults(await scene.said(b, "Done."));
	assert.match(first!, /a person must still decide.*\nSend the same edit again/);
	assert.match(dialog(scene, folder), /You get back/);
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
	const { mira } = await changeContract(scene);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."]);
	await scene.send(b);
	const card = await scene.request("crossing");
	assert.equal((card.input as { askable: boolean }).askable, true);
	await scene.answer(card.request, { choice: "ask" });
	const question = await scene.request("ask", mira);
	const input = question.input as { export: string; file: string };
	assert.equal(input.export, "quoteRefund");
	assert.equal(input.file, DIALOG);
	await scene.boardWhen((now) => now.crossings.some((row) => row.state.kind === "asked"), "the asked crossing");
	await scene.answer(question.request, { reply: "adopt" }, mira);
	const view = await scene.said(b, "Done.");
	assert.match(toolResults(view)[0]!, /A person decided: follow the new contract/);
	const board = await scene.boardWhen((now) => now.crossings.some((row) => row.state.kind === "aligned"), "aligned");
	const { card: from, reply } = board.crossings[0]!.question!;
	assert.deepEqual([from, reply?.says], [card.request, "adopt"], "the card says what the owner answered");
});

it("ask: the contract changes again while the card is open; the old card goes, and a new one asks about the newest", async () => {
	scene = await Scene.start({ gate: "ask" });
	const { a } = await changeContract(scene, [CHANGE_AGAIN, "Again."]);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."]);
	await scene.send(b);
	const card = await scene.request("crossing");
	await scene.send(a);
	await scene.said(a, "Again.");
	assert.equal((await scene.settled(card.request)).why, "withdrawn");
	const newest = await scene.request("crossing");
	assert.notEqual(newest.request, card.request);
	assert.match((newest.input as { after: string }).after, /at: Date/);
	await scene.answer(newest.request, { choice: "adopt" });
	const [first, second] = toolResults(await scene.said(b, "Done."));
	assert.match(first!, /changed the contract again/);
	assert.match(second!, /New contract: .*legs: readonly LegId\[\], at: Date\): Quote»/);
	const board = await scene.boardWhen(
		(now) => now.crossings.some((row) => row.state.kind === "aligned"),
		"the aligned crossing",
	);
	assert.match(board.crossings[0]!.after!, /at: Date/, "aligned on the newest contract");
});

it("ask: the change is taken back while the card is open; the card goes and the edit runs", async () => {
	scene = await Scene.start({ gate: "ask" });
	const { a } = await changeContract(scene, [REVERT_CONTRACT, "Back."]);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, "Done."]);
	await scene.send(b);
	const card = await scene.request("crossing");
	await scene.send(a);
	assert.equal((await scene.settled(card.request)).why, "withdrawn");
	const [first] = toolResults(await scene.said(b, "Done."));
	assert.doesNotMatch(first!, /blocked/);
	assert.match(dialog(scene), /You get back/);
});

it("ask: a person stops the session while the card is open; the card goes, and the next edit asks again", async () => {
	scene = await Scene.start({ gate: "ask" });
	await changeContract(scene);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_OLD, "Done."]);
	await scene.send(b);
	const card = await scene.request("crossing");
	await scene.boardWhen((now) => now.crossings[0]?.state.kind === "held", "the held crossing");
	await scene.stop(b);
	assert.equal((await scene.settled(card.request)).why, "withdrawn");
	await scene.boardWhen((now) => now.crossings[0]?.state.kind === "open", "the open crossing");
	assert.doesNotMatch(dialog(scene), /You get back/);
	await scene.send(b, "Go on.");
	const next = await scene.request("crossing");
	assert.notEqual(next.request, card.request);
});

it("ask: the gate goes off while the card is open; the card goes and the edit runs", async () => {
	scene = await Scene.start({ gate: "ask" });
	await changeContract(scene);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, "Done."]);
	await scene.send(b);
	const card = await scene.request("crossing");
	await scene.as(async (ctx) => (await scene!.configure(ctx)).setGate({ gate: "off" }, ctx));
	assert.equal((await scene.settled(card.request)).why, "withdrawn");
	await scene.said(b, "Done.");
	assert.match(dialog(scene), /You get back/);
	await scene.boardWhen((now) => now.crossings[0]?.state.kind === "open", "no held crossing");
});

it("ask: the gate goes to Tell while the card is open; the card goes and the agent gets the contract", async () => {
	scene = await Scene.start({ gate: "ask" });
	await changeContract(scene);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."]);
	await scene.send(b);
	const card = await scene.request("crossing");
	await scene.as(async (ctx) => (await scene!.configure(ctx)).setGate({ gate: "tell" }, ctx));
	assert.equal((await scene.settled(card.request)).why, "withdrawn");
	const [first] = toolResults(await scene.said(b, "Done."));
	assert.match(first!, /write the edit for the new contract/);
	await scene.boardWhen((now) => now.crossings[0]?.state.kind === "aligned", "the aligned crossing");
});

it("ask: a person stops the session while the owner is asked; the crossing is open again", async () => {
	scene = await Scene.start({ gate: "ask" });
	const { mira } = await changeContract(scene);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, "Done."]);
	await scene.send(b);
	await scene.answer((await scene.request("crossing")).request, { choice: "ask" });
	await scene.request("ask", mira);
	await scene.boardWhen((now) => now.crossings[0]?.state.kind === "asked", "the asked crossing");
	await scene.stop(b);
	await scene.boardWhen((now) => now.crossings[0]?.state.kind === "open", "the open crossing");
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
	assert.deepEqual(asked.crossings[0]!.state, { kind: "asked", person: "", file: DIALOG, request: "" });
	await scene.answer(question.request, { reply: "adopt" });
	const [first] = toolResults(await scene.said(b, "Done."));
	assert.match(first!, /The owner of a private session says that .* must follow their new contract/);
	assert.doesNotMatch(first!, /quoteRefund|refund\.ts|Secret work/);
});
