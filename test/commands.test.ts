// The commands that the plugin runs, against the Fallow of FALLOW_BIN or the stand-in: each one is accepted, and gives
// output that the adapter reads. What Fallow refuses, the stand-in refuses too. Also the bounds of a real command.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { installFallow, prepareRepository } from "../demo/setup.ts";
import { readBrief, readFailure, readGuard, readVersion, readWorkspaces } from "../fallow/contract-source.ts";
import { COMMANDS, run } from "../fallow/runner.ts";

const PATH = process.env.PATH ?? "";
let temp: string;
let env: NodeExecutionEnv;

before(() => {
	temp = mkdtempSync(join(tmpdir(), "commons-commands-"));
	prepareRepository(join(temp, "repo"));
	process.env.PATH = `${installFallow(join(temp, "bin"), process.env.FALLOW_BIN)}:${PATH}`;
	env = new NodeExecutionEnv({ cwd: join(temp, "repo") });
});

after(() => {
	process.env.PATH = PATH;
	rmSync(temp, { recursive: true, force: true });
});

const start = (argv: readonly string[], options: { timeout?: number; limit?: number } = {}) =>
	run(env, argv, { cwd: join(temp, "repo"), limit: 1024 * 1024, timeout: 60_000, ...options }, context);

/** The output of a command that must end well. */
async function output(argv: readonly string[]): Promise<string> {
	const result = await start(argv);
	assert.equal(result.kind, "ok", `${argv.join(" ")}: ${JSON.stringify(result)}`);
	return result.kind === "ok" ? result.stdout : "";
}

describe("the commands of the plugin", () => {
	it("reads the version", async () => {
		assert.notEqual(readVersion(await output(COMMANDS.version("fallow"))), undefined);
	});

	it("reads the workspaces", async () => {
		const packages = readWorkspaces(JSON.parse(await output(COMMANDS.workspaces("fallow"))));
		assert.ok(packages.includes("packages/payments"), packages.join(", "));
	});

	it("reads the rules of a file, a name with a dash at its start included", async () => {
		const files = readGuard(
			JSON.parse(await output(COMMANDS.guard("fallow", ["--config=x.json", "apps/web/src/main.tsx"]))),
		);
		assert.equal(files?.length, 2);
	});

	it("reads the contract changes, none here", async () => {
		const report = readBrief(JSON.parse(await output(COMMANDS.brief("fallow", "main"))));
		assert.equal(report.kind, "delta");
		assert.deepEqual(report.kind === "delta" && report.changes, []);
	});

	it("finds the root of the repository", async () => {
		const [root] = (await output(COMMANDS.gitRoot())).split("\n");
		assert.match(root!, /\/repo$/);
	});
});

describe("what Fallow refuses", () => {
	const refused: readonly (readonly [string, readonly string[], RegExp])[] = [
		["the old command for workspaces", ["workspaces", "--format", "json", "--quiet"], /project workspaces/],
		["an unknown command", ["contracts", "--format", "json", "--quiet"], /./],
		[
			"an unknown flag of a brief",
			["audit", "--base", "main", "--nope", "--brief", "--format", "json", "--quiet"],
			/--nope/,
		],
		["an unknown flag of guard", ["guard", "--nope", "a.ts", "--format", "json", "--quiet"], /--nope/],
		["a guard without files", ["guard", "--format", "json", "--quiet"], /FILES/],
		["a base that is not there", ["audit", "--base", "nosuch", "--brief", "--format", "json", "--quiet"], /nosuch/],
	];
	for (const [what, args, says] of refused)
		it(`refuses ${what}, with a reason that the board can show`, async () => {
			const result = await start(["fallow", ...args]);
			assert.equal(result.kind, "failed", JSON.stringify(result));
			if (result.kind !== "failed") return;
			assert.equal(result.exitCode, 2);
			assert.match(readFailure(result.output), says);
		});
});

describe("the bounds of a command", () => {
	it("stops a slow command after its timeout in ms", async () => {
		const started = performance.now();
		const result = await start(["sleep", "8"], { timeout: 400 });
		const ms = performance.now() - started;
		assert.deepEqual(result, { kind: "timeout", timeout: 400 });
		assert.ok(ms >= 390 && ms < 6_000, `stopped after ${Math.round(ms)} ms`);
	});

	it("lets a command end that is within its timeout", async () => {
		assert.equal((await start(["sleep", "0.2"], { timeout: 20_000 })).kind, "ok");
	});

	it("stops a command whose output passes its limit", async () => {
		assert.deepEqual(await start(["yes"], { limit: 1_000 }), { kind: "too-large", limit: 1_000 });
	});
});
