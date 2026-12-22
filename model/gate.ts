// The gate's decision, pure and in memory: no CLI run, no server call. The worker's hook calls it with the index it
// holds live and acts on the answer.

import { holdable } from "./crossing.ts";
import { fileKey } from "./keys.ts";
import { repoPath, rootOf } from "./paths.ts";
import { CODE_MAX, DATA_NOTE, oneLine, PATH_MAX, quotable } from "./quote.ts";
import type { GateIndex, IndexChange, SessionView } from "./schemas.ts";
import { OTHERS_MAX } from "./store.ts";

/** One change as a held call meets it: small enough to keep with the call. */
export type IndexEntry = {
	readonly key: string;
	readonly contract: string;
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
	  };

/** Decides a call of the session that `index` was made for: hold it one time for a crossing this conversation was not told, else pass. */
export function decide(index: GateIndex, call: GateCall): GateDecision {
	if (index.mode === "off") return { kind: "pass", why: "off" };
	const root = rootOf(index.roots, call.machine, call.folder);
	const file = root === undefined ? undefined : repoPath(root.root, call.folder, call.path);
	if (root === undefined || file === undefined) return { kind: "pass", why: "outside" };
	// Each side for itself: a good run in one repository says nothing about another one.
	if (!root.supported) return { kind: "pass", why: "unsupported" };
	let told = false;
	for (const entry of index.changes) {
		if (!entry.supported || entry.repository !== root.repository || !reaches(entry, file)) continue;
		const crossing = index.crossings.find(
			(one) => one.role === "consumer" && one.change === entry.key && one.file === file,
		);
		if (crossing !== undefined && (crossing.told.includes(call.conversation) || !holdable(crossing.state))) {
			told = true;
			continue;
		}
		return { kind: "hold", file, root: root.root, entry: entryOf(entry, file) };
	}
	return { kind: "pass", why: told ? "told" : "clear" };
}

function reaches(entry: IndexChange, file: string): boolean {
	return entry.consumers.includes(entry.changer.name === null ? fileKey(entry.key, file) : file);
}

/** What became of the change of a held call while the call waited. */
export type Standing =
	/** The contract is the one that the decision is about. */
	| { readonly kind: "same" }
	/** The contract changed again: `entry` has the newest one. */
	| { readonly kind: "newer"; readonly entry: IndexEntry }
	/** The change is gone, or no longer reaches the file. */
	| { readonly kind: "gone" };

/** What the index says now about the change `entry` of a held call on `file`. */
export function standing(index: GateIndex, entry: IndexEntry, file: string): Standing {
	const now = index.changes.find((one) => one.key === entry.key);
	if (now === undefined || !reaches(now, file)) return { kind: "gone" };
	return now.contract === entry.contract ? { kind: "same" } : { kind: "newer", entry: entryOf(now, file) };
}

function entryOf(
	{ consumers, repository: _repository, supported: _supported, ...change }: IndexChange,
	file: string,
): IndexEntry {
	// The consumers of a Private change are keys: they are no names for an agent.
	const others = change.changer.name === null ? [] : consumers.filter((other) => other !== file);
	return { ...change, others: others.slice(0, OTHERS_MAX), othersCount: others.length };
}

/** Another session as an agent may name it. */
export function sessionName({ name, letter }: SessionView): string {
	return name === null ? "a private session" : `session ${letter} "${quotable(name)}"`;
}

/**
 * The reason the agent gets when the gate blocks its call, and what to do. Each name and each piece of code in it comes
 * from another session: it is quoted on one line, after a sentence that says what it is.
 */
export function briefFor(entry: IndexEntry, path: string, choice: "adopt" | "newer" | "tell"): string {
	const who = sessionName(entry.changer);
	const file = oneLine(path, PATH_MAX);
	if (entry.changer.name === null && choice !== "tell")
		return (
			`Fallow Commons: the owner of ${who} says that ${file} must follow their new contract. ` +
			"Its code is private, so ask a person for the contract, then edit again."
		);
	if (entry.changer.name === null)
		return (
			`Fallow Commons: ${who} changed the contract of an export that ${file} uses. ` +
			"Its code is private, so ask a person before you change this file. Call the edit again to go on."
		);
	const removed = entry.after === null;
	const code = (text: string | null, none: string) => (text === null ? none : oneLine(text, CODE_MAX));
	const lines = [
		`Fallow Commons: ${who} ${removed ? "removed" : "changed the contract of"} \`${quotable(entry.export)}\`, and ${file} uses it.`,
		DATA_NOTE,
		`Before: ${code(entry.before, "unknown")}`,
		`After:  ${code(entry.after, "removed")}`,
		`In: ${code(entry.changedFile, "?")}${entry.line === null ? "" : `:${entry.line}`}`,
	];
	if (entry.othersCount > 0) {
		const more = entry.othersCount - entry.others.length;
		const others = entry.others.map((other) => oneLine(other, PATH_MAX)).join(", ");
		lines.push(`Also in its reach: ${others}${more > 0 ? ` and ${more} more` : ""}.`);
	}
	const write = removed
		? "Change this file so that it does not use the export"
		: "Write your call for the new contract";
	lines.push(
		choice === "adopt"
			? `A person chose: adopt their contract. ${write}, then edit again.`
			: choice === "newer"
				? `A person chose: adopt their contract. It changed again after that, and this is the newest one. ${write}, then edit again.`
				: `${write}, then edit again. Fallow tells you this one time.`,
	);
	return lines.join("\n");
}

/** The reason the agent gets when the contract changed again while a person decided about the earlier one. */
export function changedAgain(entry: IndexEntry, path: string): string {
	return (
		`Fallow Commons: ${sessionName(entry.changer)} changed the contract again while a person decided about ` +
		`${oneLine(path, PATH_MAX)}. That decision was about the earlier contract. Edit again: Fallow then asks about the newest one.`
	);
}
