// Small parts that the board and the request cards share: a path, a signature and a call.

import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { Fragment, type ReactNode, useId, useState } from "react";
import { messages } from "../messages.ts";
import { type DiffLine, signatureLines } from "../model/arrange.ts";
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

/** A session in words: its letter, and its person when one is known. */
export function whoOf(view: Pick<SessionView, "letter" | "person">): string {
	return view.person === null ? view.letter : `${view.letter} (${view.person})`;
}

/** A name of code that breaks before a capital or after a dash, and not in the middle of a word. */
function Breaks({ text }: { readonly text: string }) {
	let at = 0;
	return text.split(/(?<=[-_.])|(?<=[a-z0-9])(?=[A-Z])/).map((part) => {
		at += part.length;
		return (
			<Fragment key={at}>
				{at === part.length ? null : <wbr />}
				{part}
			</Fragment>
		);
	});
}

/** The name of an export. `inTitle`: it has the size of the heading that it is in. */
export function Name({ children, inTitle = false }: { readonly children: string; readonly inTitle?: boolean }) {
	return (
		<code className={inTitle ? styles.titleName : styles.name}>
			<Breaks text={children} />
		</code>
	);
}

/** A path with its file name first: the folder is what a reader needs last. `line`: added to the name. */
export function Path({ path, line = null }: { readonly path: string; readonly line?: number | null }) {
	const cut = path.lastIndexOf("/");
	return (
		<span className={styles.path} title={path}>
			<span>
				<Breaks text={path.slice(cut + 1)} />
				{line === null ? null : `:${line}`}
			</span>
			{cut < 0 ? null : (
				<>
					{" "}
					<span className={styles.folder}>
						{path
							.slice(0, cut)
							.split("/")
							.map((part, index) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: the parts of one path keep their order.
								<Fragment key={index}>
									{index === 0 ? null : (
										<>
											/<wbr />
										</>
									)}
									{part}
								</Fragment>
							))}
					</span>
				</>
			)}
		</span>
	);
}

export function Paths({ paths }: { readonly paths: readonly string[] }) {
	return (
		<ul className={styles.paths}>
			{paths.map((path) => (
				<li key={path}>
					<Path path={path} />
				</li>
			))}
		</ul>
	);
}

/** A small label above what it names. */
export function Label({ children }: { readonly children: ReactNode }) {
	return <h4 className={styles.label}>{children}</h4>;
}

/** The signature of an export before and after its change. */
export function Signature({ before, after }: { readonly before: string | null; readonly after: string | null }) {
	const { t } = useMessages(messages);
	return (
		<>
			<Code lines={signatureLines(before, after)} />
			{after === null ? <p className={styles.gone}>{t("removed")}</p> : null}
		</>
	);
}

/** Code that breaks after a bracket or a comma, and not in the middle of a name. */
function CodeBreaks({ text }: { readonly text: string }) {
	let at = 0;
	return text.split(/(?<=[(<,{|])/).map((part) => {
		at += part.length;
		return (
			<Fragment key={at}>
				{at === part.length ? null : <wbr />}
				{part}
			</Fragment>
		);
	});
}

/** The text of a line, with the part that the other side lacks marked. */
function Text({ line: { text, changed } }: { readonly line: DiffLine }) {
	if (changed === undefined) return <CodeBreaks text={text} />;
	const [start, end] = changed;
	return (
		<>
			<CodeBreaks text={text.slice(0, start)} />
			<span className={styles.changed}>
				<CodeBreaks text={text.slice(start, end)} />
			</span>
			<CodeBreaks text={text.slice(end)} />
		</>
	);
}

/** Code with its changed lines marked: by a sign, by an element that says it, and by a colour. Long code scrolls. */
export function Code({ lines }: { readonly lines: readonly DiffLine[] }) {
	let at = 0;
	return (
		// biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must take the focus, for the keyboard.
		<pre className={styles.code} tabIndex={0}>
			{lines.map((line) => {
				at += line.text.length + 1;
				if (line.sign === "-")
					return (
						<del className={styles.line} data-sign="-" key={at}>
							<Text line={line} />
						</del>
					);
				if (line.sign === "+")
					return (
						<ins className={styles.line} data-sign="+" key={at}>
							<Text line={line} />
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

/** Content behind a button that says what it shows. */
export function Reveal({
	show,
	hide,
	children,
	first = false,
}: {
	readonly show: string;
	readonly hide: string;
	readonly children: ReactNode;
	/** Whether it starts open. */
	readonly first?: boolean;
}) {
	const [open, setOpen] = useState(first);
	const id = useId();
	return (
		<div className={styles.reveal}>
			<Button
				aria-controls={id}
				aria-expanded={open}
				density="compact"
				hierarchy="tertiary"
				onClick={() => setOpen(!open)}
				type="button"
			>
				{open ? hide : show}
			</Button>
			<div className={styles.revealed} hidden={!open} id={id}>
				{children}
			</div>
		</div>
	);
}
