// A stand-in for a Fallow that gives a contract delta, for the demo and the end-to-end tests only. Fallow 3.59 gives
// no contract delta (docs/spikes.md, (d)), and the Fallow branch that adds it has not published its fields yet. This
// script answers the four commands the plugin runs, with the real 3.59.1 output from `test/fixtures`. It adds the
// provisional `contract_delta` from `deltas.json`: an entry applies when its file differs from the base and holds its
// `match` text. It does no analysis of its own.
//
// FALLOW_STANDIN=unsupported acts as Fallow 3.59.1: no contract delta.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "..", "..", "test", "fixtures");
const UNSUPPORTED = process.env.FALLOW_STANDIN === "unsupported";
const VERSION = UNSUPPORTED ? "3.59.1" : "3.60.0-standin";

const args = process.argv.slice(2).filter((arg) => arg !== "--quiet");
const fixture = (name) => JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
const print = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const git = (...argv) => execFileSync("git", argv, { encoding: "utf8" });

if (args[0] === "--version") {
	process.stdout.write(`fallow ${VERSION}\n`);
} else if (args[0] === "workspaces") {
	print(fixture("workspaces-3.59.1.json"));
} else if (args[0] === "guard") {
	const files = args.slice(1).filter((arg) => !arg.startsWith("--") && arg !== "json");
	const [template] = fixture("guard-3.59.1.json").files;
	print({ kind: "guard", files: files.map((path) => ({ ...template, path, exists: existsSync(path) })) });
} else if (args[0] === "audit") {
	const base = args[args.indexOf("--base") + 1] ?? "main";
	const changed = [
		...git("diff", "--name-only", base).split("\n"),
		...git("ls-files", "--others", "--exclude-standard").split("\n"),
	].filter((line) => line !== "");
	const brief = { ...fixture("brief-3.59.1-signature.json"), version: VERSION, changed_files_count: changed.length };
	if (!UNSUPPORTED) {
		const exports = JSON.parse(readFileSync(join(HERE, "deltas.json"), "utf8")).exports.filter(
			(entry) => changed.includes(entry.file) && readFileSync(entry.file, "utf8").includes(entry.match),
		);
		brief.contract_delta = { complete: true, exports: exports.map(({ match: _match, ...entry }) => entry) };
	}
	print(brief);
} else {
	process.stderr.write(`fallow stand-in: unknown command ${args.join(" ")}\n`);
	process.exit(2);
}
