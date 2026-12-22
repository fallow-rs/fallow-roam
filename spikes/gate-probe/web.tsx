// The spike's page: the request's form, so its card shows under the parked call and in the Inbox.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { requestForm, TerminalIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { HoldRequest, ProbeKind } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, ProbeKind, { title: messages.message("title"), icon: TerminalIcon, views: [], configuration: true });
	requestForm(self, HoldRequest);
});
