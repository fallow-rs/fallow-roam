// What does the plugin add to a session worker? The private memory (USS, Linux only) of the workers of one server
// without the plugin and of one with a Commons at the project, each worker after one turn with one edit.
//
//   node --import @earendil-works/pi-roam/v1/testing/register bench/memory.ts

import { readdirSync, readFileSync } from "node:fs";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { Scene } from "../test/scene.ts";

const SESSIONS = 6;
const ROUNDS = 5;

/** The processes under this one: pid and command line. */
function descendants(): { pid: number; command: string }[] {
	const all = readdirSync("/proc")
		.filter((name) => /^\d+$/.test(name))
		.flatMap((name) => {
			try {
				const stat = readFileSync(`/proc/${name}/stat`, "utf8");
				const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
				const command = readFileSync(`/proc/${name}/cmdline`, "utf8").replaceAll("\0", " ");
				return [{ pid: Number(name), parent, command }];
			} catch {
				return [];
			}
		});
	const under = new Set([process.pid]);
	for (let size = 0; size !== under.size; ) {
		size = under.size;
		for (const one of all) if (under.has(one.parent)) under.add(one.pid);
	}
	return all.filter((one) => under.has(one.pid) && one.pid !== process.pid);
}

function uss(pid: number): number {
	const text = readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
	return [...text.matchAll(/^Private_(?:Clean|Dirty):\s+(\d+) kB/gm)].reduce((sum, row) => sum + Number(row[1]), 0);
}

/** The USS of each worker at the last look before it stops, in KiB, sorted. */
async function workers(plugin: boolean): Promise<number[]> {
	const scene = await Scene.start({ gate: "tell", plugin });
	const last = new Map<number, number>();
	const look = setInterval(() => {
		for (const { pid, command } of descendants()) {
			// Each session worker, and no other program: the flag is one that Pi Roam starts its workers with.
			if (!command.includes("--optimize-for-size")) continue;
			try {
				last.set(pid, uss(pid));
			} catch {
				// It stopped between the two reads.
			}
		}
	}, 100);
	try {
		await Promise.all(
			Array.from({ length: SESSIONS }, async (_, i) => {
				const edit = callAnswer("write", { path: `apps/web/src/m${i}.ts`, content: "export const n = 1;\n" });
				const session = await scene.session(`s${i}`, [edit, "Done."]);
				await scene.send(session);
				await scene.said(session, "Done.");
			}),
		);
		return [...last.values()].filter((size) => size > 0).sort((x, y) => x - y);
	} finally {
		clearInterval(look);
		await scene.close();
	}
}

const mib = (kib: number) => (kib / 1024).toFixed(1);
const middle = (sizes: readonly number[]) => sizes.toSorted((x, y) => x - y)[sizes.length >> 1]!;
const without: number[] = [];
const withOne: number[] = [];
// In turns, so a change in the load of the machine meets both.
for (let round = 0; round < ROUNDS; round++) {
	without.push(...(await workers(false)));
	withOne.push(...(await workers(true)));
}
for (const [what, sizes] of [
	["without the plugin", without],
	["with a Commons", withOne],
] as const)
	console.log(
		`${what}: n ${sizes.length}, median ${mib(middle(sizes))} MiB, ${mib(Math.min(...sizes))} to ${mib(Math.max(...sizes))} MiB`,
	);
console.log(`growth: ${mib(middle(withOne) - middle(without))} MiB`);
