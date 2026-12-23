// Cuts two long signatures to the part where they differ. The signature of a class can have thousands of characters: a
// cut at its start would show the same text for both sides.

/** The start of a signature that stays, so that a reader sees what the rest is a part of. */
const HEAD_MAX = 80;

/** How far before and after the difference the text goes on. */
const AROUND = 120;

/** The marks between which a member of a class or a type stands. */
const EDGES = /[;{}\n]/;

type Pair = { readonly before: string | null; readonly after: string | null };

/** `text` cut at `max` characters. */
export const cutEnd = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/** Both sides with at most `max` characters each. When one is longer, both keep the part where they differ. */
export function cutPair({ before, after }: Pair, max: number): Pair {
	if (before === null || after === null)
		return {
			before: before === null ? null : cutEnd(before, max),
			after: after === null ? null : cutEnd(after, max),
		};
	if (before.length <= max && after.length <= max) return { before, after };
	const shorter = Math.min(before.length, after.length);
	let start = 0;
	while (start < shorter && before[start] === after[start]) start++;
	let end = 0;
	while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
	const from = startOf(before, start);
	const tail = before.length - endOf(before, before.length - end);
	return { before: around(before, from, tail, max), after: around(after, from, tail, max) };
}

/** Where the member that holds position `at` starts, or a place near `at` when its start is far away. */
function startOf(text: string, at: number): number {
	const least = Math.max(0, at - AROUND);
	for (let index = at; index > least; index--) if (EDGES.test(text[index - 1] ?? "")) return index;
	return least;
}

function endOf(text: string, at: number): number {
	const most = Math.min(text.length, at + AROUND);
	for (let index = at; index < most; index++) if (EDGES.test(text[index] ?? "")) return index + 1;
	return most;
}

/** The head of `text`, and its part from `from` to `tail` characters before its end. */
function around(text: string, from: number, tail: number, max: number): string {
	const brace = text.indexOf("{");
	const head = from === 0 ? "" : text.slice(0, Math.min(from, HEAD_MAX, brace < 0 ? HEAD_MAX : brace + 1));
	const start = from <= head.length ? head : `${head.trimEnd()} … `;
	const part = text.slice(Math.max(from, from <= head.length ? head.length : 0), text.length - tail).trim();
	const whole = `${start}${part}${tail === 0 ? "" : " …"}`;
	return cutEnd(whole, max);
}
