// The gate's decision, pure and in memory: no CLI run, no server call. The worker's hook calls it with the index it
// holds live and acts on the answer.

import { holdable } from "./crossing.ts";
import { repoPath, rootOf } from "./paths.ts";
import type { GateIndex, IndexChange, IndexCrossing, SessionView } from "./schemas.ts";
import { OTHERS_MAX } from "./store.ts";

/** One change as a held call meets it: small enough to keep with the call. */
export type IndexEntry = {
	readonly changer: SessionView;
	readonly export: string;
	readonly changedFile: string | null;
	readonly before: string | null;
	readonly after: string | null;
	readonly line: number | null;
	readonly others: string[];
	readonly othersCount: number;
};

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
	for (const entry of index.changes) {
		if (entry.repository !== root.repository || entry.changer.session === call.session) continue;
		if (!entry.consumers.includes(file)) continue;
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
		return { kind: "hold", file, root: root.root, entry: entryOf(entry, file), crossing };
	}
	return { kind: "pass", why: told ? "told" : "clear" };
}

function entryOf({ consumers, repository: _repository, ...change }: IndexChange, file: string): IndexEntry {
	const others = consumers.filter((other) => other !== file);
	return { ...change, others: others.slice(0, OTHERS_MAX), othersCount: others.length };
}

/** The other session as an agent may name it. */
export function sessionName(entry: IndexEntry): string {
	return entry.changer.name === null ? "a private session" : `session ${entry.changer.letter} "${entry.changer.name}"`;
}

/** The reason the agent gets when the gate blocks its call, and what to do. */
export function briefFor(entry: IndexEntry, file: string, choice: "adopt" | "tell"): string {
	const who = sessionName(entry);
	if (entry.changer.name === null)
		return (
			`Fallow Commons: ${who} changed the contract of an export that ${file} uses. ` +
			"Its code is private, so ask a person before you change this file. Call the edit again to go on."
		);
	const removed = entry.after === null;
	const lines = [
		`Fallow Commons: ${who} ${removed ? "removed" : "changed the contract of"} \`${entry.export}\`, and ${file} uses it.`,
		`Before: ${entry.before ?? "unknown"}`,
		`After:  ${entry.after ?? "removed"}`,
		`In: ${entry.changedFile ?? "?"}${entry.line === null ? "" : `:${entry.line}`}`,
	];
	if (entry.othersCount > 0) {
		const more = entry.othersCount - entry.others.length;
		lines.push(`Also in its reach: ${entry.others.join(", ")}${more > 0 ? ` and ${more} more` : ""}.`);
	}
	const write = removed
		? "Change this file so that it does not use the export"
		: "Write your call for the new contract";
	lines.push(
		choice === "adopt"
			? `A person chose: adopt their contract. ${write}, then edit again.`
			: `${write}, then edit again. Fallow tells you this one time.`,
	);
	return lines.join("\n");
}
