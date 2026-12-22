// One session's strip: its letter, its name and what it does, the counts of its claim and reach, and a cell for each
// package. A press opens the paths.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import { messages } from "../messages.ts";
import { type Doing, doingOf } from "../model/arrange.ts";
import type { CrossingView, Strip } from "../model/schemas.ts";
import styles from "./commons.module.css";
import { markOf, Path } from "./parts.tsx";

export function StripRow({
	strip,
	crossings,
	packages,
	current,
}: {
	readonly strip: Strip;
	readonly crossings: readonly CrossingView[];
	readonly packages: readonly string[];
	/** Whether it is the session around the board. */
	readonly current: boolean;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const [open, setOpen] = useState(false);
	const id = useId();
	const { who } = strip;
	const hidden = who.name === null;
	return (
		<article
			className={styles.strip}
			data-commons-strip={who.letter}
			data-current={current ? "" : undefined}
			data-mark={markOf(who.letter)}
		>
			<button
				aria-controls={id}
				aria-expanded={open}
				className={styles.stripHead}
				onClick={() => setOpen(!open)}
				type="button"
			>
				<span className={styles.tab}>
					<b>{who.letter}</b>
				</span>
				<span className={styles.main}>
					<span className={styles.stripName}>{who.name ?? t("privateSession")}</span>
					{who.person === null ? null : <span className={styles.person}>{who.person}</span>}
					<DoingLine doing={doingOf(strip, crossings)} />
				</span>
				<span className={styles.counts}>
					<span>
						<b>{strip.claimCount}</b> {t("claimUnit")}
					</span>
					<span>
						<b>{strip.reachCount}</b> {t("reachUnit")}
					</span>
				</span>
				<Cells packages={packages} strip={strip} />
			</button>
			<div className={styles.stripDetail} hidden={!open} id={id}>
				{hidden ? (
					<p className={styles.quiet}>{t("hiddenPaths")}</p>
				) : (
					<>
						<Paths count={strip.claimCount} paths={strip.claim} title={t("claim")} />
						<Paths count={strip.reachCount} paths={strip.reach} title={t("reach")} />
						{current ? null : (
							<a
								className={styles.link}
								href={links.href({ kind: "workspace", workspace: who.session as SessionId })}
							>
								{t("openSession")}
							</a>
						)}
					</>
				)}
			</div>
		</article>
	);
}

function DoingLine({ doing }: { readonly doing: Doing }) {
	const { t } = useMessages(messages);
	switch (doing.kind) {
		case "works":
			return <span className={styles.doing}>{t("doingWorks")}</span>;
		case "changed":
			return <span className={styles.doing}>{t("doingChanged", doing.exports.join(", "))}</span>;
		case "changer":
			return (
				<span className={styles.doing} data-tone="warn">
					{t("doingChanger")}
				</span>
			);
		case "lands":
			return (
				<span className={styles.doing} data-tone="ok">
					{t("doingLands", doing.order)}
				</span>
			);
		case "consumer": {
			const { state, file } = doing.crossing;
			const name = file === null ? t("hiddenFile") : (file.split("/").at(-1) ?? file);
			return (
				<span className={styles.doing} data-tone="warn">
					{state.kind === "held"
						? t("doingHeld", name)
						: state.kind === "asked"
							? t("doingAsked", state.person)
							: state.kind === "adopting"
								? t("doingAdopting")
								: state.kind === "proceeded"
									? t("doingProceeded")
									: t("doingOpen", name)}
				</span>
			);
		}
	}
}

/** A cell for each package: solid for the claim, dashed for the reach, outlined where a crossing is. */
function Cells({ strip, packages }: { readonly strip: Strip; readonly packages: readonly string[] }) {
	const { t } = useMessages(messages);
	const named = (kind: "claim" | "reach") => packages.filter((_, index) => strip.cells[index] === kind).join(", ");
	const crossing = strip.crossingCells.map((index) => packages[index]).join(", ");
	const words = [
		named("claim") === "" ? undefined : t("cellsClaim", named("claim")),
		named("reach") === "" ? undefined : t("cellsReach", named("reach")),
		crossing === "" ? undefined : t("cellsCrossing", crossing),
	].filter((one) => one !== undefined);
	return (
		<span
			aria-label={
				strip.who.name === null ? t("hiddenPaths") : words.length === 0 ? t("cellsNone") : words.join(". ")
			}
			className={styles.cells}
			role="img"
		>
			{packages.map((path, index) => (
				<i
					data-cell={strip.cells[index]}
					data-crossing={strip.crossingCells.includes(index) ? "" : undefined}
					key={path}
				/>
			))}
		</span>
	);
}

function Paths({
	title,
	paths,
	count,
}: {
	readonly title: string;
	readonly paths: readonly string[];
	readonly count: number;
}) {
	const { t } = useMessages(messages);
	if (count === 0) return null;
	return (
		<section>
			<h4 className={styles.pathsTitle}>{title}</h4>
			<ul className={styles.paths}>
				{paths.map((path) => (
					<li key={path}>
						<Path path={path} />
					</li>
				))}
			</ul>
			{count > paths.length ? <p className={styles.quiet}>{t("moreFiles", count - paths.length)}</p> : null}
		</section>
	);
}
