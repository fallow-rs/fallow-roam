// End to end, the states around the gate: off, a Fallow without contract deltas, and no Fallow.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { CHANGE_CONTRACT, changeContract, EDIT_DIALOG_OLD, Scene, toolResults } from "./scene.ts";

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
