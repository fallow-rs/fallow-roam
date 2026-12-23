// How the page lays out the board: which strips and crossings stand together in each bay. Pure, so that it has tests
// of its own.

import { unsettled } from "./crossing.ts";
import { cutPair } from "./cut.ts";
import type { Board, CrossingView, Strip } from "./schemas.ts";

/** A row of a crossing group: a session's strip, or a crossing between the strips around it. */
export type GroupRow =
	| { readonly kind: "strip"; readonly strip: Strip }
	| { readonly kind: "crossing"; readonly crossing: CrossingView };

/** Sessions tied together by open crossings. */
export type Group = { readonly key: string; readonly rows: readonly GroupRow[] };

export type Bays = {
	readonly crossing: readonly Group[];
	readonly working: readonly Strip[];
	/** In landing order. */
	readonly clear: readonly Strip[];
	/** The crossings that need nothing any more. */
	readonly done: readonly CrossingView[];
	/** How many crossings are open. */
	readonly open: number;
};

/** The bays of `board`. Each strip is in one place only, also when its session is in more than one crossing. */
export function baysOf(board: Pick<Board, "strips" | "crossings">): Bays {
	const strips = new Map(board.strips.map((strip) => [strip.who.session, strip]));
	const open = board.crossings.filter((row) => unsettled(row.state));
	const groups: Group[] = [];
	const left = new Set(open);
	while (left.size > 0) {
		const [first] = left;
		const sessions = new Set([first!.changer.session, first!.consumer.session]);
		const members: CrossingView[] = [];
		// Each pass adds the crossings that touch the group, until none does.
		for (let grew = true; grew; ) {
			grew = false;
			for (const row of left) {
				if (!sessions.has(row.changer.session) && !sessions.has(row.consumer.session)) continue;
				sessions.add(row.changer.session);
				sessions.add(row.consumer.session);
				members.push(row);
				left.delete(row);
				grew = true;
			}
		}
		groups.push({ key: [...sessions].sort().join("|"), rows: rowsOf(members, strips) });
	}
	return {
		crossing: groups,
		working: board.strips.filter((strip) => strip.bay === "working"),
		clear: board.strips
			.filter((strip) => strip.bay === "clear")
			.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)),
		done: board.crossings.filter((row) => !unsettled(row.state)),
		open: open.length,
	};
}

/** The rows of a group: the session that made a change, its crossings, and below each one the session it reaches. */
function rowsOf(crossings: readonly CrossingView[], strips: ReadonlyMap<string, Strip>): GroupRow[] {
	const rows: GroupRow[] = [];
	const shown = new Set<string>();
	const show = (session: string) => {
		const strip = strips.get(session);
		if (strip === undefined || shown.has(session)) return;
		shown.add(session);
		rows.push({ kind: "strip", strip });
	};
	for (const crossing of crossings) {
		show(crossing.changer.session);
		rows.push({ kind: "crossing", crossing });
		show(crossing.consumer.session);
	}
	return rows;
}

/** Where a session stands with its merge. */
export type Merge =
	| { readonly kind: "ready" }
	/** Other sessions wait for its merge. */
	| { readonly kind: "first" }
	| { readonly kind: "after"; readonly letters: readonly string[] }
	/** Its order goes round: it waits for a session that waits for it. */
	| { readonly kind: "together" };

/** What a session does now, in one line of its strip. */
export type Doing =
	| { readonly kind: "works" }
	| { readonly kind: "idle"; readonly at: number }
	| { readonly kind: "changed"; readonly exports: readonly string[] }
	/** `letters`: the sessions that use its change. */
	| { readonly kind: "changer"; readonly letters: readonly string[] }
	| { readonly kind: "consumer"; readonly crossing: CrossingView }
	| { readonly kind: "merge"; readonly merge: Merge };

/** The time without an edit after which a session counts as idle on the board. */
export const IDLE_MS = 30 * 60_000;

/** How `strip`'s session merges, next to the others of the board. */
export function mergeOf(strip: Strip, strips: readonly Strip[]): Merge {
	if (strip.together) return { kind: "together" };
	if (strip.after.length > 0) return { kind: "after", letters: strip.after };
	return strips.some((one) => one.after.includes(strip.who.letter)) ? { kind: "first" } : { kind: "ready" };
}

/** What `strip`'s session does now. An open crossing of its own edit goes before one of its change. */
export function doingOf(strip: Strip, { strips, crossings }: Pick<Board, "strips" | "crossings">, now: number): Doing {
	const open = crossings.filter((row) => unsettled(row.state));
	const own = open.filter((row) => row.consumer.session === strip.who.session);
	// The one that waits for a person first.
	const consumer = own.find((row) => waits(row)) ?? own[0];
	if (consumer !== undefined) return { kind: "consumer", crossing: consumer };
	const users = open.flatMap((row) => (row.changer.session === strip.who.session ? [row.consumer.letter] : []));
	if (users.length > 0) return { kind: "changer", letters: [...new Set(users)].sort() };
	if (strip.bay === "clear") return { kind: "merge", merge: mergeOf(strip, strips) };
	if (strip.changed.length > 0) return { kind: "changed", exports: strip.changed };
	return now - strip.lastAt > IDLE_MS ? { kind: "idle", at: strip.lastAt } : { kind: "works" };
}

/** Whether an edit is on hold for the answer of a person. */
export function waits({ state }: Pick<CrossingView, "state">): boolean {
	return state.kind === "held" || state.kind === "asked";
}

/** The short names of packages: the last part of each path, or the full path when two have the same last part. */
export function packageNames(packages: readonly string[]): string[] {
	const last = packages.map((path) => path.split("/").at(-1) ?? path);
	return packages.map((path, index) => (last.filter((one) => one === last[index]).length > 1 ? path : last[index]!));
}

/** The packages that a session changed, and the other packages that its change affects. */
export function flowOf(strip: Pick<Strip, "cells">, packages: readonly string[]) {
	const names = packageNames(packages);
	const of = (cell: Strip["cells"][number]) => names.filter((_, index) => strip.cells[index] === cell);
	return { from: of("claim"), to: of("reach") };
}

/** What the chip in a session's header says. */
export type ChipState =
	| { readonly kind: "clear" }
	/** An edit of the session is on hold, or the session must answer for its change. */
	| { readonly kind: "answer" }
	/** An edit of the session is on hold until `person`, the owner of the change, answers. `""`: no name to show. */
	| { readonly kind: "waits"; readonly person: string }
	| { readonly kind: "crossing"; readonly count: number }
	| { readonly kind: "merge"; readonly merge: Merge }
	| { readonly kind: "problem" };

export function chipOf(board: Board, session: string): ChipState {
	const own = board.crossings.filter(
		(row) => unsettled(row.state) && (row.changer.session === session || row.consumer.session === session),
	);
	const answers = ({ state, changer, consumer }: CrossingView) =>
		(state.kind === "held" && consumer.session === session) ||
		(state.kind === "asked" && changer.session === session);
	if (own.some(answers)) return { kind: "answer" };
	for (const { state, consumer } of own)
		if (state.kind === "asked" && consumer.session === session) return { kind: "waits", person: state.person };
	if (own.length > 0) return { kind: "crossing", count: own.length };
	// Without contract changes from Fallow, "no crossings" would be a claim that nobody checked.
	if (!checked(board)) return { kind: "problem" };
	const strip = board.strips.find((one) => one.who.session === session);
	return strip?.bay === "clear" ? { kind: "merge", merge: mergeOf(strip, board.strips) } : { kind: "clear" };
}

/** Whether Fallow can find crossings: a board without them then says something. */
export function checked({ status: { run } }: Pick<Board, "status">): boolean {
	return run.kind === "ok" || run.kind === "idle";
}

/** A diff's line, by its first two characters. `changed`: where the part starts and ends that the other side lacks. */
export type DiffLine = {
	readonly sign: "+" | "-" | " ";
	readonly text: string;
	readonly changed?: readonly [number, number];
};

/** The longest signature that a reader sees: a longer one shows the part that changed. */
const SHOWN_MAX = 400;

const WORD = /[\p{L}\p{N}_$]/u;

/** Both sides of a signature as lines, each with the part that is different. */
export function signatureLines(before: string | null, after: string | null): DiffLine[] {
	const cut = cutPair({ before, after }, SHOWN_MAX);
	if (cut.before === null || cut.after === null)
		return [
			...(cut.before === null ? [] : [{ sign: "-" as const, text: cut.before }]),
			...(cut.after === null ? [] : [{ sign: "+" as const, text: cut.after }]),
		];
	const [a, b] = [cut.before, cut.after];
	const shorter = Math.min(a.length, b.length);
	const inWord = (text: string, at: number) => WORD.test(text[at - 1] ?? "") && WORD.test(text[at] ?? "");
	let start = 0;
	while (start < shorter && a[start] === b[start]) start++;
	// A name that changed is marked as a whole.
	while (start > 0 && (inWord(a, start) || inWord(b, start))) start--;
	let end = 0;
	while (end < shorter - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
	while (end > 0 && (inWord(a, a.length - end) || inWord(b, b.length - end))) end--;
	const line = (sign: "+" | "-", text: string): DiffLine => {
		// The comma before a new parameter says nothing, and it must not start a line.
		const from = start + (/^[,\s]*/.exec(text.slice(start, text.length - end))?.[0].length ?? 0);
		const to = text.length - end;
		return to > from && end + start > 0 ? { sign, text, changed: [from, to] } : { sign, text };
	};
	return [line("-", a), line("+", b)];
}

/** The lines of the held call's excerpt (`- ` and `+ ` before the lines of an edit; a write has none). */
export function diffLines(excerpt: string, edit: boolean): DiffLine[] {
	return excerpt.split("\n").map((line) => {
		const sign = line.slice(0, 2);
		if (edit && (sign === "- " || sign === "+ ")) return { sign: sign[0] as "+" | "-", text: line.slice(2) };
		return { sign: " ", text: line };
	});
}
