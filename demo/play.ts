// Plays the scene of Fallow Commons with the test model, on a server of its own at 127.0.0.1 with a temporary folder:
// no model provider, no credentials, nothing kept after it ends.
//
//   npm run demo                 waits for you: open the link, answer the crossing in the browser, Ctrl-C ends it
//   npm run demo -- --play       answers the crossing by itself and ends
//   npm run demo -- --shots      the same, and writes docs/screenshots (needs CHROMIUM_BIN)
//
// FALLOW_BIN=<path> uses a real Fallow with contract deltas in place of the stand-in.

import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { MySignIns } from "@earendil-works/pi-roam/v1/sign-in";
import { type Browser, callAnswer, DESKTOP, type PagePerson, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { CHANGE_CONTRACT, EDIT_DIALOG_NEW, EDIT_DIALOG_OLD, Scene } from "../test/scene.ts";
import { addressOf, BOARD, openBrowser, originOf } from "./browser.ts";

const shots = process.argv.includes("--shots");
const play = shots || process.argv.includes("--play");
const SHOTS = fileURLToPath(new URL("../docs/screenshots/", import.meta.url));
const DIALOG_LAYOUT = callAnswer("write", {
	path: "apps/web/src/cancel/summary.tsx",
	content:
		'/** The summary of the cancel flow, in one column on a phone. */\nexport function CancelSummary() {\n\treturn <section className="stack" />;\n}\n',
});
const MOVE_SEASON = callAnswer("write", {
	path: "packages/fares/src/season.ts",
	content: "export function isPeak(date: Date): boolean {\n\treturn [5, 6, 7].includes(date.getUTCMonth());\n}\n",
});

const ASK_A = "A refund must work for a part of the sailings.";
const ASK_B = "On a phone, the cancel flow must show the refund.";

const started = performance.now();
const say = (text: string) =>
	console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(6)} s  ${text}`);

const scene = await Scene.start({ gate: "ask" });
const browsers = new Set<Browser>();
let ended = false;
const end = async () => {
	if (ended) return;
	ended = true;
	for (const browser of browsers) await browser.close().catch(() => {});
	await scene.close();
};
process.once("SIGINT", () => void end().then(() => process.exit(0)));

/** Waits until the board shows a run that is newer than the last edit. */
const fresh = () =>
	scene.boardWhen(
		(now) => !now.status.running && now.status.dirtySince === null && now.strips.length === 3,
		"a fresh board",
	);

/** A screenshot of `session` as `who` sees it: at a desktop and a phone, light and dark. */
async function shoot(
	name: string,
	who: PagePerson,
	session: SessionId,
	piece: string,
	ready: string,
	says: string,
): Promise<void> {
	mkdirSync(SHOTS, { recursive: true });
	const address = await addressOf(scene, session, piece);
	const looks = [
		["desktop", { ...DESKTOP, width: 1440 }],
		["phone", PHONE],
	] as const;
	await Promise.all(
		looks.flatMap(([size, viewport]) =>
			(["light", "dark"] as const).map(async (scheme) => {
				const browser = await openBrowser(scene, who, viewport, scheme);
				browsers.add(browser);
				await browser.open(address);
				await browser.wait(`document.querySelector(${JSON.stringify(ready)}) !== null`);
				// The chat beside the board, once it is there: a phone shows one view at a time.
				if (size === "desktop") await browser.wait(`document.body.innerText.includes(${JSON.stringify(says)})`);
				await browser.settled(ready);
				await browser.screenshot(`${SHOTS}${name}-${size}-${scheme}.png`);
				if (browser.errors.length > 0) throw new Error(`the page: ${browser.errors.join("\n")}`);
				await browser.close();
				browsers.delete(browser);
			}),
		),
	);
	say(`screenshots: ${name}`);
}

try {
	const mira = await scene.person("Mira");
	const jonas = await scene.person("Jonas");
	say("Harbourline has a Commons. The gate asks a person.");
	const a = await scene.session("Refund partial sailings", [CHANGE_CONTRACT, "`quoteRefund` now takes the legs."], {
		by: mira,
	});
	const c = await scene.session("Move fares to date-fns", [MOVE_SEASON, "The season check is shorter."], {
		by: jonas,
	});
	const b = await scene.session(
		"Cancel flow on mobile web",
		[DIALOG_LAYOUT, EDIT_DIALOG_OLD, EDIT_DIALOG_NEW, "The dialog passes the legs of the booking."],
		{ by: jonas },
	);
	if (!play) {
		const { url } = await scene.as(async (ctx) =>
			(await ctx.get(MySignIns, {})).linkDevice({ origin: originOf(scene) }, ctx),
		);
		console.log(`\n  Sign in (one time, 10 minutes): ${url}`);
		console.log(`  Then open the session:          ${await addressOf(scene, b, BOARD)}\n`);
	}
	await scene.send(a, ASK_A, mira);
	await scene.boardWhen((now) => now.strips.some((strip) => strip.changed.length > 0), "the change on the board");
	say("Session A changes the contract of quoteRefund. The board shows its reach.");
	await scene.send(b, ASK_B, jonas);
	const card = await scene.request("crossing", jonas);
	await scene.boardWhen((now) => now.crossings.some((row) => row.state.kind === "held"), "the held edit");
	const held = performance.now();
	await scene.send(c, "Use fewer lines in the season check.", jonas);
	await scene.said(c, "The season check is shorter.");
	say("Session B is about to edit the refund dialog. The gate holds the edit and shows both sides.");
	if (shots) {
		await fresh();
		await shoot("board-crossing", jonas, b, BOARD, "[data-commons-crossing]", ASK_B);
		await shoot("card-crossing", jonas, b, "", '[data-commons-card="crossing"]', ASK_B);
	}
	if (play) await scene.answer(card.request, { choice: "adopt" }, jonas);
	else console.log("\n  Answer the card in the browser.\n");
	const board = await scene.boardWhen(
		(now) => now.crossings.some((row) => row.state.kind === "aligned" || row.state.kind === "proceeded"),
		"the answer",
	);
	if (board.crossings.some((row) => row.state.kind === "aligned")) {
		const lands = board.strips.filter((strip) => strip.bay === "clear").sort((x, y) => x.order! - y.order!);
		say(`The agent wrote the call again. Aligned. Landing order: ${lands.map((one) => one.who.letter).join(", ")}.`);
	} else say("The edit went on with the old contract. The crossing stays on the board.");
	if (play && !shots) say(`From the held edit to aligned: ${((performance.now() - held) / 1000).toFixed(1)} s.`);
	if (shots) {
		await scene.said(b, "The dialog passes the legs of the booking.");
		await fresh();
		await shoot("board-aligned", mira, a, BOARD, '[data-commons-crossing="aligned"]', ASK_A);
	}
	if (!play) {
		console.log("\n  Ctrl-C ends the demo.\n");
		await new Promise(() => {});
	}
} finally {
	await end();
}
