// The two request cards. The crossing: a person sees both sides and decides what the held edit does. The question: the
// owner of the change says what the other session must do. Both have the same form in the session and in the Inbox.

import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { AskInput, Choice, CrossingInput, Reply } from "../contract.ts";
import { messages } from "../messages.ts";
import { diffLines } from "../model/arrange.ts";
import styles from "./commons.module.css";
import { Code, Contract, Path, Side } from "./parts.tsx";

export function CrossingCard({
	input,
	canAnswer,
	pending,
	failed,
	mine,
	answer,
}: RequestFormProps<CrossingInput, { choice: Choice }>) {
	const { t } = useMessages(messages);
	const { changer, call } = input;
	const hidden = changer.name === null;
	const who = changer.person ?? `${changer.letter}, "${changer.name}"`;
	const place =
		input.changedFile === null ? undefined : `${input.changedFile}${input.line === null ? "" : `:${input.line}`}`;
	const choose = (choice: Choice) => void answer({ choice });
	const chosen = mine?.choice;
	return (
		<div className={styles.card} data-commons-card="crossing">
			<p className={styles.cardLine}>
				{input.export === "" ? null : (
					<>
						<code className={styles.name}>{input.export}</code>:{" "}
					</>
				)}
				{hidden ? t("cardLinePrivate") : t("cardLine", who, input.others)}
			</p>
			{hidden ? (
				<p className={styles.quiet}>{t("hiddenContract")}</p>
			) : (
				<div className={styles.sides}>
					<Side letter={changer.letter} place={place} title={t("theirSide")}>
						<Contract after={input.after} before={input.before} />
					</Side>
					<div className={styles.side}>
						<div className={styles.sideHead}>
							<span className={styles.sideTitle}>{t("yourCall")}</span>
							<span className={styles.muted}>{call.tool}</span>
						</div>
						{call.excerpt === "" ? null : <Code lines={diffLines(call.excerpt, call.tool === "edit")} />}
						<div className={styles.place}>
							<Path path={call.file} />
						</div>
					</div>
				</div>
			)}
			{canAnswer ? (
				<div className={styles.actions}>
					{hidden ? (
						<Button disabled={pending} onClick={() => choose("ask")} type="button">
							{t("askItsOwner")}
						</Button>
					) : (
						<>
							<Button disabled={pending} onClick={() => choose("adopt")} type="button">
								{t("adopt")}
							</Button>
							{input.askable && changer.person !== null ? (
								<Button disabled={pending} hierarchy="secondary" onClick={() => choose("ask")} type="button">
									{t("askOwner", changer.person)}
								</Button>
							) : null}
							<Button disabled={pending} hierarchy="tertiary" onClick={() => choose("proceed")} type="button">
								{t("proceed")}
							</Button>
						</>
					)}
				</div>
			) : chosen === undefined ? null : (
				<p className={styles.quiet}>
					{t(chosen === "adopt" ? "answeredAdopt" : chosen === "ask" ? "answeredAsk" : "answeredProceed")}
				</p>
			)}
			{failed ? <ErrorLine text={t("cardFailed")} /> : null}
		</div>
	);
}

export function AskCard({
	input,
	canAnswer,
	pending,
	failed,
	mine,
	answer,
}: RequestFormProps<AskInput, { reply: Reply }>) {
	const { t } = useMessages(messages);
	const { consumer } = input;
	const who = consumer.person ?? `${consumer.letter}, "${consumer.name}"`;
	const chosen = mine?.reply;
	return (
		<div className={styles.card} data-commons-card="ask">
			<p className={styles.cardLine}>{t("askBody", who)}</p>
			<div className={styles.sides}>
				<div className={styles.side}>
					<div className={styles.sideHead}>
						<span className={styles.sideTitle}>{t("ownContract")}</span>
						<code className={styles.name}>{input.export}</code>
					</div>
					<Contract after={input.after} before={input.before} />
				</div>
				<Side letter={consumer.letter} place={input.file} title={t("theirEdit")} />
			</div>
			{canAnswer ? (
				<div className={styles.actions}>
					<Button disabled={pending} onClick={() => void answer({ reply: "adopt" })} type="button">
						{t("replyAdopt")}
					</Button>
					<Button
						disabled={pending}
						hierarchy="tertiary"
						onClick={() => void answer({ reply: "proceed" })}
						type="button"
					>
						{t("replyProceed")}
					</Button>
				</div>
			) : chosen === undefined ? null : (
				<p className={styles.quiet}>{t(chosen === "adopt" ? "repliedAdopt" : "repliedProceed")}</p>
			)}
			{failed ? <ErrorLine text={t("cardFailed")} /> : null}
		</div>
	);
}
