// The side pane "Commons": the strip board. Each session is a strip, and the strip's bay says how it stands: in a
// crossing, at work, or ready to merge.

import { CopyButton, EmptyState, IconButton, Notice, Skeleton } from "@earendil-works/elanor-react";
import { ErrorLine, RefreshIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useId, useRef, useState } from "react";
import { messages } from "../messages.ts";
import { baysOf, checked } from "../model/arrange.ts";
import type { Board, BoardStatus, CrossingView, Strip } from "../model/schemas.ts";
import styles from "./commons.module.css";
import { CrossingLine } from "./crossing.tsx";
import { Name, Path, Reveal } from "./parts.tsx";
import { StripRow } from "./strip.tsx";
import { type CommonsHeld, useCommons } from "./use-commons.ts";
import { useMoves } from "./use-moves.ts";

/** How a person gets a Fallow that gives contract changes. */
const INSTALL = "npm install --global fallow";

export function CommonsPaneView({ session }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const commons = useCommons(session);
	switch (commons.kind) {
		case "loading":
			return (
				<output className={styles.board}>
					<span className={styles.muted}>{t("loading")}</span>
					{["1", "2", "3"].map((key) => (
						<Skeleton key={key} loading>
							<div className={styles.placeholder} />
						</Skeleton>
					))}
				</output>
			);
		case "failed":
			return (
				<div className={styles.board}>
					<ErrorLine text={commons.error} />
				</div>
			);
		case "none":
			return (
				<div className={styles.board}>
					<Empty line={t("noneLine")} title={t("none")} />
				</div>
			);
		case "ready":
			return <BoardView held={commons.held} session={session} />;
	}
}

function Empty({ title, line }: { readonly title: string; readonly line: string }) {
	return (
		<EmptyState.Root>
			<EmptyState.Body>
				<EmptyState.Copy>
					<EmptyState.Title level={3}>{title}</EmptyState.Title>
					<EmptyState.Description>{line}</EmptyState.Description>
				</EmptyState.Copy>
			</EmptyState.Body>
		</EmptyState.Root>
	);
}

const stripKey = (element: HTMLElement) => element.dataset.commonsStrip ?? "";

function BoardView({ held, session }: { readonly held: CommonsHeld; readonly session: string }) {
	const { t } = useMessages(messages);
	const { board } = held.data;
	const refresh = held.can.configure;
	const action = useAction(held);
	const root = useRef<HTMLDivElement>(null);
	useMoves(root, "[data-commons-strip]", stripKey);
	const bays = baysOf(board);
	const known = checked(board);
	const strip = (one: Strip) => (
		<StripRow board={board} current={one.who.session === session} key={one.who.session} strip={one} />
	);
	// The crossings of the reader's session start open. The other ones say enough in one line.
	const first = ({ changer, consumer }: CrossingView) =>
		bays.open === 1 || changer.session === session || consumer.session === session;
	return (
		<div className={styles.board} data-commons-board="" data-selectable="" ref={root}>
			<div className={styles.head}>
				<div className={styles.headText}>
					<h2 className={styles.title}>{t("boardTitle")}</h2>
					<p className={styles.facts}>
						{board.strips.length === 0 ? null : (
							<span>
								{known || bays.open > 0
									? t("summary", board.strips.length, bays.open)
									: t("summaryUnchecked", board.strips.length)}
							</span>
						)}
						<Fresh status={board.status} />
					</p>
				</div>
				<span className={styles.headEnd}>
					{refresh === undefined || board.strips.length === 0 ? null : (
						<IconButton
							aria-label={t("runAgain")}
							density="compact"
							disabled={action.pending || board.status.running}
							hierarchy="tertiary"
							onClick={() => action.run((ctx) => refresh.refresh({}, ctx))}
						>
							<RefreshIcon />
						</IconButton>
					)}
				</span>
			</div>
			<output className={styles.announced}>{known ? t("announce", bays.open) : ""}</output>
			<ErrorLine text={action.error} />
			<Problem status={board.status} />
			{board.gate === "off" ? <p className={styles.quiet}>{t("gateIsOff")}</p> : null}
			{board.strips.length === 0 ? (
				board.status.run.kind === "not-repository" ? null : (
					<Empty line={t("emptyLine")} title={t("empty")} />
				)
			) : (
				<>
					<Bay
						empty={t(known ? "bayCrossingEmpty" : "bayCrossingUnchecked")}
						note={known || bays.open > 0 ? t("bayCrossingCount", bays.open) : ""}
						title={t("bayCrossing")}
						tone={bays.open > 0 ? "warn" : undefined}
					>
						{bays.crossing.map((group) => (
							<div className={styles.group} key={group.key}>
								{group.rows.map((row) =>
									row.kind === "strip" ? (
										strip(row.strip)
									) : (
										<CrossingLine
											crossing={row.crossing}
											first={first(row.crossing)}
											held={held}
											key={row.crossing.id}
										/>
									),
								)}
							</div>
						))}
					</Bay>
					<Bay
						empty={t("bayWorkingEmpty")}
						note={bays.working.length === 0 ? "" : t("baySessions", bays.working.length)}
						title={t("bayWorking")}
					>
						{bays.working.map(strip)}
					</Bay>
					{bays.clear.length === 0 ? null : (
						<Bay note={bays.clear.length > 1 ? t("bayClearOrder") : ""} title={t("bayClear")}>
							{bays.clear.map(strip)}
						</Bay>
					)}
					{bays.done.length === 0 ? null : (
						<Bay note={t("bayDoneCount", bays.done.length)} title={t("bayDone")}>
							{bays.done.map((crossing) => (
								<CrossingLine crossing={crossing} first={false} held={held} key={crossing.id} />
							))}
						</Bay>
					)}
					<UnclearList board={board} />
				</>
			)}
			<Reveal hide={t("howTitle")} show={t("howTitle")}>
				<ul className={styles.how}>
					<li>
						{t("how1")} {board.base === "" ? null : t("comparedWith", board.base)}
					</li>
					<li>{t("how2")}</li>
					<li>{t("how3")}</li>
					<li>{t("how4")}</li>
				</ul>
			</Reveal>
		</div>
	);
}

function Bay({
	title,
	note,
	empty = "",
	tone,
	children,
}: {
	readonly title: string;
	readonly note: string;
	readonly empty?: string;
	readonly tone?: "warn" | undefined;
	readonly children: readonly ReactNode[];
}) {
	const id = useId();
	const none = children.flat().length === 0;
	return (
		<section aria-labelledby={id} className={styles.bay} data-tone={tone}>
			<h3 className={styles.bayTitle} id={id}>
				{title} {note === "" ? null : <small>{note}</small>}
			</h3>
			{none ? <p className={styles.quiet}>{empty}</p> : <div className={styles.strips}>{children}</div>}
		</section>
	);
}

/** How old the last check of the board is. Not announced: a screen reader gets the number of crossings. */
function Fresh({ status }: { readonly status: BoardStatus }) {
	const { t, locale } = useMessages(messages);
	const time =
		status.ranAt === null
			? undefined
			: new Intl.DateTimeFormat(locale, { hour: "2-digit", hourCycle: "h23", minute: "2-digit" }).format(
					status.ranAt,
				);
	const [state, text] = status.running
		? ["running", t("running")]
		: time === undefined
			? ["waiting", t("waiting")]
			: status.dirtySince !== null
				? ["stale", t("dirty", time)]
				: ["fresh", t("ranAt", time)];
	return <span data-commons-fresh={state}>{text}</span>;
}

/** Why the board has no crossings to show, or not all: no Fallow, an old one, no repository, or a failed run. */
function Problem({ status }: { readonly status: BoardStatus }) {
	const { t } = useMessages(messages);
	const { run } = status;
	switch (run.kind) {
		case "idle":
			return null;
		case "ok":
			return run.complete ? null : <p className={styles.quiet}>{t("cut")}</p>;
		case "no-fallow":
			return <ProblemNotice command={INSTALL} line={t("noFallowLine")} semantic="warning" title={t("noFallow")} />;
		case "unsupported":
			return (
				<ProblemNotice
					command={INSTALL}
					line={t("unsupportedLine")}
					semantic="warning"
					title={t("unsupported", run.version)}
				/>
			);
		case "not-repository":
			return <ProblemNotice line={t("notRepositoryLine")} semantic="information" title={t("notRepository")} />;
		case "failed":
			return (
				<ProblemNotice
					line={`${run.message} ${t("failedLine")}`}
					output={run.output}
					semantic="negative"
					title={t("failed")}
				/>
			);
	}
}

function ProblemNotice({
	title,
	line,
	semantic,
	command,
	output = "",
}: {
	readonly title: string;
	readonly line: string;
	readonly semantic: "information" | "warning" | "negative";
	/** What a person runs to solve it. */
	readonly command?: string;
	readonly output?: string;
}) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.problem} data-commons-problem={semantic}>
			<Notice.Root live={false} semantic={semantic}>
				<Notice.Icon />
				<Notice.Title>{title}</Notice.Title>
			</Notice.Root>
			<p className={styles.quiet}>{line}</p>
			{command === undefined ? null : (
				<div className={styles.command}>
					<code className={styles.name}>{command}</code>
					<CopyButton aria-label={t("copyCommand")} copiedLabel={t("copied")} density="compact" value={command} />
				</div>
			)}
			{output === "" ? null : (
				<Reveal hide={t("hideOutput")} show={t("showOutput")}>
					{/* biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must take the focus. */}
					<pre className={styles.code} tabIndex={0}>
						{output}
					</pre>
				</Reveal>
			)}
		</div>
	);
}

const REASONS = {
	inferred_return_type: "reasonReturn",
	inferred_type: "reasonType",
	referenced_type_changed: "reasonReference",
	unsupported_syntax: "reasonSyntax",
	parse_error: "reasonParse",
} as const;

/** The exports that Fallow cannot tell: quiet, closed at first, and never a warning. */
function UnclearList({ board }: { readonly board: Board }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const id = useId();
	if (board.unclearCount === 0) return null;
	const more = board.unclearCount - board.unclear.length;
	return (
		<section data-commons-unclear="">
			<button
				aria-controls={id}
				aria-expanded={open}
				className={styles.unclearHead}
				onClick={() => setOpen(!open)}
				type="button"
			>
				<span>{t("unclear", board.unclearCount)}</span>
				<span className={styles.muted}>{t(open ? "hide" : "show")}</span>
			</button>
			<div hidden={!open} id={id}>
				<p className={styles.quiet}>{t("unclearLine")}</p>
				<ul className={styles.paths}>
					{board.unclear.map((row) => {
						const reason = row.reason === null ? undefined : REASONS[row.reason as keyof typeof REASONS];
						return (
							<li key={`${row.file} ${row.export}`}>
								<Name>{row.export}</Name> <Path path={row.file} />
								{reason === undefined ? null : <span className={styles.muted}> {t(reason)}</span>}
							</li>
						);
					})}
				</ul>
				{more > 0 ? <p className={styles.quiet}>{t("andMore", more)}</p> : null}
			</div>
		</section>
	);
}
