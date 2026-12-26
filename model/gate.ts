// The gate's decision, pure and in memory: no CLI run, no server call. The worker's hook calls it with the index it
// holds live and acts on the answer.

import { undecided } from "./crossing.ts";
import { cutPair } from "./cut.ts";
import { fileKey } from "./keys.ts";
import { repoPath, rootOf } from "./paths.ts";
import { CODE_MAX, DATA_NOTE, oneLine, PATH_MAX, quotable, quoted } from "./quote.ts";
import type { GateIndex, IndexChange, SessionView } from "./schemas.ts";
import { OTHERS_MAX } from "./store.ts";

/** One change as a held call meets it: small enough to keep with the call. */
export type IndexEntry = {
	readonly key: string;
	readonly contract: string;
	readonly changer: SessionView;
	/** The person of the changer, when they are known. */
	readonly owner: string | null;
	readonly export: string;
	readonly changedFile: string | null;
	readonly before: string | null;
	readonly after: string | null;
	readonly line: number | null;
	readonly added: string[];
	readonly others: string[];
	readonly othersCount: number;
	/** Whether the change is not in the work tree of the call: the changer has one of its own. */
	readonly apart: boolean;
	readonly landed: boolean;
	/** Whether the changer took back a change that the consumer had followed. */
	readonly undone: boolean;
};

/** A tool call as the gate sees it. */
export type GateCall = {
	readonly conversation: string;
	readonly machine: string;
	readonly folder: string;
	readonly path: string;
};

export type GateDecision =
	| { readonly kind: "pass"; readonly why: "off" | "unsupported" | "outside" | "clear" | "decided" }
	/** `entries`: what the conversation was told about this file, for the calls that were written before it knew. */
	| { readonly kind: "pass"; readonly why: "told"; readonly file: string; readonly entries: readonly IndexEntry[] }
	| {
			readonly kind: "hold";
			readonly file: string;
			readonly root: string;
			readonly entry: IndexEntry;
			/** The other changes of the same session that the file uses: one hold is for all of them. */
			readonly also: readonly IndexEntry[];
			/** Whether a person decides, or the agent only gets the contract: nobody decides about one change twice. */
			readonly how: "ask" | "tell";
	  };

/** The most changes that one hold is for. The next edit of the file is held for the others. */
const ENTRIES_MAX = 10;

/**
 * Decides a call of the session that `index` was made for: hold it for a contract that this conversation did not get,
 * else pass. A conversation gets a contract one time, whatever the number of files that use it.
 */
export function decide(
	index: GateIndex,
	call: GateCall,
	/** Whether the agent read about the change already, which the index may not show yet. */
	read: (entry: IndexEntry) => boolean = () => false,
): GateDecision {
	if (index.mode === "off") return { kind: "pass", why: "off" };
	const root = rootOf(index.roots, call.machine, call.folder);
	const file = root === undefined ? undefined : repoPath(root.root, call.folder, call.path);
	if (root === undefined || file === undefined) return { kind: "pass", why: "outside" };
	// Each side for itself: a good run in one repository says nothing about another one.
	if (!root.supported) return { kind: "pass", why: "unsupported" };
	const told: IndexEntry[] = [];
	const news: { readonly entry: IndexEntry; readonly how: "ask" | "tell" }[] = [];
	let decided = false;
	for (const change of index.changes) {
		if (!change.supported || change.repository !== root.repository || !reaches(change, file)) continue;
		const entry = entryOf(change, file, root.tree);
		const crossing = crossingOf(index, change.key);
		if (crossing?.told.includes(call.conversation) || read(entry)) told.push(entry);
		else if (crossing?.state === "proceeded" || crossing?.state === "settled") decided = true;
		else {
			const how = index.mode === "ask" && (crossing === undefined || undecided(crossing.state)) ? "ask" : "tell";
			news.push({ entry, how });
		}
	}
	const [first] = news;
	if (first !== undefined) {
		const { entry, how } = first;
		const same = news.filter((one) => one.how === how && one.entry.changer.session === entry.changer.session);
		const also = same.slice(1, ENTRIES_MAX).map((one) => one.entry);
		return { kind: "hold", file, root: root.root, entry, also, how };
	}
	if (told.length > 0) return { kind: "pass", why: "told", file, entries: told };
	return { kind: "pass", why: decided ? "decided" : "clear" };
}

/** The crossing of the session with the change `key`. */
export function crossingOf(index: GateIndex, key: string): GateIndex["crossings"][number] | undefined {
	return index.crossings.find((one) => one.role === "consumer" && one.change === key);
}

function reaches(entry: IndexChange, file: string): boolean {
	return entry.consumers.includes(entry.changer.name === null ? fileKey(entry.key, file) : file);
}

/** What became of the change of a held call while the call waited. */
export type Standing =
	/** The contract is the one that the decision is about. */
	| { readonly kind: "same" }
	/** The contract changed again, or its session became Private or public: `entry` is the change as it is now. */
	| { readonly kind: "newer"; readonly entry: IndexEntry }
	/** The change is gone, or no longer reaches the file. */
	| { readonly kind: "gone" };

/** Whether the change is of a Private session: the entry then has no name, no path and no code. */
export const isPrivate = ({ changer }: Pick<IndexEntry, "changer">): boolean => changer.name === null;

/** What the index says now about the change `entry` of a held call on `file`. */
export function standing(index: GateIndex, entry: IndexEntry, file: string): Standing {
	const now = index.changes.find((one) => one.key === entry.key);
	if (now === undefined || !reaches(now, file)) return { kind: "gone" };
	if (now.contract === entry.contract && isPrivate(now) === isPrivate(entry)) return { kind: "same" };
	return { kind: "newer", entry: { ...entryOf(now, file, now.tree), apart: entry.apart } };
}

/** What a conversation did not get yet about files that it edited already: Fallow found the change after the edit. */
export function lateNews(
	index: GateIndex,
	conversation: string,
): readonly { readonly entry: IndexEntry; readonly files: readonly string[]; readonly root: string }[] {
	if (index.mode !== "tell") return [];
	return index.crossings.flatMap((crossing) => {
		if (crossing.role !== "consumer" || !crossing.untold.includes(conversation)) return [];
		if (crossing.state === "proceeded" || crossing.state === "settled") return [];
		const change = index.changes.find((one) => one.key === crossing.change);
		const [file] = crossing.files;
		if (change === undefined || !change.supported || file === undefined) return [];
		const root = index.roots.find((one) => one.repository === change.repository && one.own);
		return root === undefined
			? []
			: [{ entry: entryOf(change, file, root.tree), files: crossing.files, root: root.root }];
	});
}

function entryOf(change: IndexChange, file: string, tree: string): IndexEntry {
	// The consumers of a Private change are keys: they are no names for an agent.
	const others = change.changer.name === null ? [] : change.consumers.filter((other) => other !== file);
	return {
		key: change.key,
		contract: change.contract,
		changer: change.changer,
		owner: change.owner,
		export: change.export,
		changedFile: change.changedFile,
		before: change.before,
		after: change.after,
		line: change.line,
		added: change.added,
		others: others.slice(0, OTHERS_MAX),
		othersCount: others.length,
		apart: change.tree !== tree,
		landed: change.landed,
		undone: change.undone,
	};
}

/** Another session as an agent may name it. */
export function sessionName({ name, letter }: SessionView): string {
	return name === null ? "a private session" : `session ${letter} "${quotable(name)}"`;
}

const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const paused = (file: string): string =>
	`Fallow Commons paused this edit. Nothing was written to ${file}, and your edit has no error.`;

/**
 * The reason the agent gets when the gate blocks its call, and what to do next. Each name and each piece of code in it
 * comes from another session: it stays on one line and inside its quotes, after a sentence that says what it is.
 */
export function briefFor(
	entry: IndexEntry,
	path: string,
	choice: "adopt" | "newer" | "tell",
	also: readonly IndexEntry[] = [],
): string {
	const file = oneLine(path, PATH_MAX);
	if (entry.changer.name === null) return [paused(file), ...privateNews(file, choice)].join("\n");
	const many = also.length > 0;
	const lines = [paused(file), ...(many ? manyNews([entry, ...also], file) : news(entry, file))];
	if (choice !== "tell") lines.push(`A person decided: follow the new contract${many ? "s" : ""}.`);
	if (choice === "newer")
		lines.push(
			many
				? "A contract changed again after that. These are the newest ones."
				: "The contract changed again after that. This is the newest one.",
		);
	lines.push(...nextFor(entry, file, many));
	return lines.join("\n");
}

/** What the agent gets after another call, when Fallow found a change that its earlier edits of `files` cross. */
export function noteFor(entry: IndexEntry, files: readonly string[]): string {
	const named = files.slice(0, OTHERS_MAX).map((one) => oneLine(one, PATH_MAX));
	const list = `${named.join(", ")}${files.length > named.length ? ` and ${files.length - named.length} more` : ""}`;
	const head = "Note from Fallow Commons, about an earlier edit of yours and not about this result.";
	if (entry.changer.name === null)
		return [
			head,
			`A private session changed the contract of an export that ${list} uses. Its code is private.`,
			"Tell the person about this.",
		].join("\n");
	return [
		head,
		...news(entry, list),
		entry.apart && !entry.landed
			? `Do not change ${list} for it now: the change is not in your work tree. Tell the person that ${list} must change after ${sessionName(entry.changer)} merges.`
			: `Read ${list} again. If it does not follow the new contract, edit it now.`,
	].join("\n");
}

function privateNews(file: string, choice: "adopt" | "newer" | "tell"): string[] {
	return choice === "tell"
		? [
				`A private session changed the contract of an export that ${file} uses. Its code is private.`,
				"Tell the person about this. Then send the same edit again, and it runs.",
			]
		: [
				`The owner of a private session says that ${file} must follow their new contract.`,
				"Its code is private, so ask a person for the contract. Then edit again.",
			];
}

/** What changed, on lines of its own. */
function news(entry: IndexEntry, file: string): string[] {
	const who = capital(sessionName(entry.changer));
	const name = `\`${quotable(entry.export)}\``;
	const did = entry.undone ? "took back its change of" : entry.after === null ? "removed" : "changed the contract of";
	const lines = [`${who} ${did} ${name}, and ${file} uses it.`, DATA_NOTE, ...sidesOf(entry)];
	lines.push(`Its code is at ${codeAt(entry)}. Do not change or revert that file: it is their work.`);
	if (entry.othersCount > 0) {
		const more = entry.othersCount - entry.others.length;
		const others = entry.others.map((other) => oneLine(other, PATH_MAX)).join(", ");
		lines.push(`These files use it too: ${others}${more > 0 ? ` and ${more} more` : ""}.`);
	}
	return lines;
}

/** The two sides of a change, and the exports that can stand in for one that is gone. */
function sidesOf(entry: IndexEntry): string[] {
	const { before, after } = cutPair(entry, CODE_MAX);
	const code = (text: string | null, none: string) => (text === null ? none : `«${quoted(text)}»`);
	const lines = [
		`Old contract: ${code(before, "unknown")}`,
		`New contract: ${code(after, "none, the export is gone")}`,
	];
	if (`${before}${after}`.includes("…")) lines.push("A long contract shows only the part that changed.");
	if (after === null && entry.added.length > 0)
		lines.push(
			`New exports in that file: ${entry.added.map((one) => `\`${quotable(one)}\``).join(", ")}. ` +
				"If one of them replaces it, use that one.",
		);
	return lines;
}

const codeAt = ({ changedFile, line }: IndexEntry): string =>
	`${oneLine(changedFile ?? "?", PATH_MAX)}${line === null ? "" : `:${line}`}`;

/** Several changes of one session, each with its two sides. */
function manyNews(entries: readonly IndexEntry[], file: string): string[] {
	const [first] = entries;
	const who = first === undefined ? "" : capital(sessionName(first.changer));
	return [
		`${who} changed ${entries.length} contracts that ${file} uses.`,
		DATA_NOTE,
		...entries.flatMap((entry, index) => {
			const how = entry.undone ? ", a change that was taken back" : "";
			return [`${index + 1}. \`${quotable(entry.export)}\`, at ${codeAt(entry)}${how}`, ...sidesOf(entry)];
		}),
		"Do not change or revert the files with that code: it is their work.",
	];
}

/** What to do with the held call. It depends on whether the new code is in the work tree of the call. */
function nextFor(entry: IndexEntry, file: string, many: boolean): string[] {
	const once = "Fallow Commons tells you this one time for each contract.";
	if (entry.apart && !entry.landed)
		return [
			`${many ? "Those changes are" : "That change is"} in another work tree. Look at ${oneLine(entry.changedFile ?? "?", PATH_MAX)} in yours.`,
			"Next: if it still has the old contract, keep to the old one and send the same edit again: it runs. " +
				`Then tell the person that ${file} must change after they merge.`,
			"If it has the new contract already, write the edit for that one.",
			once,
		];
	const lines = entry.apart
		? ["That change is merged now. If your copy does not have it yet, bring the base branch into your branch first."]
		: [];
	return [
		...lines,
		`Next: if your edit or the rest of ${file} uses ${many ? "one of them" : "it"}, write the edit for the new contract${many ? "s" : ""}.`,
		"If your edit is right as it is, send the same edit again, and it runs.",
		once,
	];
}

/** The reason the agent gets when the contract changed again while its call waited for a decision. */
export function changedAgain(entry: IndexEntry, path: string): string {
	return [
		paused(oneLine(path, PATH_MAX)),
		`${capital(sessionName(entry.changer))} changed the contract again while a person was asked about it.`,
		"Send the edit again: Fallow Commons then asks about the newest contract.",
	].join("\n");
}

/**
 * The reason the agent gets when the card about its call closed, and another session changed a contract that the file
 * uses too: the card was not about that one.
 */
export function alsoReached(entry: IndexEntry, path: string): string {
	return [
		paused(oneLine(path, PATH_MAX)),
		"The question about this edit is closed, and the edit can stay as it is for that one.",
		`But ${sessionName(entry.changer)} changed a contract that the file uses too.`,
		"Send the same edit again: Fallow Commons then asks about that contract.",
	].join("\n");
}

/** The server closed the card but the crossing still needs a decision. */
export function stillOpen(entry: IndexEntry, path: string): string {
	return [
		paused(oneLine(path, PATH_MAX)),
		`The server closed the card, but a person must still decide about the change from ${sessionName(entry.changer)}.`,
		"Send the same edit again. Fallow Commons will check the change again.",
	].join("\n");
}

/** The reason the agent gets for a second call while a person decides about the first one. */
export function alreadyAsked(path: string): string {
	return [
		paused(oneLine(path, PATH_MAX)),
		"A person decides about another edit of yours that uses the same contract.",
		"Read the result of that edit first. Then send this one again.",
	].join("\n");
}
