// A crossing on the board: one line between the strips of its two sessions, which opens to show both sides.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import { messages } from "../messages.ts";
import type { CrossingView } from "../model/schemas.ts";
import styles from "./commons.module.css";
import { Contract, Path, Side, whoOf } from "./parts.tsx";

/** The line of an open crossing, and its two sides below it. Open crossings start open: they are why the board is. */
export function CrossingLine({ crossing }: { readonly crossing: CrossingView }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(true);
	const id = useId();
	const { letter: changer } = crossing.changer;
	const { letter: consumer } = crossing.consumer;
	return (
		<div data-commons-crossing={crossing.state.kind}>
			<button
				aria-controls={id}
				aria-expanded={open}
				className={styles.crossingLine}
				onClick={() => setOpen(!open)}
				type="button"
			>
				<span aria-hidden="true" className={styles.cross}>
					×
				</span>
				<span className={styles.crossingText}>
					{crossing.export === "" ? (
						t("crossingLinePrivate", changer, consumer)
					) : (
						<>
							<code className={styles.name}>{crossing.export}</code>: {t("crossingLine", changer, consumer)}
						</>
					)}
				</span>
				<span className={styles.muted}>{t(open ? "hide" : "show")}</span>
			</button>
			<div className={styles.crossing} hidden={!open} id={id}>
				<CrossingDetail crossing={crossing} />
			</div>
		</div>
	);
}

/** Both sides of a crossing, what else is in the reach, and its state. */
export function CrossingDetail({ crossing }: { readonly crossing: CrossingView }) {
	const { t } = useMessages(messages);
	const hidden = crossing.export === "";
	const { state } = crossing;
	const place =
		crossing.changedFile === null
			? undefined
			: `${crossing.changedFile}${crossing.line === null ? "" : `:${crossing.line}`}`;
	const more = crossing.othersCount - crossing.others.length;
	const person = crossing.changer.person ?? undefined;
	return (
		<div className={styles.sidesBox}>
			<div className={styles.sides}>
				<Side letter={crossing.changer.letter} note={person} place={place} title={t("theirSide")}>
					{hidden ? (
						<p className={styles.quiet}>
							{t(crossing.changer.name === null ? "hiddenContract" : "hiddenCrossing")}
						</p>
					) : (
						<Contract after={crossing.after} before={crossing.before} />
					)}
				</Side>
				<Side
					letter={crossing.consumer.letter}
					note={crossing.consumer.person ?? undefined}
					place={crossing.file ?? undefined}
					title={t("consumerSide")}
				>
					{crossing.file === null ? <p className={styles.quiet}>{t("hiddenFile")}</p> : null}
				</Side>
			</div>
			{crossing.others.length === 0 ? null : (
				<p className={styles.quiet}>
					{t("alsoReaches")}{" "}
					{crossing.others.map((path, index) => (
						<span key={path}>
							{index === 0 ? "" : ", "}
							<Path path={path} />
						</span>
					))}
					{more > 0 ? ` ${t("andMore", more)}` : ""}
				</p>
			)}
			<p className={styles.state} data-tone={state.kind === "aligned" ? "ok" : "warn"}>
				{state.kind === "open"
					? t("stateOpen")
					: state.kind === "held"
						? t("stateHeld")
						: state.kind === "asked"
							? t("stateAsked", state.person)
							: state.kind === "adopting"
								? t("stateAdopting")
								: state.kind === "aligned"
									? t("stateAligned", whoOf(crossing.changer), whoOf(crossing.consumer))
									: t("stateProceeded")}
			</p>
			{crossing.stale ? <p className={styles.quiet}>{t("stale")}</p> : null}
		</div>
	);
}
