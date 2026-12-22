// A stand-in for a Fallow with contract deltas, for the demo and the end-to-end tests, until a released Fallow has them
// (fallow-rs/fallow#7200). It answers the commands the plugin runs with real Fallow output from `test/fixtures`, and
// adds the contract changes of `deltas.json`: an entry applies when its file differs from the base and holds its
// `match` text. Like Fallow, it leaves a consumer that is in the diff itself out of the lists. It does no analysis of its own. Set FALLOW_BIN to run the demo and the tests with a real Fallow.
//
// FALLOW_STANDIN=unsupported acts as Fallow 3.59.1: no contract deltas.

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
	const scope = args.includes("--diff-file")
		? [...readFileSync(args[args.indexOf("--diff-file") + 1], "utf8").matchAll(/^\+\+\+ b\/(.+)$/gm)].map(
				([, file]) => file,
			)
		: undefined;
	const changedFiles = [
		...git("diff", "--name-only", base).split("\n"),
		...git("ls-files", "--others", "--exclude-standard").split("\n"),
	].filter((line) => line !== "" && (scope === undefined || scope.includes(line)));
	const brief = {
		...fixture("brief-3.59.1-signature.json"),
		version: VERSION,
		changed_files_count: changedFiles.length,
	};
	// Like Fallow, it leaves the contract deltas out when no file changed.
	if (!UNSUPPORTED && changedFiles.length > 0) {
		const entries = JSON.parse(readFileSync(join(HERE, "deltas.json"), "utf8")).changed.filter(
			(entry) => changedFiles.includes(entry.file) && readFileSync(entry.file, "utf8").includes(entry.match),
		);
		const changed = entries.map(({ match: _match, ...entry }) => {
			const consumers = entry.consumers.filter((file) => !changedFiles.includes(file));
			return { ...entry, consumers, consumer_count: consumers.length };
		});
		brief.deltas = { ...brief.deltas, contract_deltas: { changed, added: [], removed: [], incomplete: [] } };
	}
	print(brief);
} else {
	process.stderr.write(`fallow stand-in: unknown command ${args.join(" ")}\n`);
	process.exit(2);
}
