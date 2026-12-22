// End to end, a change that nobody watches: the session goes idle and no person has the board open. Fallow still reads
// the change, so the gate knows it before the next session starts.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { CHANGE_CONTRACT, Scene } from "./scene.ts";

let scene: Scene | undefined;

afterEach(async () => {
	await scene?.close();
	scene = undefined;
});

it("reads a change with no board open, after the session's worker stopped", async () => {
	scene = await Scene.start({ gate: "tell" });
	const a = await scene.session("Partial refunds", [CHANGE_CONTRACT, "Done."]);
	await scene.send(a);
	await scene.said(a, "Done.");
	// Short looks only: a look that stays open would keep the run alive by itself.
	const until = Date.now() + 40_000;
	let board = await scene.boardWhen(() => true, "a look");
	while (board.status.ranAt === null && Date.now() < until) {
		await sleep(500);
		board = await scene.boardWhen(() => true, "a look");
	}
	assert.deepEqual(board.strips[0]?.changed, ["quoteRefund"]);
	assert.equal(board.status.dirtySince, null);
});

it("reads a change after a restart of the server before the run", async () => {
	scene = await Scene.start({ gate: "tell" });
	const a = await scene.session("Partial refunds", [CHANGE_CONTRACT, "Done."]);
	await scene.send(a);
	await scene.said(a, "Done.");
	await scene.restart();
	const board = await scene.boardWhen((now) => now.status.ranAt !== null, "a run after the restart");
	assert.deepEqual(board.strips[0]?.changed, ["quoteRefund"]);
});
