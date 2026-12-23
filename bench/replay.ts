// The replay set: does a real Fallow, read by the plugin's adapter, find the crossings that this script seeds, and stay
// quiet for the changes that keep each contract?
//
//   FALLOW_BIN=<path> node bench/replay.ts <clone> [<clone> ...]
//
// In each clone it takes 20 exported functions at random (always the same ones) that another file imports by name. In
// the first 10 it adds a required parameter: a crossing for the file that imports the function. In the other 10 it
// changes the body only: a clean pair. The script finds the importing file itself, by reading the import statements, so
// the answer does not come from Fallow. Give it clones of its own: it edits files, and it restores each one with git.

import { execFile, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, normalize } from "node:path";
import { promisify } from "node:util";
import { readBrief } from "../fallow/contract-source.ts";
import { COMMANDS } from "../fallow/runner.ts";

const EACH = 10;
const program = process.env.FALLOW_BIN;
const clones = process.argv.slice(2);
if (program === undefined || clones.length === 0) throw new Error("usage: FALLOW_BIN=<path> replay.ts <clone> ...");

/** Where a function's parameters and body start in its file. */
type Seed = { file: string; name: string; params: number; body: number; consumer: string };

/** The same numbers in each run (mulberry32). */
function numbers(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** The index after the bracket that closes the one at `open`. */
function closing(text: string, open: number): number {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		if ("([{".includes(text[i]!)) depth++;
		if (")]}".includes(text[i]!) && --depth === 0) return i + 1;
	}
	return -1;
}

// `build`, `dist` and `coverage`: Fallow leaves these folders out unless the project configures it otherwise.
const LEFT_OUT =
	/(^|\/)(build|dist|coverage|__tests__|__testfixtures__|tests?|fixtures?|playground|examples?|docs)(\/|$)|\.(test|spec|d)\.tsx?$/;
const EXPORTED = /^export (?:async )?function ([A-Za-z_$][\w$]*)\s*\(/gm;
const IMPORT = /import\s*\{([^}]*)\}\s*from\s*["'](\.[^"']*)["']/g;

function seedsOf(clone: string): Seed[] {
	const files = execFileSync("git", ["ls-files", "*.ts", "*.tsx"], { cwd: clone, encoding: "utf8" })
		.split("\n")
		.filter((file) => file !== "" && !LEFT_OUT.test(file));
	const texts = new Map(files.map((file) => [file, readFileSync(join(clone, file), "utf8")]));
	/** Who imports `file` and a name of it: `file\nname` to the importing files. */
	const importers = new Map<string, string[]>();
	for (const [file, text] of texts)
		for (const [, names, from] of text.matchAll(IMPORT)) {
			const path = normalize(join(dirname(file), from!)).replace(/\.[jt]sx?$/, "");
			const target = [`${path}.ts`, `${path}.tsx`, `${path}/index.ts`].find((one) => texts.has(one));
			if (target === undefined) continue;
			for (const name of names!.split(",").map((one) => one.trim().split(/\s+as\s+/)[0]!)) {
				const key = `${target}\n${name}`;
				importers.set(key, [...(importers.get(key) ?? []), file]);
			}
		}
	const seeds: Seed[] = [];
	for (const [file, text] of texts)
		for (const match of text.matchAll(EXPORTED)) {
			const name = match[1]!;
			// An overload has no one signature to change.
			if ((text.match(new RegExp(`function ${name.replaceAll("$", "\\$")}\\s*[(<]`, "g")) ?? []).length !== 1)
				continue;
			const consumer = importers.get(`${file}\n${name}`)?.[0];
			const params = match.index + match[0].length;
			const end = closing(text, params - 1);
			const line = text.indexOf("\n}", end);
			const head = text.slice(end, line).search(/\{[ \t]*\n/);
			if (consumer === undefined || end < 0 || line < 0 || head < 0) continue;
			// A return type can have braces too: the body is the pair that ends the function.
			const whole = closing(text, end + head) === line + 2 && (text[line + 2] ?? "\n") === "\n";
			if (!whole) continue;
			seeds.push({ file, name, params, body: end + head + 1, consumer });
		}
	const next = numbers(20);
	return seeds
		.map((seed) => ({ seed, at: next() }))
		.sort((x, y) => x.at - y.at)
		.map(({ seed }) => seed);
}

const run = promisify(execFile);

/** What the plugin does with the change: hold the consumer's edit, say that Fallow cannot tell, or nothing. */
async function verdict(clone: string, seed: Seed, at: number, insert: string) {
	const path = join(clone, seed.file);
	const text = readFileSync(path, "utf8");
	writeFileSync(path, text.slice(0, at) + insert + text.slice(at));
	const started = performance.now();
	try {
		const { stdout } = await run(program!, COMMANDS.brief("fallow", "HEAD").slice(1), {
			cwd: clone,
			maxBuffer: 1 << 28,
		});
		const report = readBrief(JSON.parse(stdout));
		if (report.kind !== "delta") throw new Error(`${clone}: ${report.kind}`);
		const mine = report.changes.filter((one) => one.file === seed.file);
		const holds = mine.some(
			(one) => (one.status === "changed" || one.status === "removed") && one.consumers.includes(seed.consumer),
		);
		const says = holds ? "holds" : mine.some((one) => one.status === "incomplete") ? "cannot tell" : "quiet";
		return { says, ms: performance.now() - started };
	} finally {
		writeFileSync(path, text);
	}
}

const all = await Promise.all(
	clones.map(async (clone) => {
		const seeds = seedsOf(clone);
		const rows: { kind: "crossing" | "clean"; says: string; ms: number }[] = [];
		for (const [i, seed] of seeds.slice(0, EACH * 2).entries()) {
			const kind = i % 2 === 0 ? "crossing" : "clean";
			const answer =
				kind === "crossing"
					? await verdict(clone, seed, seed.params, "seeded: string, ")
					: await verdict(clone, seed, seed.body, "\n\tvoid 0;");
			rows.push({ kind, ...answer });
			const right = (answer.says === "holds") === (kind === "crossing");
			if (!right) console.log(`${basename(clone)}: ${kind} ${seed.name} in ${seed.file}: ${answer.says}`);
		}
		console.log(`${basename(clone)}: ${seeds.length} functions to choose from, ${rows.length} pairs`);
		return rows;
	}),
);
const rows = all.flat();
const count = (kind: string, says: string) => rows.filter((row) => row.kind === kind && row.says === says).length;
for (const kind of ["crossing", "clean"])
	console.log(
		`${kind}: ${rows.filter((row) => row.kind === kind).length} pairs, ` +
			["holds", "cannot tell", "quiet"].map((says) => `${says} ${count(kind, says)}`).join(", "),
	);
const times = rows.map((row) => row.ms).sort((x, y) => x - y);
console.log(`one brief: p50 ${times[times.length >> 1]!.toFixed(0)} ms, longest ${times.at(-1)!.toFixed(0)} ms`);
