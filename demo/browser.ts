// A real Chromium on a scene's page, signed in as a person: for the browser tests and the demo's screenshots.

import { type SessionId, SIGN_IN_STORAGE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Browser, type PagePerson, type Viewport } from "@earendil-works/pi-roam/v1/testing";
import type { Scene } from "../test/scene.ts";

export async function openBrowser(
	scene: Scene,
	who: PagePerson,
	viewport: Viewport,
	scheme: "light" | "dark" = "light",
): Promise<Browser> {
	const issued = await scene.asServer(async (ctx) =>
		(await ctx.get(SignIns, {})).issue(
			{ person: who.person, name: who.name, provider: "test", subject: who.person, label: "demo", kind: "browser" },
			ctx,
		),
	);
	const browser = await Browser.start();
	await browser.size(viewport);
	await browser.colorScheme(scheme);
	await browser.open(`${originOf(scene)}/_pi-roam/signed-in`);
	await browser.evaluate(`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(issued.token)})`);
	return browser;
}

export function originOf(scene: Scene): string {
	return `http://127.0.0.1:${scene.t.port}`;
}

/** The address of `session` in the coding app; `piece`: what its side area shows. */
export async function addressOf(scene: Scene, session: SessionId, piece = ""): Promise<string> {
	const root = await scene.asServer(async (ctx) => (await (await ctx.get(Things, {})).pi({}, ctx)) as WorkspaceId);
	return `${originOf(scene)}/w/${root}/${scene.home}/${session}${piece}?app=pi.coding.app`;
}

/** The piece of the address that shows the board beside the chat. */
export const BOARD = "/-/~side/fallow.commons.pane";
