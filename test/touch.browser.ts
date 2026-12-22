// The cards in a real Chromium at the width of a phone: each button is at least 44 px high (docs/design.md). jsdom has
// no layout, so the page tests can not see this. Needs CHROMIUM_BIN: `npm run test:browser`.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { type Browser, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { addressOf, openBrowser } from "../demo/browser.ts";
import { changeContract, EDIT_DIALOG_NEW, EDIT_DIALOG_OLD, Scene } from "./scene.ts";

const TOUCH_MIN = 44;

let scene: Scene | undefined;
const browsers: Browser[] = [];

before(async () => {
	scene = await Scene.start({ gate: "ask" });
});

after(async () => {
	for (const browser of browsers) await browser.close();
	await scene?.close();
});

/** The height of each button of the card `card` on a phone, at `piece` of `session`'s address. */
async function heights(session: SessionId, card: string, piece = ""): Promise<Record<string, number>> {
	const browser = await openBrowser(scene!, scene!.owner, { ...PHONE, width: 390 });
	browsers.push(browser);
	const buttons = `[data-commons-card="${card}"] button`;
	await browser.open(await addressOf(scene!, session, piece));
	await browser.wait(`document.querySelector(${JSON.stringify(buttons)}) !== null`);
	await browser.settled(`[data-commons-card="${card}"]`);
	return (await browser.evaluate(
		`Object.fromEntries([...document.querySelectorAll(${JSON.stringify(buttons)})]
			.map((one) => [one.textContent.trim(), one.getBoundingClientRect().height]))`,
	)) as Record<string, number>;
}

function assertTouch(found: Record<string, number>, names: readonly RegExp[]): void {
	assert.equal(Object.keys(found).length, names.length, JSON.stringify(found));
	for (const name of names)
		assert.ok(
			Object.keys(found).some((one) => name.test(one)),
			`${name}`,
		);
	for (const [name, height] of Object.entries(found)) assert.ok(height >= TOUCH_MIN, `${name}: ${height} px`);
}

it("the buttons of both cards are at least 44 px high at 390 px", async () => {
	const { a } = await changeContract(scene!);
	const b = await scene!.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."]);
	await scene!.send(b);
	const card = await scene!.request("crossing");
	assertTouch(await heights(b, "crossing"), [/^Adopt their/, /^Ask /, /^Proceed on/]);
	await scene!.answer(card.request, { choice: "ask" });
	const { request } = await scene!.request("ask");
	assertTouch(await heights(a, "ask", `/-/~inbox/${request}`), [/^They adopt/, /^They go on/]);
});
