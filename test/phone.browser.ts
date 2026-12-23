// The plugin in a real Chromium at the width of a phone: each button of a card is at least 44 px high (docs/design.md),
// and the board leads to the question. The page tests have no layout and no router, so they cannot see this. Needs
// CHROMIUM_BIN: `npm run test:browser`.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { type Browser, type PagePerson, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { addressOf, BOARD, openBrowser } from "../demo/browser.ts";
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
async function heights(who: PagePerson, session: SessionId, card: string, piece = ""): Promise<Record<string, number>> {
	const browser = await openBrowser(scene!, who, { ...PHONE, width: 390 });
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

it("the buttons of both cards are at least 44 px high, and the board opens the question", async () => {
	const { a, mira } = await changeContract(scene!);
	const b = await scene!.session("Refund dialog copy", [EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "Done."]);
	await scene!.send(b);
	const card = await scene!.request("crossing");
	assertTouch(await heights(scene!.owner, b, "crossing"), [
		/^Use the new signature$/,
		/^Ask /,
		/^Keep the old signature$/,
		/^Show the edit$/,
	]);
	await scene!.answer(card.request, { choice: "ask" });
	const { request } = await scene!.request("ask", mira);
	assertTouch(await heights(mira, a, "ask", `/-/~inbox/${request}`), [
		/^Yes, use the new one$/,
		/^No, keep the old one$/,
		/^Show the edit$/,
	]);
	// The board of the owner leads to the same question.
	const browser = await openBrowser(scene!, mira, { ...PHONE, width: 390 });
	browsers.push(browser);
	const link = '[data-commons-crossing="asked"] a';
	await browser.open(await addressOf(scene!, a, BOARD));
	await browser.wait(`document.querySelector(${JSON.stringify(link)}) !== null`);
	await browser.settled(link);
	await browser.evaluate(`document.querySelector(${JSON.stringify(link)}).click()`);
	await browser.wait(`document.querySelector('[data-commons-card="ask"] button') !== null`);
});
