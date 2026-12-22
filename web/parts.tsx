// Small parts that the board and the request cards share: a session's mark, a path, a contract and a call.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { Fragment, type ReactNode } from "react";
import { messages } from "../messages.ts";
import type { DiffLine } from "../model/arrange.ts";
import type { SessionView } from "../model/schemas.ts";
import styles from "./commons.module.css";

/** The colours and patterns for session marks. The letter always stands beside them, so no reader needs the colour. */
const MARKS = 4;

/** Which colour and pattern session `letter` has. */
export function markOf(letter: string): string {
	let n = 0;
	for (const char of letter) n = n * 26 + (char.charCodeAt(0) - 64);
	return String((((n - 1) % MARKS) + MARKS) % MARKS);
}

/** A session's letter in a small box. */
export function Mark({ letter }: { readonly letter: string }) {
	const { t } = useMessages(messages);
	return (
		<span aria-label={t("sessionMark", letter)} className={styles.mark} data-mark={markOf(letter)} role="img">
			{letter}
		</span>
	);
}

/** A session in words: its letter, and its person when one is known. */
export function whoOf(view: Pick<SessionView, "letter" | "person">): string {
	return view.person === null ? view.letter : `${view.letter} (${view.person})`;
}

/** A path that breaks after a slash and not inside a name. */
export function Path({ path }: { readonly path: string }) {
	const parts = path.split("/");
	let at = 0;
	return (
		<span className={styles.path}>
			{parts.map((part, index) => {
				at += part.length + 1;
				return (
					<Fragment key={at}>
						{index === parts.length - 1 ? part : `${part}/`}
						{index === parts.length - 1 ? null : <wbr />}
					</Fragment>
				);
			})}
		</span>
	);
}

/** One side of a crossing: its head, what it holds, and where it is. */
export function Side({
	letter,
	title,
	note,
	children,
	place,
}: {
	readonly letter: string;
	readonly title: ReactNode;
	readonly note?: ReactNode;
	readonly children?: ReactNode;
	readonly place?: string | undefined;
}) {
	return (
		<div className={styles.side}>
			<div className={styles.sideHead}>
				<Mark letter={letter} />
				<span className={styles.sideTitle}>{title}</span>
				{note === undefined ? null : <span className={styles.muted}>{note}</span>}
			</div>
			{children}
			{place === undefined ? null : (
				<div className={styles.place}>
					<Path path={place} />
				</div>
			)}
		</div>
	);
}

/** A contract before and after its change. */
export function Contract({ before, after }: { readonly before: string | null; readonly after: string | null }) {
	const { t } = useMessages(messages);
	const lines: DiffLine[] = [];
	if (before !== null) lines.push(...before.split("\n").map((text) => ({ sign: "-" as const, text })));
	if (after !== null) lines.push(...after.split("\n").map((text) => ({ sign: "+" as const, text })));
	return (
		<>
			<Code lines={lines} />
			{after === null ? <p className={styles.gone}>{t("removed")}</p> : null}
		</>
	);
}

/** Code with its changed lines marked: by a sign, by an element that says it, and by a colour. */
export function Code({ lines }: { readonly lines: readonly DiffLine[] }) {
	let at = 0;
	return (
		<pre className={styles.code}>
			{lines.map((line) => {
				at += line.text.length + 1;
				if (line.sign === "-")
					return (
						<del className={styles.line} data-sign="-" key={at}>
							{line.text}
						</del>
					);
				if (line.sign === "+")
					return (
						<ins className={styles.line} data-sign="+" key={at}>
							{line.text}
						</ins>
					);
				return (
					<span className={styles.line} key={at}>
						{line.text}
					</span>
				);
			})}
		</pre>
	);
}
