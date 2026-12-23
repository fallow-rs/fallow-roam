// One session's strip: its letter, its name, what it does now, and how much it changed and affects. A press opens the
// packages and the paths.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import { messages } from "../messages.ts";
import { type Doing, doingOf, flowOf, type Merge, packageNames } from "../model/arrange.ts";
import type { Board, Strip } from "../model/schemas.ts";
import styles from "./commons.module.css";
import { Label, markOf, Paths } from "./parts.tsx";

export function StripRow({
	strip,
	board,
	current,
}: {
	readonly strip: Strip;
	readonly board: Board;
	/** Whether it is the session around the board. */
	readonly current: boolean;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const [open, setOpen] = useState(false);
	const id = useId();
	const { who } = strip;
	const hidden = who.name === null;
	const { from, to } = flowOf(strip, board.packages);
	return (
		<article
			aria-label={`${who.letter}, ${who.name ?? t("privateSession")}`}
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
					<span className={styles.stripTop}>
						<span className={styles.stripName}>{who.name ?? t("privateSession")}</span>
						<span className={styles.muted}>
							{[who.person, current ? t("thisSession") : null].filter((one) => one !== null).join(", ")}
						</span>
					</span>
					<DoingLine doing={doingOf(strip, board, Date.now())} />
					<span className={styles.facts}>
						<span>{t("changedCount", strip.claimCount)}</span>
						{strip.reachCount === 0 ? null : <span>{t("affectedCount", strip.reachCount)}</span>}
						{from.length === 0 ? null : (
							<span className={styles.flow}>
								{from.join(", ")}
								{to.length === 0 ? "" : ` → ${to.join(", ")}`}
							</span>
						)}
					</span>
				</span>
			</button>
			<div className={styles.stripDetail} hidden={!open} id={id}>
				{hidden ? (
					<p className={styles.quiet}>{t("hiddenPaths")}</p>
				) : (
					<>
						<Files count={strip.claimCount} paths={strip.claim} title={t("changedFiles")} />
						<Files count={strip.reachCount} paths={strip.reach} title={t("affectedFiles")} />
						<Packages packages={board.packages} strip={strip} />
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

/** Where a session stands with its merge, in words. */
export function useMergeText(): (merge: Merge) => string {
	const { t } = useMessages(messages);
	return (merge) => {
		switch (merge.kind) {
			case "ready":
				return t("mergeReady");
			case "first":
				return t("mergeFirst");
			case "after":
				return t("mergeAfter", merge.letters.join(", "));
			case "together":
				return t("mergeTogether");
		}
	};
}

const nameOf = (file: string): string => file.split("/").at(-1) ?? file;

function DoingLine({ doing }: { readonly doing: Doing }) {
	const { t, locale } = useMessages(messages);
	const mergeText = useMergeText();
	const [text, tone] = ((): readonly [string, ("wait" | "ok")?] => {
		switch (doing.kind) {
			case "works":
				return [t("doingWorks")];
			case "idle":
				return [t("doingIdle", ago(doing.at, locale))];
			case "changed":
				return [t("doingChanged", doing.exports.join(", "))];
			case "changer":
				return [t("doingChanger", doing.letters.join(", "))];
			case "merge":
				return [mergeText(doing.merge), "ok"];
			case "consumer": {
				const { state, files, apart, landed } = doing.crossing;
				switch (state.kind) {
					case "held":
						return [t("doingHeld", nameOf(state.file)), "wait"];
					case "asked":
						return [t("doingAsked", state.person), "wait"];
					case "adopting":
						return [apart && !landed ? t("stateAdoptingApart") : t("doingAdopting")];
					case "proceeded":
						return [t("doingProceeded")];
					default:
						return [files[0] === undefined ? t("doingOpenHidden") : t("doingOpen", nameOf(files[0]))];
				}
			}
		}
	})();
	return (
		<span className={styles.doing} data-tone={tone}>
			{text}
		</span>
	);
}

const UNITS = [
	["day", 86_400_000],
	["hour", 3_600_000],
	["minute", 60_000],
] as const;

/** How long ago `at` was: "2 hours ago". */
function ago(at: number, locale: string | undefined): string {
	const ms = Date.now() - at;
	const [unit, size] = UNITS.find(([, one]) => ms >= one) ?? UNITS[2];
	return new Intl.RelativeTimeFormat(locale).format(-Math.round(ms / size), unit);
}

/** Each package that the session changed, affects or has a crossing in: a cell and its full name. */
function Packages({ strip, packages }: { readonly strip: Strip; readonly packages: readonly string[] }) {
	const { t } = useMessages(messages);
	const names = packageNames(packages);
	const rows = packages.flatMap((path, index) => {
		const cell = strip.cells[index] ?? "none";
		const crossing = strip.crossingCells.includes(index);
		return cell === "none" && !crossing ? [] : [{ path, name: names[index] ?? path, cell, crossing }];
	});
	if (rows.length === 0) return null;
	return (
		<section>
			<Label>{t("packages")}</Label>
			<ul className={styles.cells}>
				{rows.map(({ path, name, cell, crossing }) => {
					const words = [
						...(cell === "none" ? [] : [t(cell === "claim" ? "packageClaim" : "packageReach")]),
						...(crossing ? [t("packageCrossing")] : []),
					];
					return (
						<li key={path} title={path}>
							<i aria-hidden="true" data-cell={cell} data-crossing={crossing ? "" : undefined} />
							<span>{name}</span> <span className={styles.muted}>{words.join(", ")}</span>
						</li>
					);
				})}
			</ul>
		</section>
	);
}

function Files({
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
			<Label>{title}</Label>
			<Paths paths={paths} />
			{count > paths.length ? <p className={styles.quiet}>{t("moreFiles", count - paths.length)}</p> : null}
		</section>
	);
}
