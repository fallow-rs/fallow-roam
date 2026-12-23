// Boards for the tests of the page and of its layout.

import type { Board, BoardStatus, CrossingStateView, CrossingView, SessionView, Strip } from "../model/schemas.ts";

const NAMES: Record<string, readonly [string, string | null]> = {
	A: ["Refund partial sailings", "Mira"],
	B: ["Cancel flow on mobile web", "Jonas"],
	C: ["Move fares to date-fns", null],
};

export const DIALOG = "apps/web/src/account/refund-dialog.tsx";

export function who(letter: string): SessionView {
	const [name, person] = NAMES[letter] ?? [`Session ${letter}`, null];
	return { session: `session-${letter.toLowerCase()}`, letter, name, person };
}

export function strip(letter: string, more: Partial<Strip> = {}): Strip {
	return {
		who: who(letter),
		claim: [],
		reach: [],
		claimCount: 0,
		reachCount: 0,
		cells: ["none", "none"],
		crossingCells: [],
		bay: "working",
		order: null,
		changed: [],
		after: [],
		together: false,
		lastAt: 1,
		...more,
	};
}

export function crossing(
	changer: string,
	consumer: string,
	state: CrossingStateView = { kind: "open" },
	more: Partial<CrossingView> = {},
): CrossingView {
	return {
		id: `${changer}-${consumer}`,
		changer: who(changer),
		consumer: who(consumer),
		files: [DIALOG],
		export: "quoteRefund",
		changedFile: "packages/payments/src/refund.ts",
		line: 7,
		before: "function quoteRefund(booking: Booking): Quote",
		after: "function quoteRefund(booking: Booking, legs: LegId[]): Quote",
		others: ["apps/api/src/routes/refunds.ts"],
		othersCount: 3,
		apart: false,
		landed: false,
		undone: false,
		together: false,
		state,
		question: null,
		since: 1,
		stale: false,
		...more,
	};
}

export function boardWith({
	run = { kind: "ok", version: "3.60.0", complete: true },
	status = {},
	...more
}: Partial<Omit<Board, "status">> & {
	readonly run?: BoardStatus["run"];
	readonly status?: Partial<BoardStatus>;
} = {}): Board {
	return {
		status: { run, ranAt: Date.UTC(2026, 0, 5, 9, 30), running: false, dirtySince: null, ...status },
		gate: "ask",
		base: "main",
		packages: ["apps/web", "packages/payments"],
		strips: [],
		crossings: [],
		unclear: [],
		unclearCount: 0,
		...more,
	};
}
