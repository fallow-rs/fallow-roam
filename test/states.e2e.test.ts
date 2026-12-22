// End to end, the states around the gate: off, an old Fallow, no Fallow, Private sessions, and the agent tools.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { CHANGE_CONTRACT, changeContract, DIALOG, EDIT_DIALOG_OLD, Scene, toolResults } from "./scene.ts";

let scene: Scene | undefined;

afterEach(async () => {
	await scene?.close();
	scene = undefined;
});

it("off: no gate; the board still shows the crossing", async () => {
	scene = await Scene.start({ gate: "off" });
	await changeContract(scene);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, "Done."]);
	await scene.send(b);
	const view = await scene.said(b, "Done.");
	assert.doesNotMatch(toolResults(view)[0]!, /blocked/);
	await scene.boardWhen((now) => now.crossings.length === 1, "the crossing on the board");
});

it("unsupported Fallow: claims show, no crossing is raised, the board says it needs a newer Fallow", async () => {
	scene = await Scene.start({ gate: "ask", fallow: "unsupported" });
	const a = await scene.session("Partial refunds", [CHANGE_CONTRACT, "Done."]);
	await scene.send(a);
	await scene.said(a, "Done.");
	const board = await scene.boardWhen((now) => now.status.run.kind === "unsupported", "the unsupported state");
	assert.deepEqual(board.status.run, { kind: "unsupported", version: "3.59.1" });
	assert.deepEqual(board.strips[0]!.claim, ["packages/payments/src/refund.ts"]);
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, "Done."]);
	await scene.send(b);
	const view = await scene.said(b, "Done.");
	assert.doesNotMatch(toolResults(view)[0]!, /blocked/);
	assert.equal((await scene.boardWhen((now) => now.strips.length === 2, "two strips")).crossings.length, 0);
});

it("no Fallow: the board says so, and edits pass", async () => {
	scene = await Scene.start({ gate: "ask", fallow: "none" });
	const a = await scene.session("Partial refunds", [CHANGE_CONTRACT, "Done."]);
	await scene.send(a);
	await scene.said(a, "Done.");
	await scene.boardWhen((now) => now.status.run.kind === "no-fallow", "the no-Fallow state");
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
	assert.match(out, /3\.60\.0-standin/);
});
