// End to end, a working day around the gate: two calls in one round, a commit and a merge in a terminal, a change that
// comes after the edit, a Fallow that fails for a moment, and a workspace in a folder of the repository.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { callAnswer, callsAnswer } from "@earendil-works/pi-roam/v1/testing";
import {
	CHANGE_CONTRACT,
	changeContract,
	DIALOG,
	dialog,
	EDIT_DIALOG_NEW,
	EDIT_DIALOG_OLD,
	REFUND,
	Scene,
	toolResults,
} from "./scene.ts";

const ROUTE = "apps/api/src/routes/refunds.ts";
const READ_ROUTE = callAnswer("read", { path: ROUTE });
const write = (path: string, content: string) => ({ tool: "write", args: { path, content } });

let scene: Scene | undefined;

afterEach(async () => {
	await scene?.close();
	scene = undefined;
});

it("two edits in one round: both are held, for the agent wrote both without the contract", async () => {
	scene = await Scene.start({ gate: "tell" });
	await changeContract(scene);
	const round = callsAnswer([write(DIALOG, "export const a = 1;\n"), write(ROUTE, "export const b = 1;\n")]);
	const b = await scene.session("Refund copy", [round, EDIT_DIALOG_NEW, "Done."]);
	await scene.send(b);
	const [first, second, third] = toolResults(await scene.said(b, "Done."));
	assert.match(first!, /changed the contract of `quoteRefund`/);
	assert.match(second!, /changed the contract of `quoteRefund`/);
	assert.doesNotMatch(third!, /blocked/);
	assert.match(dialog(scene), /booking\.legs\.map/);
	assert.doesNotMatch(scene.read(ROUTE), /const b = 1/);
});

it("a commit on main keeps the change for a session that began before it, and the board says that it is merged", async () => {
	scene = await Scene.start({ gate: "tell" });
	const b = await scene.session("Refund dialog copy", [
		callAnswer("write", { path: "apps/web/src/notes.ts", content: "export const notes = 1;\n" }),
		"Started.",
		EDIT_DIALOG_OLD,
		EDIT_DIALOG_NEW,
		"Done.",
	]);
	await scene.send(b);
	await scene.said(b, "Started.");
	const { a } = await changeContract(scene);
	scene.git("commit", "--quiet", "--message", "Refund some legs", "--", REFUND);
	// The next command of an agent looks at the history.
	const c = await scene.session("Look", [callAnswer("bash", { command: "git log -1 --format=%s" }), "Looked."]);
	await scene.send(c);
	await scene.said(c, "Looked.");
	await scene.send(b, "Go on.");
	const results = toolResults(await scene.said(b, "Done."));
	assert.match(results[1]!, /changed the contract of `quoteRefund`/);
	assert.doesNotMatch(results[2]!, /blocked/);
	const board = await scene.boardWhen(
		(now) => now.crossings.some((row) => row.state.kind === "aligned" && row.landed),
		"the merged change on the board",
	);
	assert.equal(board.crossings[0]!.changer.session, a);
});

it("a change after the edit: the agent gets a note with its next result, one time", async () => {
	scene = await Scene.start({ gate: "tell" });
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, "Edited.", READ_ROUTE, READ_ROUTE, "Read."]);
	await scene.send(b);
	await scene.said(b, "Edited.");
	await changeContract(scene);
	await scene.boardWhen((now) => now.crossings.length === 1, "the crossing");
	await scene.send(b, "Go on.");
	const [, first, second] = toolResults(await scene.said(b, "Read."));
	assert.match(first!, /Note from Fallow Commons, about an earlier edit of yours/);
	assert.match(first!, /export/, "the result of the call itself stays");
	assert.doesNotMatch(second!, /Fallow Commons/);
});

it("a Fallow that fails for a moment: the board says so and checks again by itself", async () => {
	scene = await Scene.start({ gate: "tell" });
	const repair = scene.replaceFallow(
		'#!/bin/sh\n[ "$1" = "--version" ] && echo "fallow 4.0.0" && exit 0\necho "no memory" >&2\nexit 2\n',
	);
	const a = await scene.session("Partial refunds", [CHANGE_CONTRACT, "Done."]);
	await scene.send(a);
	const failed = await scene.boardWhen((now) => now.status.run.kind === "failed", "the failed check");
	assert.match(JSON.stringify(failed.status.run), /exit code 2/);
	assert.doesNotMatch(JSON.stringify(failed.status.run), /no memory/, "the output can name private files");
	repair();
	await scene.boardWhen((now) => now.strips.some((strip) => strip.changed.includes("quoteRefund")), "the next check");
});

it("a workspace in a folder of the repository: the edit of another package is held", async () => {
	scene = await Scene.start({ gate: "tell", within: "frontend" });
	const { board } = await changeContract(scene);
	assert.deepEqual(board.strips[0]!.claim, [`frontend/${REFUND}`]);
	assert.ok(board.packages.includes("frontend/apps/web"));
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."]);
	await scene.send(b);
	const [first, second] = toolResults(await scene.said(b, "Done."));
	assert.match(first!, /changed the contract of `quoteRefund`, and frontend\/apps\/web/);
	assert.doesNotMatch(second!, /blocked/);
	await scene.boardWhen((now) => now.crossings.some((row) => row.state.kind === "aligned"), "the aligned crossing");
});

it("a brief before the first edit in a new work tree: the edit is held", async () => {
	scene = await Scene.start({ gate: "tell" });
	const folder = scene.workTree("dialog");
	await changeContract(scene);
	const code = "return JSON.stringify(await tools.fallow__commons__board__brief({}));";
	const script = [callAnswer("codemode", { code }), EDIT_DIALOG_OLD, "Done."];
	const b = await scene.session("Refund dialog copy", script, { folder });
	await scene.send(b);
	const [brief, edit] = toolResults(await scene.said(b, "Done."));
	assert.match(brief!, /"run":"ok"/);
	assert.match(edit!, /changed the contract of/);
});
