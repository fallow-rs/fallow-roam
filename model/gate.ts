// The gate's decision, pure and in memory: no CLI run, no server call. The worker's hook calls it with the index it
// holds live and acts on the answer.

import { holdable } from "./crossing.ts";
import { repoPath, rootOf } from "./paths.ts";
import type { GateIndex, IndexCrossing, IndexEntry } from "./schemas.ts";

/** A tool call as the gate sees it. */
export type GateCall = {
	readonly session: string;
	readonly conversation: string;
	readonly machine: string;
	readonly folder: string;
	readonly path: string;
};

export type GateDecision =
	| { readonly kind: "pass"; readonly why: "off" | "unsupported" | "outside" | "clear" | "told" | "decided" }
	| {
			readonly kind: "hold";
			readonly file: string;
			readonly root: string;
			readonly entry: IndexEntry;
			/** The crossing, if the server knows it already. */
			readonly crossing: IndexCrossing | undefined;
	  };

/** Decides a call: hold it one time for a crossing this conversation was not told, else pass. */
export function decide(index: GateIndex, call: GateCall): GateDecision {
	if (index.mode === "off") return { kind: "pass", why: "off" };
	if (!index.supported) return { kind: "pass", why: "unsupported" };
	const root = rootOf(index.roots, call.machine, call.folder);
	const file = root === undefined ? undefined : repoPath(root.root, call.folder, call.path);
	if (root === undefined || file === undefined) return { kind: "pass", why: "outside" };
	let told = false;
	for (const entry of index.entries) {
		if (entry.file !== file || entry.changer.session === call.session) continue;
		const crossing = index.crossings.find(
			(one) =>
				one.changer === entry.changer.session &&
				one.consumer === call.session &&
				one.file === file &&
				one.export === entry.export,
		);
		if (crossing !== undefined && (crossing.told.includes(call.conversation) || !holdable(crossing.state))) {
			told = true;
			continue;
		}
		return { kind: "hold", file, root: root.root, entry, crossing };
	}
	return { kind: "pass", why: told ? "told" : "clear" };
}

/** The other session as an agent may name it. */
export function sessionName(entry: IndexEntry): string {
	return entry.changer.name === null ? "a private session" : `session ${entry.changer.letter} "${entry.changer.name}"`;
}

/** The reason the agent gets when the gate blocks its call, and what to do. */
export function briefFor(entry: IndexEntry, file: string, choice: "adopt" | "tell" | "private"): string {
	const who = sessionName(entry);
	if (entry.before === null || entry.after === null || choice === "private")
		return (
			`Fallow Commons: ${who} changed the contract of an export that ${file} uses. ` +
			"Its code is private, so ask its owner before you change this file. Call the edit again to go on."
		);
	const lines = [
		`Fallow Commons: ${who} changed the contract of \`${entry.export}\`, and ${file} uses it.`,
		`Before: ${entry.before}`,
		`After:  ${entry.after}`,
		`In: ${entry.changedFile ?? "?"}${entry.line === null ? "" : `:${entry.line}`}`,
	];
	if (entry.others.length > 0) lines.push(`Also in its reach: ${entry.others.slice(0, 5).join(", ")}.`);
	lines.push(
		choice === "adopt"
			? "A person chose: adopt their contract. Write your call again for the new contract, then edit."
			: "Write your call for the new contract, then edit again. Fallow tells you this one time.",
	);
	return lines.join("\n");
}
