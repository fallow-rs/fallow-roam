// The side pane "Commons": the strip board. Each session is a strip, and the strip's bay says how it stands: in a
// crossing, at work, or clear to land.

import { Button, EmptyState, IconButton, Notice, Skeleton } from "@earendil-works/elanor-react";
import { ErrorLine, RefreshIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useId, useRef, useState } from "react";
import { messages } from "../messages.ts";
import { baysOf, shortNames } from "../model/arrange.ts";
import type { Board, BoardStatus, Strip } from "../model/schemas.ts";
import styles from "./commons.module.css";
import { CrossingDetail, CrossingLine } from "./crossing.tsx";
import { Path } from "./parts.tsx";
import { StripRow } from "./strip.tsx";
import { type CommonsHold, useCommons } from "./use-commons.ts";
import { useMoves } from "./use-moves.ts";

export function CommonsPaneView({ session }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const commons = useCommons(session);
	switch (commons.kind) {
		case "loading":
			return (
				<output aria-label={t("loading")} className={styles.board}>
					{["1", "2", "3"].map((key) => (
						<Skeleton className={styles.placeholder} key={key} loading>
							{" "}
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
				<EmptyState.Root>
					<EmptyState.Title level={3}>{t("none")}</EmptyState.Title>
					<EmptyState.Description>{t("noneLine")}</EmptyState.Description>
				</EmptyState.Root>
			);
		case "ready":
			return <BoardView held={commons.held} session={session} />;
	}
}

type Held = Extract<CommonsHold, { kind: "ready" }>["held"];

const stripKey = (element: HTMLElement) => element.dataset.commonsStrip ?? "";

function BoardView({ held, session }: { readonly held: Held; readonly session: string }) {
	const { t } = useMessages(messages);
	const { board } = held.data;
	const refresh = held.can.configure;
	const action = useAction(held);
	const root = useRef<HTMLDivElement>(null);
	useMoves(root, "[data-commons-strip]", stripKey);
	const bays = baysOf(board);
	const strip = (one: Strip) => (
		<StripRow
			crossings={board.crossings}
			current={one.who.session === session}
			key={one.who.session}
			packages={board.packages}
			strip={one}
		/>
	);
	return (
		<div className={styles.board} data-commons-board="" data-selectable="" ref={root}>
			<div className={styles.head}>
				<h2 className={styles.title}>{t("boardTitle")}</h2>
				<span className={styles.muted}>{t("summary", board.strips.length, bays.open, bays.aligned.length)}</span>
				<span className={styles.headEnd}>
					<Fresh status={board.status} />
					{refresh === undefined || board.strips.length === 0 ? null : (
						<IconButton
							aria-label={t("runAgain")}
							density="compact"
							hierarchy="tertiary"
							onClick={() => action.run((ctx) => refresh.refresh({}, ctx))}
							disabled={action.pending || board.status.running}
						>
							<RefreshIcon />
						</IconButton>
					)}
				</span>
			</div>
			<ErrorLine text={action.error} />
			<Problem status={board.status} />
			{board.gate === "off" ? <p className={styles.quiet}>{t("gateIsOff")}</p> : null}
			{board.strips.length === 0 ? (
				<EmptyState.Root>
					<EmptyState.Title level={3}>{t("empty")}</EmptyState.Title>
					<EmptyState.Description>{t("emptyLine")}</EmptyState.Description>
				</EmptyState.Root>
			) : (
				<>
					{board.packages.length === 0 ? null : (
						<div aria-hidden="true" className={styles.columns}>
							{shortNames(board.packages).map((name, index) => (
								<span key={board.packages[index]} title={board.packages[index]}>
									{name}
								</span>
							))}
						</div>
					)}
					<Bay
						empty={t("bayCrossingEmpty")}
						note={t("bayCrossingCount", bays.open)}
						title={t("bayCrossing")}
						tone={bays.open > 0 ? "warn" : undefined}
					>
						{bays.crossing.map((group) => (
							<div className={styles.group} key={group.key}>
								{group.rows.map((row) =>
									row.kind === "strip" ? (
										strip(row.strip)
									) : (
										<CrossingLine crossing={row.crossing} key={row.crossing.id} />
									),
								)}
							</div>
						))}
					</Bay>
					<Bay empty={t("bayWorkingEmpty")} note={t("baySessions", bays.working.length)} title={t("bayWorking")}>
						{bays.working.map(strip)}
					</Bay>
					<Bay
						empty={t("bayClearEmpty")}
						note={bays.clear.length > 0 ? t("bayClearOrder") : t("baySessions", 0)}
						title={t("bayClear")}
					>
						{bays.clear.map(strip)}
						{bays.aligned.map((crossing) => (
							<div className={styles.crossing} data-commons-crossing="aligned" key={crossing.id}>
								{crossing.export === "" ? null : (
									<h4 className={styles.alignedName}>
										<code className={styles.name}>{crossing.export}</code>
									</h4>
								)}
								<CrossingDetail crossing={crossing} />
							</div>
						))}
					</Bay>
					<UnclearList board={board} />
					<p className={styles.footnote}>{t("footnote")}</p>
				</>
			)}
		</div>
	);
}

function Bay({
	title,
	note,
	empty,
	tone,
	children,
}: {
	readonly title: string;
	readonly note: string;
	readonly empty: string;
	readonly tone?: "warn" | undefined;
	readonly children: readonly ReactNode[];
}) {
	const id = useId();
	const none = children.flat().length === 0;
	return (
		<section aria-labelledby={id} className={styles.bay} data-tone={tone}>
			<h3 className={styles.bayTitle} id={id}>
				{title} <small>{note}</small>
			</h3>
			{none ? <p className={styles.quiet}>{empty}</p> : <div className={styles.strips}>{children}</div>}
		</section>
	);
}

/** How old the board's reach is. The line is announced when it changes from one state to the next. */
function Fresh({ status }: { readonly status: BoardStatus }) {
	const { t, locale } = useMessages(messages);
	const time =
		status.ranAt === null
			? undefined
			: new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(status.ranAt);
	const text = status.running
		? t("running")
		: time === undefined
			? t("waiting")
			: status.dirtySince !== null
				? t("dirty", time)
				: t("ranAt", time);
	return (
		<span
			aria-live="polite"
			className={styles.fresh}
			data-commons-fresh={
				status.running
					? "running"
					: status.ranAt === null
						? "waiting"
						: status.dirtySince === null
							? "fresh"
							: "stale"
			}
		>
			{text}
		</span>
	);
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
			return <ProblemNotice line={t("noFallowLine")} semantic="warning" title={t("noFallow")} />;
		case "unsupported":
			return <ProblemNotice line={t("unsupportedLine")} semantic="warning" title={t("unsupported", run.version)} />;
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
	output = "",
}: {
	readonly title: string;
	readonly line: string;
	readonly semantic: "information" | "warning" | "negative";
	readonly output?: string;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const id = useId();
	return (
		<div className={styles.problem} data-commons-problem={semantic}>
			<Notice.Root live={false} semantic={semantic}>
				<Notice.Icon />
				<Notice.Title>{title}</Notice.Title>
			</Notice.Root>
			<p className={styles.quiet}>{line}</p>
			{output === "" ? null : (
				<>
					<Button
						aria-controls={id}
						aria-expanded={open}
						density="compact"
						hierarchy="tertiary"
						onClick={() => setOpen(!open)}
					>
						{t(open ? "hideOutput" : "showOutput")}
					</Button>
					<pre className={styles.code} hidden={!open} id={id}>
						{output}
					</pre>
				</>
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
		<section className={styles.unclear} data-commons-unclear="">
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
								<code className={styles.name}>{row.export}</code> <Path path={row.file} />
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
