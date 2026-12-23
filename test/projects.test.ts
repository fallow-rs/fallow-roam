// Where Fallow runs and which one, on real git repositories: a workspace in a folder of the repository, a Fallow that
// the project installed, and one that is part of the repository itself.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import type { Git } from "../fallow/history.ts";
import { programOf } from "../fallow/program.ts";
import { joined, projectsFor, projectsOf } from "../fallow/projects.ts";
import { repoPath, rootOf } from "../model/paths.ts";

const made: string[] = [];
after(() => {
	for (const folder of made) rmSync(folder, { recursive: true, force: true });
});

function repository(files: Record<string, string>, later: Record<string, string> = {}): string {
	const root = mkdtempSync(join(tmpdir(), "commons-projects-"));
	made.push(root);
	const write = (all: Record<string, string>) => {
		for (const [file, text] of Object.entries(all)) {
			mkdirSync(dirname(join(root, file)), { recursive: true });
			writeFileSync(join(root, file), text);
			if (text.startsWith("#!")) chmodSync(join(root, file), 0o755);
		}
	};
	write(files);
	execFileSync("git", ["init", "-q"], { cwd: root });
	execFileSync("git", ["add", "-A", "-f"], { cwd: root });
	write(later);
	return root;
}

const gitIn =
	(cwd: string, path?: string): Git =>
	([program = "", ...args]) =>
		new Promise((resolve) => {
			const env = path === undefined ? process.env : { ...process.env, PATH: `${path}:/usr/bin:/bin` };
			execFile(program, args, { cwd, env }, (error, stdout) => {
				if (error === null) resolve({ kind: "ok", stdout, ms: 1 });
				else if (error.code === "ENOENT") resolve({ kind: "not-installed", program });
				else resolve({ kind: "failed", exitCode: Number(error.code), output: "", ms: 1 });
			});
		});

const fallow = (version: string) => `#!/bin/sh\necho "fallow ${version}"\n`;
const WORKSPACE = '{ "workspaces": ["packages/*"] }';

describe("the project of a file", () => {
	it("is the root, when the root is a package", () => {
		assert.deepEqual(projectsFor(["packages/a/x.ts"], ["package.json", "packages/a/package.json"], []), [""]);
	});

	it("is the root, when the repository has no package", () => {
		assert.deepEqual(projectsFor(["src/x.ts"], [], []), [""]);
	});

	it("is the workspace in a folder, also when the root is a package with no workspace", async () => {
		const files = { "frontend/package.json": WORKSPACE, "frontend/packages/a/package.json": "{}" };
		const claimed = ["frontend/packages/a/x.ts"];
		assert.deepEqual(await projectsOf(gitIn(repository(files)), claimed), ["frontend"]);
		const tools = repository({ ...files, "package.json": '{ "devDependencies": {} }' });
		assert.deepEqual(await projectsOf(gitIn(tools), claimed), ["frontend"]);
	});

	it("is the workspace of pnpm", async () => {
		const root = repository({ "app/package.json": "{}", "app/pnpm-workspace.yaml": "", "app/a/package.json": "{}" });
		assert.deepEqual(await projectsOf(gitIn(root), ["app/a/x.ts"]), ["app"]);
	});

	it("is one of several, for files in several", () => {
		const manifests = ["frontend/package.json", "api/package.json", "docs/package.json"];
		assert.deepEqual(projectsFor(["frontend/x.ts", "api/y.ts", "README.md"], manifests, []), ["api", "frontend"]);
		assert.deepEqual(projectsFor([], manifests, []), ["api", "docs", "frontend"], "no file yet: each of them");
	});

	it("gives paths from the root of the repository", () => {
		const change = { file: "a.ts", export: "a", before: "x", after: "y", line: 1, consumers: ["b.ts"] };
		const summary = (changes: object[]) => ({
			verdict: changes.length > 0 ? "warn" : "pass",
			changedFiles: 1,
			decisions: [],
			report: { kind: "delta" as const, version: "4.0.0", complete: true, changes: changes as never },
		});
		const { report, verdict } = joined([
			{ folder: "api", summary: summary([]) },
			{ folder: "web", summary: summary([change]) },
		]);
		assert.equal(verdict, "warn");
		assert.ok(report.kind === "delta");
		assert.deepEqual([report.changes[0]?.file, report.changes[0]?.consumers], ["web/a.ts", ["web/b.ts"]]);
	});
});

describe("the Fallow of a work tree", () => {
	const BIN = "node_modules/.bin/fallow";
	const bins = (version: string | null) =>
		repository(version === null ? { "x/none": "" } : { fallow: fallow(version) });

	it("is the one on the PATH, or a newer one that the project installed", async () => {
		const root = repository({ "package.json": "{}" }, { [BIN]: fallow("4.1.0") });
		for (const [onPath, path] of [
			[null, `${root}/${BIN}`],
			["3.59.1", `${root}/${BIN}`],
			["4.1.0", "fallow"],
			["10.0.0", "fallow"],
		] as const) {
			const found = await programOf(gitIn(root, bins(onPath)), root, [""]);
			assert.equal(found.kind === "found" && found.path, path, `${onPath}`);
		}
	});

	it("is the one of the workspace in a folder", async () => {
		const root = repository({ "web/package.json": "{}" }, { [`web/${BIN}`]: fallow("4.1.0") });
		const found = await programOf(gitIn(root, bins(null)), root, ["web"]);
		assert.equal(found.kind === "found" && found.path, `${root}/web/${BIN}`);
	});

	it("is never a program that is part of the repository", async () => {
		const root = repository({ [BIN]: fallow("99.0.0") });
		const found = await programOf(gitIn(root, bins(null)), root, [""]);
		assert.equal(found.kind === "failed" && found.result.kind, "not-installed");
	});
});

it("reads a path through the links of a Mac to /private", () => {
	assert.equal(repoPath("/private/tmp/app", "/private/tmp/app", "/tmp/app/src/x.ts"), "src/x.ts");
	assert.equal(repoPath("/private/tmp/app", "/tmp/app/src", "x.ts"), "src/x.ts");
	assert.equal(repoPath("/private/tmpfiles", "/private/tmpfiles", "/tmpfiles/x.ts"), undefined);
	const root = { machine: "m", root: "/private/var/app" };
	assert.equal(rootOf([root], "m", "/var/app/src"), root);
});
