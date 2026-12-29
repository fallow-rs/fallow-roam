// Runs the page tests (`npm run test:page`) in a copy of the plugin whose server is the stand-in (`server.ts`). A test
// server refuses this repository itself: it holds Pi Roam, and so other plugins, in its `node_modules`.

import { spawnSync } from "node:child_process";
import { cpSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Browser } from "@earendil-works/pi-roam/v1/testing";
import { pluginFolder } from "../plugin-folder.ts";

// Pi Roam skips a page test when it finds no browser. Here that is a failure.
await (await Browser.start()).close();

const folder = pluginFolder();
try {
	cpSync(fileURLToPath(new URL("../", import.meta.url)), join(folder, "test"), { recursive: true });
	writeFileSync(
		join(folder, "server.ts"),
		'// roam-test: keeps no state\nexport { default } from "./test/page/server.ts";\n',
	);
	const { status } = spawnSync(
		process.execPath,
		[
			"--disable-warning=ExperimentalWarning",
			"--import",
			"@earendil-works/pi-roam/v1/testing/register",
			"--test",
			"--test-timeout=120000",
			"--test-force-exit",
			...process.argv.slice(2),
			"test/page.test.tsx",
		],
		{ cwd: folder, stdio: "inherit" },
	);
	process.exitCode = status ?? 1;
} finally {
	rmSync(dirname(folder), { recursive: true, force: true });
}
