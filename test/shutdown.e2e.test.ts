// End to end, the end of the server while Fallow runs: the run ends with no write. A write after the end would fail,
// and nothing would wait for its error.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { CHANGE_CONTRACT, Scene } from "./scene.ts";

const exec = NodeExecutionEnv.prototype.exec;

afterEach(() => {
	NodeExecutionEnv.prototype.exec = exec;
});

/** Gives the answer of the first command with the argument `match` at the moment the context of the command ends. */
function answerAtEnd(match: string): Promise<void> {
	const reached = Promise.withResolvers<void>();
	NodeExecutionEnv.prototype.exec = async function (this: NodeExecutionEnv, command, options, context) {
		const result = await exec.call(this, command, options, context);
		if (!command.includes(match)) return result;
		const { abortSignal } = context;
		assert.ok(abortSignal, "a run can be stopped");
		reached.resolve();
		if (!abortSignal.aborted)
			await new Promise((resolve) => abortSignal.addEventListener("abort", resolve, { once: true }));
		return result;
	};
	return reached.promise;
}

for (const match of ["--version", "audit"])
	it(`writes nothing when the server ends at the answer of "fallow ${match}"`, async () => {
		const failures: unknown[] = [];
		const note = (error: unknown) => failures.push(error);
		process.on("unhandledRejection", note);
		try {
			const reached = answerAtEnd(match);
			const scene = await Scene.start({ gate: "tell" });
			const a = await scene.session("Partial refunds", [CHANGE_CONTRACT, "Done."]);
			await scene.send(a);
			await scene.said(a, "Done.");
			await reached;
			await scene.close();
			await sleep(100);
			assert.deepEqual(failures.map(String), []);
		} finally {
			process.off("unhandledRejection", note);
		}
	});
