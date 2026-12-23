// How fast is it? On a real Pi Roam server with session workers, in a repository of 5,000 more files:
//
// 1. from the end of the write that changes a contract to the change on the board, when no other session changed a file:
//    from then on the gate holds an edit of a consumer.
// 2. the same to the crossing on the board, when the other session edited the consumer before.
// 3. the brief alone, as a command: what of 1 and 2 is the time of Fallow. The plugin adds 1.5 s of quiet time.
// 4. what the gate adds to an edit: the time from one tool result to the next, with the gate on and with it off.
//
//   FALLOW_BIN=<path> node --import @earendil-works/pi-roam/v1/testing/register bench/latency.ts

import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { COMMANDS } from "../fallow/runner.ts";
import { DEFAULT_SETTINGS } from "../model/schemas.ts";
import { CHANGE_CONTRACT, EDIT_DIALOG_OLD, REFUND, Scene, toolEnds } from "../test/scene.ts";

const FILES = 5_000;
const CHANGES = 8;
const EDITS = 40;

/** 5,000 modules in 50 folders of `apps/web`, each one with a typed function, and each one an importer of the one before. */
function bulk(folder: string): void {
	const root = join(folder, "apps/web/src/bulk");
	for (let i = 0; i < FILES; i++) {
		const at = join(root, `d${i % 50}`);
		mkdirSync(at, { recursive: true });
		const before = i - 50;
		writeFileSync(
			join(at, `m${i}.ts`),
			before < 0
				? `export function f${i}(n: number): number {\n\treturn n + ${i};\n}\n`
				: `import { f${before} } from "./m${before}";\n\nexport function f${i}(n: number): number {\n\treturn f${before}(n) + ${i};\n}\n`,
		);
	}
}

const at = (times: readonly number[], share: number) =>
	[...times].sort((x, y) => x - y)[Math.max(0, Math.ceil(times.length * share) - 1)]!;
const line = (what: string, times: readonly number[]) =>
	console.log(
		`${what}: n ${times.length}, p50 ${at(times, 0.5)} ms, p95 ${at(times, 0.95)} ms, from ${at(times, 0)} to ${at(times, 1)} ms`,
	);

const ORIGINAL = readFileSync(new URL(`../demo/harbourline/${REFUND}`, import.meta.url), "utf8");

const scene = await Scene.start({ gate: "tell", prepare: bulk });
try {
	const rounds = Array.from({ length: CHANGES }, (_, i) => i);
	const alone = await scene.session(
		"Refund types",
		rounds.flatMap((i) => [
			CHANGE_CONTRACT,
			`Changed ${i}.`,
			callAnswer("write", { path: REFUND, content: ORIGINAL }),
			`Restored ${i}.`,
		]),
	);
	const changed: number[] = [];
	for (const i of rounds) {
		for (const [text, there] of [
			[`Changed ${i}.`, true],
			[`Restored ${i}.`, false],
		] as const) {
			await scene.send(alone);
			const seen = scene
				.boardWhen(
					(now) => now.strips.some((strip) => strip.changed.includes("quoteRefund")) === there,
					`"${text}" on the board`,
				)
				.then(() => Date.now());
			const ended = toolEnds(await scene.said(alone, text)).at(-1)!;
			const ms = (await seen) - ended;
			console.log(`  ${text} ${ms} ms`);
			if (there) changed.push(ms);
		}
	}
	line("write to change on the board", changed);
	await scene.archive(alone);

	// Session B has the dialog first, so each change of session A crosses it at once.
	const b = await scene.session("Refund dialog copy", [EDIT_DIALOG_OLD, "Done."]);
	await scene.send(b);
	await scene.said(b, "Done.");

	const variant = (i: number) =>
		CHANGE_CONTRACT.replace("legs: readonly LegId[]", `legs: readonly LegId[], step${i}: number`);
	const steps = Array.from({ length: CHANGES }, (_, i) => i);
	const a = await scene.session(
		"Partial refunds",
		steps.flatMap((i) => [variant(i), `Step ${i}.`]),
	);
	const shown: number[] = [];
	for (const i of steps) {
		await scene.send(a);
		const crossing = scene.boardWhen(
			(now) => now.crossings.some((row) => row.after?.includes(`step${i}:`)),
			`the crossing of step ${i}`,
		);
		const seen = crossing.then(() => Date.now());
		const ended = toolEnds(await scene.said(a, `Step ${i}.`)).at(-1)!;
		shown.push((await seen) - ended);
		console.log(`  Step ${i}. ${shown.at(-1)} ms`);
	}
	line("write to crossing on the board", shown);

	const briefs: number[] = [];
	for (let i = 0; i < CHANGES; i++) {
		// A new comment, so that Fallow can not take the answer of the run before.
		appendFileSync(join(scene.folder, REFUND), `// ${i}\n`);
		const [program, ...args] = COMMANDS.brief("fallow", DEFAULT_SETTINGS.base);
		const started = performance.now();
		// The brief ends with another code than 0 when it has a finding.
		spawnSync(program!, args, { cwd: scene.folder, maxBuffer: 64 * 1024 * 1024 });
		briefs.push(Math.round(performance.now() - started));
	}
	line("the brief alone", briefs);

	/** The time of each edit of a file that no change reaches. */
	const edits = async (name: string) => {
		const calls = Array.from({ length: EDITS }, (_, i) =>
			callAnswer("write", { path: `apps/web/src/${name}.ts`, content: `export const n = ${i};\n` }),
		);
		const session = await scene.session(name, [...calls, "Done."]);
		await scene.send(session);
		const ends = toolEnds(await scene.said(session, "Done."));
		return ends.slice(1).map((end, i) => end - ends[i]!);
	};
	const on: number[] = [];
	const off: number[] = [];
	for (const round of [1, 2, 3]) {
		for (const gate of ["tell", "off"] as const) {
			await scene.as(async (ctx) => (await scene.configure(ctx)).setGate({ gate }, ctx));
			(gate === "tell" ? on : off).push(...(await edits(`${gate}${round}`)));
		}
	}
	line("one write with the gate on ", on);
	line("one write with the gate off", off);
} finally {
	await scene.close();
}
