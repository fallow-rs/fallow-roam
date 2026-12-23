// A stand-in for a Fallow with contract deltas, for the demo and the end-to-end tests, until a released Fallow has them
// (fallow-rs/fallow#7200). It answers the commands the plugin runs with real Fallow output from `test/fixtures`, and
// adds the contract changes of `deltas.json`: an entry applies when its file differs from the base and holds its
// `match` text. Like Fallow, it gives a consumer that is in the diff itself in a list of its own, and refuses each
// command and flag that it does not know. It does no analysis. Set FALLOW_BIN to run the demo and the tests with a real
// Fallow.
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

const args = process.argv.slice(2);
const fixture = (name) => JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
const print = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const git = (...argv) => execFileSync("git", argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** Stops as Fallow does with `--format json`: the error goes to stdout, and the exit code is 2. */
function refuse(message) {
	print({ protocol_version: 1, schema_version: 1, error: true, message, exit_code: 2 });
	process.exit(2);
}

/** The arguments between `first` and the flags at the end of each command; refuses other flags, as Fallow does. */
function between(first, last) {
	const rest = args.slice(first.length);
	const tail = rest.splice(-last.length);
	if (tail.join(" ") !== last.join(" ")) refuse(`error: unexpected arguments: ${args.join(" ")}`);
	const flag = rest.find((arg) => arg.startsWith("-"));
	if (flag !== undefined) refuse(`error: unexpected argument '${flag}' found`);
	return rest;
}

const JSON_ONLY = ["--format", "json", "--quiet"];
const [command] = args;

if (args.join(" ") === "--version") {
	process.stdout.write(`fallow ${VERSION}\n`);
} else if (command === "workspaces") {
	refuse("error: `fallow workspaces` moved to `fallow project workspaces --format json --quiet`.");
} else if (command === "project" && args[1] === "workspaces") {
	if (between(["project", "workspaces"], JSON_ONLY).length > 0) refuse("error: unexpected argument found");
	print(fixture("workspaces.json"));
} else if (command === "guard") {
	const files = between(["guard"], JSON_ONLY);
	if (files.length === 0) refuse("error: the following required arguments were not provided: <FILES>...");
	const [template] = fixture("guard.json").files;
	print({ kind: "guard", files: files.map((path) => ({ ...template, path, exists: existsSync(path) })) });
} else if (command === "audit" && args[1] === "--base") {
	const [base, ...more] = between(["audit", "--base"], ["--brief", ...JSON_ONLY]);
	if (base === undefined || more.length > 0) refuse(`error: unexpected arguments: ${args.join(" ")}`);
	print(brief(base));
} else {
	refuse(`error: unrecognized subcommand '${args.join(" ")}'`);
}

function brief(base) {
	let changedFiles;
	try {
		changedFiles = [
			...git("diff", "--name-only", "--relative", base).split("\n"),
			...git("ls-files", "--others", "--exclude-standard").split("\n"),
		].filter((line) => line !== "");
	} catch {
		return refuse(`could not determine changed files for base ref '${base}'`);
	}
	const answer = {
		...fixture("brief-3.59.1-signature.json"),
		version: VERSION,
		changed_files_count: changedFiles.length,
	};
	if (UNSUPPORTED) return answer;
	const entries = JSON.parse(readFileSync(join(HERE, "deltas.json"), "utf8")).changed.filter(
		(entry) => changedFiles.includes(entry.file) && readFileSync(entry.file, "utf8").includes(entry.match),
	);
	const changed = entries.map(({ match: _match, ...entry }) => {
		const consumers = entry.consumers.filter((file) => !changedFiles.includes(file));
		const inDiff = entry.consumers.filter((file) => changedFiles.includes(file));
		return {
			...entry,
			consumer_count: consumers.length,
			consumers,
			...(inDiff.length === 0 ? {} : { consumers_in_diff: inDiff }),
		};
	});
	const contract_deltas = { changed, added: [], removed: [], incomplete: [] };
	return { ...answer, deltas: { ...answer.deltas, contract_deltas } };
}
