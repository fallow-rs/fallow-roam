// End to end, who is on the board (Private and archived sessions), and the agent tools.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import {
	CHANGE_CONTRACT,
	changeContract,
	DIALOG,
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

it("Private sessions stay out until switched on; then the board shows them without names or paths", async () => {
	scene = await Scene.start({ gate: "tell" });
	const hidden = await scene.session("Secret work", [CHANGE_CONTRACT, "Done."], { private: true });
	await scene.send(hidden);
	await scene.said(hidden, "Done.");
	const open = await scene.session("Open work", [callAnswer("write", { path: "notes.md", content: "x\n" }), "Done."]);
	await scene.send(open);
	await scene.said(open, "Done.");
	const board = await scene.boardWhen((now) => now.strips.length > 0, "a strip");
	assert.deepEqual(
		board.strips.map((strip) => strip.who.session),
		[open],
		"the Private session stays out",
	);
	await scene.as(async (ctx) => (await scene!.configure(ctx)).setPrivateSessions({ on: true }, ctx));
	const again = await scene.session("Secret work 2", [CHANGE_CONTRACT, "Done."], { private: true });
	await scene.send(again);
	await scene.said(again, "Done.");
	const shown = await scene.boardWhen((now) => now.strips.length === 2, "the Private strip");
	const strip = shown.strips.find((one) => one.who.session === again)!;
	assert.equal(strip.who.name, null);
	assert.deepEqual(strip.claim, []);
	assert.deepEqual(strip.reach, []);
	assert.deepEqual(strip.changed, []);
});

it("a Private change holds the edit of another session and tells it nothing of the code", async () => {
	scene = await Scene.start({ gate: "tell", privateSessions: true });
	const hidden = await scene.session("Secret work", [CHANGE_CONTRACT, "Done."], { private: true });
	await scene.send(hidden);
	await scene.said(hidden, "Done.");
	await scene.boardWhen((now) => now.strips.some((strip) => strip.reachCount > 0), "the reach of the change");
	const code = "return JSON.stringify(await tools.fallow__commons__board__crossings({}));";
	const b = await scene.session("Refund dialog copy", [
		EDIT_DIALOG_OLD,
		callAnswer("codemode", { code }),
		EDIT_DIALOG_OLD,
		EDIT_DIALOG_NEW,
		"Done.",
	]);
	await scene.send(b);
	const [held, crossings, passed] = toolResults(await scene.said(b, "Done."));
	assert.match(held!, /blocked: Fallow Commons: a private session changed the contract/);
	assert.match(crossings!, /their change reaches your file/);
	for (const text of [held!, crossings!]) assert.doesNotMatch(text, /quoteRefund|refund\.ts|Secret work/);
	assert.doesNotMatch(passed!, /blocked/, "told one time");
	const board = await scene.boardWhen(
		(now) => now.crossings.some((row) => row.state.kind === "aligned"),
		"the aligned crossing",
	);
	assert.doesNotMatch(JSON.stringify(board), /quoteRefund|refund\.ts|Secret work/);
});

it("a session made Private leaves the board at once, and an archived one too", async () => {
	scene = await Scene.start({ gate: "tell" });
	const { a } = await changeContract(scene);
	const b = await scene.session("Open work", [callAnswer("write", { path: "notes.md", content: "x\n" }), "Done."]);
	await scene.send(b);
	await scene.said(b, "Done.");
	await scene.boardWhen((now) => now.strips.length === 2, "two strips");
	await scene.makePrivate(a);
	const board = await scene.boardWhen((now) => now.strips.length === 1, "the Private session gone");
	assert.equal(board.strips[0]!.who.session, b);
	await scene.archive(b);
	await scene.boardWhen((now) => now.strips.length === 0, "the archived session gone");
});

it("agent tools: reach, crossings, rules and brief", async () => {
	scene = await Scene.start({ gate: "off" });
	const code = [
		// The brief waits for the run that the write asked for; reach reads its result.
		"const brief = await tools.fallow__commons__board__brief({});",
		"const reach = await tools.fallow__commons__board__reach({});",
		"const crossings = await tools.fallow__commons__board__crossings({});",
		`const rules = await tools.fallow__commons__board__rules({ files: [${JSON.stringify(DIALOG)}] });`,
		"return JSON.stringify({ reach, crossings, rules, brief });",
	].join("\n");
	const a = await scene.session("Partial refunds", [CHANGE_CONTRACT, callAnswer("codemode", { code }), "Done."]);
	await scene.send(a);
	const view = await scene.said(a, "Done.");
	const out = toolResults(view).at(-1)!;
	assert.match(out, /quoteRefund/);
	assert.match(out, /refund-dialog\.tsx/);
	assert.match(out, /"kind":"guard"|"run":"ok"/);
	assert.match(out, /"contracts":"delta"/);
});
