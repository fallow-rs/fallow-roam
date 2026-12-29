// What a page test changes on its server, in the process of the test.

import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { caseServer } from "@earendil-works/pi-roam/v1/testing";
import type { Board, Settings } from "../../model/schemas.ts";
import { StandIn } from "./server.ts";

export async function setBoard(thing: string, board: Board): Promise<void> {
	await (await caseServer().host.get(StandIn, { thing }, context)).setBoard({ board }, context);
}

export async function setSettings(thing: string, settings: Settings): Promise<void> {
	await (await caseServer().host.get(StandIn, { thing }, context)).setSettings({ settings }, context);
}
