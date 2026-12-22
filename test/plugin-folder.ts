// The plugin's folder for a test server. The repository holds Pi Roam in its own `node_modules`, so the built-in
// plugins lie inside the repository, and a server refuses a plugin folder around other plugins. A test server gets a
// copy of the plugin's files instead, with a link to `node_modules`, so imports resolve as in an install.

import { cpSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = fileURLToPath(new URL("../", import.meta.url));

/** What is not part of the plugin. */
const LEFT_OUT = new Set([".git", ".github", "test", "demo", "docs", "spikes"]);

/** A new folder `fallow-roam` with a copy of the plugin's files; answers its path. */
export function pluginFolder(): string {
	const folder = join(mkdtempSync(join(tmpdir(), "commons-plugin-")), "fallow-roam");
	mkdirSync(folder);
	for (const entry of readdirSync(REPOSITORY)) {
		if (LEFT_OUT.has(entry)) continue;
		if (entry === "node_modules") symlinkSync(join(REPOSITORY, entry), join(folder, entry));
		else cpSync(join(REPOSITORY, entry), join(folder, entry), { recursive: true });
	}
	return folder;
}
