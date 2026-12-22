// The page: the Commons' face, its request cards, the side pane and the header chip.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { requestForm, TerminalIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { AskRequest, BoardKind, CrossingRequest } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, BoardKind, {
		title: messages.message("kindTitle"),
		icon: TerminalIcon,
		views: [],
		configuration: true,
	});
	requestForm(self, CrossingRequest);
	requestForm(self, AskRequest);
});
