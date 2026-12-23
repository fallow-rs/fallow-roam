// The demo's setup, for the play script and the end-to-end tests: the harbourline project as a fresh git repository
// on `main`, and a program `fallow` in a folder of its own: the stand-in, or a real Fallow.

import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HARBOURLINE = fileURLToPath(new URL("./harbourline/", import.meta.url));
const STANDIN = fileURLToPath(new URL("./fallow-standin/fallow.mjs", import.meta.url));

/**
 * Copies harbourline to `folder`, or to the folder `inside` of it, lets `prepare` add to it, and commits it on `main`.
 */
export function prepareRepository(folder: string, prepare?: (folder: string) => void, inside = ""): void {
	cpSync(HARBOURLINE, join(folder, inside), { recursive: true });
	prepare?.(folder);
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

/** Writes a program `fallow` in `bin` that runs the Fallow at `real`, or the stand-in without one; answers `bin`. */
export function installFallow(bin: string, real: string | undefined): string {
	mkdirSync(bin, { recursive: true });
	const program = join(bin, "fallow");
	const command = real === undefined ? `"${process.execPath}" "${STANDIN}"` : `"${real}"`;
	writeFileSync(program, `#!/bin/sh\nexec ${command} "$@"\n`);
	chmodSync(program, 0o755);
	return bin;
}
