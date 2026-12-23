// A crossing on the board: one line between the strips of its two sessions, which opens to show the change, the files
// that use it, and what a person can do.

import { Button, ButtonLink } from "@earendil-works/elanor-react";
import type { RequestId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ErrorLine, useAction, useLinkHref, useMessages, useRequest } from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import { messages } from "../messages.ts";
import type { CrossingView, GateMode } from "../model/schemas.ts";
import styles from "./commons.module.css";
import { Label, Name, Path, Paths, Signature, whoOf } from "./parts.tsx";
import type { CommonsHeld } from "./use-commons.ts";

const TAGS = {
	open: "tagOpen",
	held: "tagHeld",
	asked: "tagAsked",
	adopting: "tagAdopting",
	proceeded: "tagProceeded",
	aligned: "tagAligned",
	settled: "tagSettled",
} as const;

/** The label of a crossing. An edit that was sent again as it was is not "Followed". */
const tagOf = (state: CrossingView["state"]) => (state.kind === "aligned" && state.same ? "tagSame" : TAGS[state.kind]);

type CrossingProps = {
	readonly crossing: CrossingView;
	readonly held: CommonsHeld;
};

/** The line of a crossing, and its detail below it. `first`: whether it starts open. */
export function CrossingLine({ crossing, held, first }: CrossingProps & { readonly first: boolean }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(first);
	const id = useId();
	const { changer, consumer, state } = crossing;
	const line = t(crossing.export === "" ? "crossingLinePrivate" : "crossingLine", changer.letter, consumer.letter);
	return (
		<div className={styles.crossing} data-commons-crossing={state.kind}>
			<button
				aria-controls={id}
				aria-expanded={open}
				// The breaks inside the name of the export would cut it into words.
				aria-label={`${crossing.export} ${line}, ${t(tagOf(state))}`.trim()}
				className={styles.crossingLine}
				onClick={() => setOpen(!open)}
				type="button"
			>
				<span aria-hidden="true" className={styles.cross}>
					×
				</span>
				<span className={styles.crossingText}>
					{crossing.export === "" ? null : (
						<>
							<Name>{crossing.export}</Name>{" "}
						</>
					)}
					{line}
				</span>
				<span className={styles.tag} data-kind={state.kind === "aligned" && state.same ? "same" : state.kind}>
					{t(tagOf(state))}
				</span>
			</button>
			<div className={styles.crossingDetail} hidden={!open} id={id}>
				<CrossingDetail crossing={crossing} held={held} />
			</div>
		</div>
	);
}

/** The change, the files that use it, the state of the crossing and its actions. */
function CrossingDetail({ crossing, held }: CrossingProps) {
	const { t } = useMessages(messages);
	const { changer, consumer, files, state, landed, apart, undone } = crossing;
	const { gate } = held.data.board;
	const more = crossing.othersCount - crossing.others.length;
	return (
		<>
			<div className={styles.sides}>
				<section className={styles.side}>
					<Label>{t(undone ? "signatureBack" : "newSignature")}</Label>
					{crossing.export === "" ? (
						<p className={styles.quiet}>{t(changer.name === null ? "hiddenContract" : "hiddenCrossing")}</p>
					) : (
						<Signature after={crossing.after} before={crossing.before} />
					)}
					{crossing.changedFile === null ? null : <Path line={crossing.line} path={crossing.changedFile} />}
					{landed || apart || undone ? (
						<p className={styles.quiet}>{t(undone ? "undone" : landed ? "landed" : "apart")}</p>
					) : null}
				</section>
				<section className={styles.side}>
					<Label>{t(files.length > 1 ? "affectedFilesHere" : "affectedFile")}</Label>
					{files.length === 0 ? <p className={styles.quiet}>{t("hiddenFile")}</p> : <Paths paths={files} />}
					<p className={styles.state}>
						{state.kind === "aligned" ? (
							<>
								{t(state.same ? "stateAlignedSame" : "stateAligned")}{" "}
								{landed || undone
									? null
									: crossing.together
										? t("mergeBoth")
										: t("mergeOrder", whoOf(changer), whoOf(consumer))}
							</>
						) : (
							<StateText crossing={crossing} gate={gate} />
						)}
					</p>
					<Actions crossing={crossing} held={held} />
					{crossing.stale ? <p className={styles.quiet}>{t("stale")}</p> : null}
				</section>
			</div>
			{crossing.others.length === 0 ? null : (
				<section>
					<Label>{t("alsoReaches")}</Label>
					<Paths paths={crossing.others} />
					{more > 0 ? <p className={styles.quiet}>{t("andMore", more)}</p> : null}
				</section>
			)}
		</>
	);
}

const OPEN = { tell: "stateOpenTell", ask: "stateOpenAsk", off: "stateOpenOff" } as const;

function StateText({ crossing, gate }: { readonly crossing: CrossingView; readonly gate: GateMode }) {
	const { t } = useMessages(messages);
	const { state, apart, landed } = crossing;
	switch (state.kind) {
		case "open":
			return t(OPEN[gate]);
		case "held":
			return t("stateHeld");
		case "asked":
			return t("stateAsked", state.person);
		case "adopting":
			return t(apart && !landed ? "stateAdoptingApart" : "stateAdopting");
		case "proceeded":
			return t("stateProceeded");
		case "settled":
			return t("stateSettled");
		case "aligned":
			return null;
	}
}

/** The way to the question that an edit waits for, for a person who may answer it; else a way to end the crossing. */
function Actions({ crossing: { id, state }, held }: CrossingProps) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { decide } = held.can;
	switch (state.kind) {
		case "held":
		case "asked":
			return state.request === "" ? null : <AnswerLink request={state.request as RequestId} />;
		case "open":
		case "adopting":
		case "proceeded":
			return decide === undefined ? null : (
				<div className={styles.actions}>
					<Button
						hierarchy="secondary"
						onClick={() => action.run((ctx) => decide.settle({ id }, ctx))}
						pending={action.pending}
						type="button"
					>
						{t("settle")}
					</Button>
					<ErrorLine text={action.error} />
				</div>
			);
		default:
			return null;
	}
}

/** The Inbox belongs to the coding app. Without the app in the address, Roam opens the home page of the person. */
const inboxAddress = (request: RequestId) => `/-/~inbox/${request}?app=${CodingApp}`;

function AnswerLink({ request }: { readonly request: RequestId }) {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	const { view } = useRequest(request);
	if (view?.canAnswer !== true) return null;
	return (
		<div className={styles.actions}>
			<ButtonLink href={href(inboxAddress(request))}>{t("answer")}</ButtonLink>
		</div>
	);
}
