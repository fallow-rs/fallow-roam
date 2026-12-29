// The two request cards. The crossing: a person decides what the held edit does. The question: the owner of the change
// says what the other session must do. Both have the same form in the session and in the Inbox. The card's heading has
// the sentence, so the body starts with the signature, and the choices are right below it.

import { Button } from "@earendil-works/elanor-react";
import type { RequestId, SessionId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type RequestFormProps, useMessages, useRequest } from "@earendil-works/pi-roam/v1/web";
import type { AlsoChanged, AskInput, Choice, CrossingInput, Reply } from "../contract.ts";
import { messages } from "../messages.ts";
import { diffLines } from "../model/arrange.ts";
import styles from "./commons.module.css";
import { Code, Label, Name, Path, Reveal, Signature } from "./parts.tsx";
import { useCommons } from "./use-commons.ts";

type Who = { readonly letter: string; readonly name: string | null; readonly person: string | null };

/** A session as a sentence names it: its person, else its letter. `SessionLine` then has its name. */
function useNamed(): (who: Who) => string {
	const { t } = useMessages(messages);
	return ({ letter, name, person }) => person ?? (name === null ? t("aPrivateSession") : t("sessionLetter", letter));
}

/** The name of a session that the heading names by its letter: Roam makes it from the first message, so it can be long. */
function SessionLine({ of: { letter, name, person } }: { readonly of: Who }) {
	const { t } = useMessages(messages);
	return name === null || person !== null ? null : <p className={styles.quiet}>{t("sessionNamed", letter, name)}</p>;
}

/** The heading of the crossing card: who did what, in one sentence. */
export function CrossingTitle({ input }: { readonly input: CrossingInput }) {
	const { t } = useMessages(messages);
	const named = useNamed();
	if (input.changer.name === null) return t("cardPrivate");
	const who = named(input.changer);
	return (
		<>
			{t(input.undone ? "cardUndone" : input.after === null ? "cardRemoved" : "cardChanged", who)}{" "}
			<Name inTitle>{input.export}</Name>
			{t("cardUses", input.also.length)}
		</>
	);
}

export function CrossingCard({
	request,
	workspace,
	input,
	status,
	canAnswer,
	pending,
	failed,
	mine,
	answer,
}: RequestFormProps<CrossingInput, { choice: Choice }>) {
	const { t } = useMessages(messages);
	const named = useNamed();
	const { changer, call } = input;
	const hidden = changer.name === null;
	// The change is not in this work tree: to keep the old signature is the choice that works now.
	const away = input.apart && !input.landed;
	const choose = (choice: Choice) => void answer({ choice });
	const button = (choice: Choice, text: string, hierarchy: "primary" | "secondary" | "tertiary") => (
		<Button disabled={pending} hierarchy={hierarchy} key={choice} onClick={() => choose(choice)} type="button">
			{text}
		</Button>
	);
	const askOwner =
		input.askable && changer.person !== null ? [button("ask", t("askOwner", changer.person), "secondary")] : [];
	return (
		<div className={styles.card} data-commons-card="crossing">
			{hidden ? (
				<p className={styles.quiet}>{t("cardPrivateLine")}</p>
			) : (
				<section className={styles.side}>
					<SessionLine of={changer} />
					<Signature after={input.after} before={input.before} />
					{input.changedFile === null ? null : <Path line={input.line} path={input.changedFile} />}
					<Also changes={input.also} />
					{away ? <p className={styles.quiet}>{t("cardApart", named(changer))}</p> : null}
				</section>
			)}
			{canAnswer ? (
				<div className={styles.actions}>
					{hidden
						? button("ask", t("askItsOwner"), "primary")
						: away
							? [
									button("proceed", t("proceedNow"), "primary"),
									...askOwner,
									button("adopt", t("adopt"), "tertiary"),
								]
							: [
									button("adopt", t("adopt"), "primary"),
									...askOwner,
									button("proceed", t("proceed"), "tertiary"),
								]}
				</div>
			) : null}
			<Outcome
				failed={failed}
				owner={changer.person ?? ""}
				mine={choiceOf(mine)}
				read={choiceOf}
				request={request}
				status={status}
			/>
			{status === "open" ? null : <OwnerReply card={request} session={workspace as SessionId} />}
			{hidden ? null : (
				<Reveal hide={t("hideEdit")} show={t("showEdit")}>
					<Edit excerpt={call.excerpt} file={call.file} tool={call.tool} />
					{input.others === 0 ? null : <p className={styles.quiet}>{t("filesUseIt", input.others)}</p>}
				</Reveal>
			)}
		</div>
	);
}

/** What became of the question that this card sent to the owner of the change. */
function OwnerReply({ card, session }: { readonly card: RequestId; readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const commons = useCommons(session);
	if (commons.kind !== "ready") return null;
	const crossing = commons.held.data.board.crossings.find(({ question }) => question?.card === card);
	if (crossing?.question == null) return null;
	const { person, reply } = crossing.question;
	const named = (name: string) => name || t("theOwner");
	return (
		<p className={styles.state} data-commons-reply="">
			{reply !== null
				? t("chose", named(reply.by), t(CHOICES[reply.says]))
				: t(crossing.state.kind === "asked" ? "ownerWaits" : "ownerSilent", named(person))}
		</p>
	);
}

/** The heading of the question: what the owner must decide. */
export function AskTitle({ input }: { readonly input: AskInput }) {
	const { t } = useMessages(messages);
	const named = useNamed();
	return (
		<>
			{t(input.after === null ? "askRemoved" : "askQuestion", named(input.consumer))}{" "}
			<Name inTitle>{input.export}</Name>
			{t("askMore", input.also.length)}
		</>
	);
}

export function AskCard({
	request,
	workspace,
	input,
	status,
	canAnswer,
	pending,
	failed,
	mine,
	answer,
	decline,
}: RequestFormProps<AskInput, { reply: Reply }>) {
	const { t } = useMessages(messages);
	const over = useOver(request, workspace as SessionId) && status === "open";
	return (
		<div className={styles.card} data-commons-card="ask">
			<section className={styles.side}>
				<SessionLine of={input.consumer} />
				<Signature after={input.after} before={input.before} />
				<Also changes={input.also} />
			</section>
			{over ? <p className={styles.state}>{t("askOver")}</p> : null}
			{canAnswer ? (
				<div className={styles.actions}>
					{over ? (
						<Button disabled={pending} hierarchy="secondary" onClick={() => void decline()} type="button">
							{t("dismiss")}
						</Button>
					) : (
						<>
							<Button disabled={pending} onClick={() => void answer({ reply: "adopt" })} type="button">
								{t("replyAdopt")}
							</Button>
							<Button
								disabled={pending}
								hierarchy="secondary"
								onClick={() => void answer({ reply: "proceed" })}
								type="button"
							>
								{t("replyProceed")}
							</Button>
						</>
					)}
				</div>
			) : null}
			{canAnswer && !over ? <p className={styles.quiet}>{t("askWait")}</p> : null}
			<Outcome failed={failed} mine={replyOf(mine)} read={replyOf} request={request} status={status} />
			{input.file === "" ? (
				<p className={styles.quiet}>{t("askEditsPrivate")}</p>
			) : input.call.excerpt === "" ? (
				<p className={styles.quiet}>
					{t("askEdits")} <Path path={input.file} />
				</p>
			) : (
				<Reveal hide={t("hideEdit")} show={t("showEdit")}>
					<Edit excerpt={input.call.excerpt} file={input.file} tool={input.call.tool} />
				</Reveal>
			)}
		</div>
	);
}

/** Whether the edit that asked no longer waits: the board of the session has no crossing with this question. */
function useOver(request: RequestId, session: SessionId): boolean {
	const commons = useCommons(session);
	if (commons.kind !== "ready") return false;
	return !commons.held.data.board.crossings.some(
		({ state }) => state.kind === "asked" && (state.request === request || state.request === ""),
	);
}

/** The other changes that the decision counts for. */
function Also({ changes }: { readonly changes: readonly AlsoChanged[] }) {
	const { t } = useMessages(messages);
	if (changes.length === 0) return null;
	return (
		<Reveal hide={t("cardAlsoHide")} show={t("cardAlso", changes.length)}>
			{changes.map((one) => (
				<section className={styles.side} key={one.export}>
					<Label>
						<Name>{one.export}</Name>
					</Label>
					<Signature after={one.after} before={one.before} />
				</section>
			))}
		</Reveal>
	);
}

/** The held call: its file and what it writes. */
function Edit({ file, tool, excerpt }: { readonly file: string; readonly tool: string; readonly excerpt: string }) {
	const { t } = useMessages(messages);
	return (
		<section className={styles.side}>
			<Label>{t("editOf", file.split("/").at(-1) ?? file)}</Label>
			{excerpt === "" ? null : <Code lines={diffLines(excerpt, tool === "edit")} />}
			<Path path={file} />
		</section>
	);
}

const CHOICES = { adopt: "choiceAdopt", proceed: "choiceProceed" } as const;
type Chosen = keyof typeof CHOICES | "ask";

const isChosen = (value: unknown): value is Chosen =>
	value === "ask" || (typeof value === "string" && value in CHOICES);
const field = (name: string) => (answer: unknown) => {
	const value = (answer as Record<string, unknown> | null | undefined)?.[name];
	return isChosen(value) ? value : undefined;
};
const choiceOf = field("choice");
const replyOf = field("reply");

/** Who decided what, for every reader of the card. When another person was first, an answer that failed says so. */
function Outcome({
	request,
	status,
	failed,
	mine,
	owner = "",
	read,
}: {
	readonly request: RequestId;
	readonly status: string;
	readonly failed: boolean;
	readonly mine: Chosen | undefined;
	/** Who made the change, when the reader may know it. */
	readonly owner?: string;
	readonly read: (answer: unknown) => Chosen | undefined;
}) {
	const { t } = useMessages(messages);
	const { view } = useRequest(request);
	const settled = status !== "open";
	const answers = settled ? (view?.answers ?? []) : [];
	const line = (who: string, choice: Chosen | undefined) =>
		choice === undefined ? null : (
			<p className={styles.state} data-commons-outcome="" key={who}>
				{t("chose", who, choice === "ask" ? t("choiceAsk", owner) : t(CHOICES[choice]))}
			</p>
		);
	return (
		<>
			{failed ? (
				settled ? (
					<p className={styles.quiet}>{t("cardLate")}</p>
				) : (
					<ErrorLine text={t("cardFailed")} />
				)
			) : null}
			{mine === undefined ? answers.map((one) => line(one.name ?? "?", read(one.answer))) : line(t("you"), mine)}
		</>
	);
}
