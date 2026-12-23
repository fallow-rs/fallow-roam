// The page: the Commons' Settings, its two request cards, the side pane with the strip board, and the chip.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CallSplitIcon, requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { composerPart, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { AskRequest, BoardKind, CrossingRequest } from "./contract.ts";
import { CommonsPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { commonsPlugin } from "./plugin.ts";
import { CommonsPaneView } from "./web/board.tsx";
import { AskCard, AskTitle, CrossingCard, CrossingTitle } from "./web/cards.tsx";
import { ComposerChip, HeaderChip } from "./web/chip.tsx";
import { CommonsSettings, SETTINGS_READ } from "./web/settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, BoardKind, {
		title: messages.message("kindTitle"),
		icon: CallSplitIcon,
		views: [],
		configuration: true,
		settings: { component: CommonsSettings, read: SETTINGS_READ },
		hiddenLine: messages.message("hiddenLine"),
	});
	requestForm(self, CrossingRequest, CrossingCard, {
		title: messages.message("crossingTitle"),
		icon: CallSplitIcon,
		description: CrossingTitle,
	});
	requestForm(self, AskRequest, AskCard, {
		title: messages.message("askTitle"),
		icon: CallSplitIcon,
		description: AskTitle,
	});
	self.contribute(SessionParts, [
		{ slot: "header", part: commonsPlugin.id("chip"), component: HeaderChip },
		sidePart({
			token: CommonsPane,
			title: messages.message("boardTitle"),
			icon: CallSplitIcon,
			component: CommonsPaneView,
		}),
	]);
	composerPart(self, { slot: "below", part: commonsPlugin.id("composer-chip"), component: ComposerChip });
	self.contribute(Translations, messages.translations);
});
