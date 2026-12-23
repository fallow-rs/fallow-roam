// The chip of a session: how the session stands in the Commons. A press opens the board beside the chat. An app that
// draws a session's header shows it there. The coding app draws none, so there the chip is below the composer.

import { Chip } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useDrawingApp } from "@earendil-works/pi-roam/v1/web/kit";
import {
	type ComposerButtonProps,
	type SessionPartProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { CommonsPane } from "../contract.web.ts";
import { messages } from "../messages.ts";
import { chipOf } from "../model/arrange.ts";
import { useMergeText } from "./strip.tsx";
import { useCommons } from "./use-commons.ts";

export function HeaderChip({ session }: SessionPartProps) {
	return <CommonsChip session={session} />;
}

export function ComposerChip({ where }: ComposerButtonProps) {
	const app = useDrawingApp();
	if (where.session === undefined || app !== CodingApp) return null;
	return <CommonsChip session={where.session} />;
}

function CommonsChip({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const commons = useCommons(session);
	const mergeText = useMergeText();
	// No Commons here, or not known yet: the header has nothing to say.
	if (commons.kind !== "ready") return null;
	const state = chipOf(commons.held.data.board, session);
	const text = ((): string => {
		switch (state.kind) {
			case "clear":
				return t("chipClear");
			case "answer":
				return t("chipAnswer");
			case "waits":
				return t("chipWaits", state.person);
			case "crossing":
				return t("chipCrossing", state.count);
			case "merge":
				return mergeText(state.merge);
			case "problem":
				return t("chipProblem");
		}
	})();
	return (
		<Chip.Root
			aria-label={t("chipLabel", text)}
			data-commons-chip={state.kind}
			render={side === undefined ? undefined : <button onClick={() => side.open(CommonsPane)} type="button" />}
			semantic={state.kind === "answer" ? "warning" : state.kind === "merge" ? "positive" : "neutral"}
			variant="soft"
		>
			<Chip.Label>{t("boardTitle")}</Chip.Label>
			<Chip.Separator />
			<Chip.Label>{text}</Chip.Label>
		</Chip.Root>
	);
}
