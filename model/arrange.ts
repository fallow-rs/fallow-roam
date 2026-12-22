// How the page lays out the board: which strips and crossings stand together in each bay. Pure, so that it has tests
// of its own.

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
	/** The crossings that are settled, shown below the strips that are clear to land. */
	readonly aligned: readonly CrossingView[];
	/** How many crossings are open. */
	readonly open: number;
};

/** The bays of `board`. Each strip is in one place only, also when its session is in more than one crossing. */
export function baysOf(board: Pick<Board, "strips" | "crossings">): Bays {
	const strips = new Map(board.strips.map((strip) => [strip.who.session, strip]));
	const open = board.crossings.filter((row) => row.state.kind !== "aligned");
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
		aligned: board.crossings.filter((row) => row.state.kind === "aligned"),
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

/** What a session does now, in one line of its strip. */
export type Doing =
	| { readonly kind: "works" }
	| { readonly kind: "changed"; readonly exports: readonly string[] }
	| { readonly kind: "changer" }
	| { readonly kind: "consumer"; readonly crossing: CrossingView }
	| { readonly kind: "lands"; readonly order: number };

/** What `strip`'s session does now. An open crossing of its own edit goes before one of its change. */
export function doingOf(strip: Strip, crossings: readonly CrossingView[]): Doing {
	const open = crossings.filter((row) => row.state.kind !== "aligned");
	const consumer = open.find((row) => row.consumer.session === strip.who.session);
	if (consumer !== undefined) return { kind: "consumer", crossing: consumer };
	if (open.some((row) => row.changer.session === strip.who.session)) return { kind: "changer" };
	if (strip.bay === "clear" && strip.order !== null) return { kind: "lands", order: strip.order };
	return strip.changed.length > 0 ? { kind: "changed", exports: strip.changed } : { kind: "works" };
}

/** The short names of packages for the heads of the cells: the last part of each path, three letters. */
export function shortNames(packages: readonly string[]): string[] {
	return packages.map((path) => (path.split("/").at(-1) ?? path).slice(0, 3));
}

/** What the chip in a session's header says. */
export type ChipState =
	| { readonly kind: "clear" }
	| { readonly kind: "crossing"; readonly count: number }
	| { readonly kind: "aligned"; readonly order: number }
	| { readonly kind: "problem" };

export function chipOf(board: Board, session: string): ChipState {
	const count = board.crossings.filter(
		(row) => row.state.kind !== "aligned" && (row.changer.session === session || row.consumer.session === session),
	).length;
	if (count > 0) return { kind: "crossing", count };
	const strip = board.strips.find((one) => one.who.session === session);
	if (strip?.bay === "clear" && strip.order !== null) return { kind: "aligned", order: strip.order };
	const run = board.status.run.kind;
	// Without contract changes from Fallow, "clear" would be a claim that nobody checked.
	return run === "ok" || run === "idle" ? { kind: "clear" } : { kind: "problem" };
}

/** A diff's line, by its first two characters. */
export type DiffLine = { readonly sign: "+" | "-" | " "; readonly text: string };

/** The lines of the held call's excerpt (`- ` and `+ ` before the lines of an edit; a write has none). */
export function diffLines(excerpt: string, edit: boolean): DiffLine[] {
	return excerpt.split("\n").map((line) => {
		const sign = line.slice(0, 2);
		if (edit && (sign === "- " || sign === "+ ")) return { sign: sign[0] as "+" | "-", text: line.slice(2) };
		return { sign: " ", text: line };
	});
}
