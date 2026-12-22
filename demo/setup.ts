// The demo's setup, for the play script and the end-to-end tests: the harbourline project as a fresh git repository
// on `main`, and the stand-in Fallow as a program `fallow` in a folder of its own.

import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HARBOURLINE = fileURLToPath(new URL("./harbourline/", import.meta.url));
const STANDIN = fileURLToPath(new URL("./fallow-standin/fallow.mjs", import.meta.url));

/** Copies harbourline to `folder` and commits it on `main`. */
export function prepareRepository(folder: string): void {
	cpSync(HARBOURLINE, folder, { recursive: true });
	const git = (...args: string[]) =>
		execFileSync("git", args, {
			cwd: folder,
			env: {
				...process.env,
				GIT_AUTHOR_NAME: "Harbourline",
				GIT_AUTHOR_EMAIL: "demo@harbourline.invalid",
				GIT_COMMITTER_NAME: "Harbourline",
				GIT_COMMITTER_EMAIL: "demo@harbourline.invalid",
			},
			stdio: "ignore",
		});
	git("init", "--quiet", "--initial-branch=main");
	git("add", "--all");
	git("commit", "--quiet", "--no-gpg-sign", "--message", "Harbourline");
}

/** Writes a program `fallow` in `bin` that runs the stand-in; answers `bin`. */
export function installStandin(bin: string): string {
	mkdirSync(bin, { recursive: true });
	const program = join(bin, "fallow");
	writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${STANDIN}" "$@"\n`);
	chmodSync(program, 0o755);
	return bin;
}
