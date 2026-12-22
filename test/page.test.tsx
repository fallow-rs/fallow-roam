// The page, on stand-ins: the strip board in each of its states, the chip, the two cards and the Settings part.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { DESKTOP, ids, PHONE } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	type PageStandInsOptions,
	pageStandIns,
	standIn,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { type RequestFormProps, useThing } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor, within } from "@testing-library/dom";
import type { ComponentProps, ReactNode } from "react";
import { type AskInput, BoardKind, type Choice, type CrossingInput, type Reply } from "../contract.ts";
import { type Board, DEFAULT_SETTINGS, type Settings, type ToolName } from "../model/schemas.ts";
import { CommonsPaneView } from "../web/board.tsx";
import { AskCard, CrossingCard } from "../web/cards.tsx";
import { HeaderChip } from "../web/chip.tsx";
import { CommonsSettings, SETTINGS_READ } from "../web/settings.tsx";
import commonsWeb from "../web.tsx";
import { boardWith, crossing, DIALOG, strip } from "./board-fixtures.ts";

const pi = ids.workspace("pi");
const session = ids.workspace("session-b") as SessionId;
const commons = ids.thing("commons", BoardKind);

let page: PageStandIns | undefined;
afterEach(async () => {
	const open = page;
	page = undefined;
	if (open === undefined) return;
	assert.deepEqual(open.errors, []);
	await open.close(context);
});

type Start = {
	readonly board?: Board;
	readonly settings?: Settings;
	readonly ticks?: readonly string[];
	readonly thing?: boolean;
	readonly options?: PageStandInsOptions;
};

/** A member of the agents: a page that asks for one has a fault. */
const agentsOnly = (): never => {
	throw new Error("a page asked for a member of the agents");
};

/** A page with a Commons that shows `board`; `board.set` changes it as the server would. */
async function start(
	node: ReactNode,
	{ board: first = boardWith(), settings = DEFAULT_SETTINGS, ticks = ["read"], thing = true, options }: Start = {},
) {
	const board = standInValue<Board>(first);
	const kept = standInValue<Settings>(settings);
	const calls: [string, unknown][] = [];
	/** A method that records its call, and changes the settings as the server would. */
	const call =
		<A,>(name: string, change?: (args: A) => Partial<Settings>) =>
		async (args: A) => {
			calls.push([name, args]);
			if (change !== undefined) kept.set({ ...kept.value, ...change(args) });
			return null;
		};
	const opened = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: thing ? [{ thing: commons, kind: BoardKind.name, name: "Commons", ticks }] : [],
				children: [{ workspace: session, kind: ids.kind("pi.things.pi"), name: "Cancel flow on mobile web" }],
			},
			serve: [
				standIn(BoardKind, ({ self }) => ({
					settings: () => kept.watch(self),
					board: () => board.watch(self),
					refresh: call("refresh"),
					setGate: call("setGate", (args: Pick<Settings, "gate">) => args),
					setBase: call("setBase", (args: Pick<Settings, "base">) => args),
					setPrivateSessions: call("setPrivateSessions", ({ on }: { on: boolean }) => ({ privateSessions: on })),
					switchTool: call("switchTool", ({ tool, on }: { tool: ToolName; on: boolean }) => ({
						tools: { ...kept.value.tools, [tool]: on },
					})),
					index: agentsOnly,
					visit: agentsOnly,
					report: agentsOnly,
					cross: agentsOnly,
					rules: agentsOnly,
					brief: agentsOnly,
				})),
			],
			builtIns: ["things", "preferences", "transcript"],
			facets: [{ name: "fallow-roam", facet: commonsWeb }],
			...options,
		},
		context,
	);
	page = opened;
	opened.render(node);
	return { page: opened, board, calls };
}

const pane = <CommonsPaneView conversation={"main" as never} route={undefined as never} session={session} />;

const HELD = { kind: "held" } as const;

const crossed = boardWith({
	strips: [
		strip("A", {
			bay: "crossing",
			claimCount: 1,
			claim: ["packages/payments/src/refund.ts"],
			changed: ["quoteRefund"],
		}),
		strip("B", {
			bay: "crossing",
			claimCount: 1,
			reachCount: 1,
			claim: ["apps/web/src/cancel/summary.tsx"],
			reach: ["apps/web/src/cancel/route.tsx"],
			cells: ["claim", "reach"],
			crossingCells: [0],
		}),
		strip("C"),
	],
	crossings: [crossing("A", "B", HELD)],
});

for (const [size, viewport] of [
	["desktop", DESKTOP],
	["phone", PHONE],
] as const)
	describe(`the board at ${size} size`, () => {
		const options = { viewport };

		it("shows a held crossing between its two strips, with both sides and the state", async () => {
			const { page } = await start(pane, { board: crossed, options });
			const bay = within(await page.screen.findByRole("region", { name: /^Crossing/ }));
			bay.getByText("Refund partial sailings");
			bay.getByText("Cancel flow on mobile web");
			bay.getByText("Edit held: refund-dialog.tsx");
			bay.getByText("function quoteRefund(booking: Booking, legs: LegId[]): Quote");
			bay.getByText("The edit waits for a person in the session.");
			bay.getByText(/and 2 more/);
			bay.getByRole("img", { name: "Claim in apps/web. Reach in packages/payments. Crossing in apps/web" });
			const working = within(page.screen.getByRole("region", { name: /^Working/ }));
			working.getByText("Move fares to date-fns");
		});

		it("moves both sessions to Clear to land, in order, when the crossing is aligned", async () => {
			const { page, board } = await start(pane, { board: crossed, options });
			await page.screen.findByText("Edit held: refund-dialog.tsx");
			board.set(
				boardWith({
					strips: [strip("A", { bay: "clear", order: 1 }), strip("B", { bay: "clear", order: 2 })],
					crossings: [crossing("A", "B", { kind: "aligned" })],
				}),
			);
			await page.screen.findByText("Lands 1st");
			const clear = within(page.screen.getByRole("region", { name: /^Clear to land/ }));
			const text = clear.getByText("Lands 1st").compareDocumentPosition(clear.getByText("Lands 2nd"));
			assert.equal(text, 4, "the first to land stands first");
			clear.getByText(
				"B (Jonas) changed the file after it got the new contract. Fallow does not check the call. Land A (Mira) first, then B (Jonas).",
			);
			page.screen.getByText("No session edits a file in the reach of another change.");
		});
	});

describe("the board", () => {
	it("opens a strip with the keyboard and shows its claim and reach", async () => {
		const { page } = await start(pane, { board: crossed });
		const head = await page.screen.findByRole("button", { name: /Cancel flow on mobile web/ });
		assert.equal(head.getAttribute("aria-expanded"), "false");
		head.focus();
		await page.user.keyboard("{Enter}");
		assert.equal(head.getAttribute("aria-expanded"), "true");
		const detail = page.screen.getByText(
			(_, element) => element?.tagName === "LI" && element.textContent === "apps/web/src/cancel/route.tsx",
		);
		assert.ok(detail.closest("[hidden]") === null, "shown");
	});

	it("closes and opens a crossing", async () => {
		const { page } = await start(pane, { board: crossed });
		const line = await page.screen.findByRole("button", { name: /A changed the contract, B edits a consumer/ });
		assert.equal(line.getAttribute("aria-expanded"), "true");
		await page.user.click(line);
		assert.equal(line.getAttribute("aria-expanded"), "false");
	});

	it("shows a Private session with no name, no path and no contract", async () => {
		const hidden = { session: "session-a", letter: "A", name: null, person: null };
		const { page } = await start(pane, {
			board: boardWith({
				strips: [strip("A", { who: hidden, bay: "crossing", claimCount: 2 }), strip("B", { bay: "crossing" })],
				crossings: [
					crossing("A", "B", HELD, {
						changer: hidden,
						export: "",
						changedFile: null,
						line: null,
						before: null,
						after: null,
						others: [],
					}),
				],
			}),
		});
		await page.screen.findByText("A private session");
		page.screen.getByText("A crossing of A and B");
		page.screen.getByText("This contract is of a Private session.");
		await page.user.click(page.screen.getByRole("button", { name: /A private session/ }));
		page.screen.getByText("The paths of a Private session are not shown.");
	});

	it("shows a crossing with a Private consumer with no export, no path and no package", async () => {
		const hidden = { session: "session-b", letter: "B", name: null, person: null };
		const { page } = await start(pane, {
			board: boardWith({
				strips: [strip("A", { bay: "crossing" }), strip("B", { who: hidden, bay: "crossing", claimCount: 1 })],
				crossings: [
					crossing("A", "B", HELD, {
						consumer: hidden,
						file: null,
						export: "",
						changedFile: null,
						line: null,
						before: null,
						after: null,
						others: [],
						othersCount: 0,
					}),
				],
			}),
		});
		await page.screen.findByText("A crossing of A and B");
		page.screen.getByText("Not shown: the other session is Private.");
		page.screen.getByText("A file of a Private session");
		page.screen.getByRole("img", { name: "The paths of a Private session are not shown." });
	});

	it("says that a removed export is gone", async () => {
		const { page } = await start(pane, {
			board: boardWith({
				strips: [strip("A", { bay: "crossing" }), strip("B", { bay: "crossing" })],
				crossings: [crossing("A", "B", { kind: "open" }, { after: null })],
			}),
		});
		await page.screen.findByText("The export is gone.");
	});

	it("shows what Fallow cannot tell quietly, closed at first", async () => {
		const { page } = await start(pane, {
			board: boardWith({
				strips: [strip("A")],
				unclear: [{ file: DIALOG, export: "RefundDialog", reason: "inferred_return_type" }],
				unclearCount: 3,
			}),
		});
		const head = await page.screen.findByRole("button", { name: /Fallow cannot tell for 3 exports/ });
		assert.equal(head.getAttribute("aria-expanded"), "false");
		await page.user.click(head);
		page.screen.getByText("RefundDialog");
		page.screen.getByText("the return type is inferred");
		page.screen.getByText("and 2 more");
	});
});

describe("the states of the board", () => {
	const strips = [strip("A")];

	it("no Commons at the session", async () => {
		const { page } = await start(pane, { thing: false });
		await page.screen.findByText("No Commons here");
	});

	it("empty: no session changed a file", async () => {
		const { page } = await start(pane);
		await page.screen.findByText("No session has changed a file yet");
	});

	it("loading: a placeholder with a name, and then the board", async () => {
		const { page } = await start(pane, { board: crossed });
		await page.screen.findByRole("status", { name: "Loading the board" });
		await page.screen.findByText("Edit held: refund-dialog.tsx");
	});

	it("fresh, stale and running", async () => {
		const { page, board } = await start(pane, { board: boardWith({ strips }) });
		await page.screen.findByText(/^Read at/);
		board.set(boardWith({ strips, status: { dirtySince: 1 } }));
		await page.screen.findByText(/^Older than the last edit/);
		board.set(boardWith({ strips, status: { running: true } }));
		await page.screen.findByText("Fallow reads the changes");
	});

	it("no Fallow", async () => {
		const { page } = await start(pane, { board: boardWith({ strips, run: { kind: "no-fallow" } }) });
		await page.screen.findByText("Fallow is not installed on the machine");
		page.screen.getByText("Refund partial sailings");
	});

	it("a Fallow that is too old", async () => {
		const { page } = await start(pane, {
			board: boardWith({ strips, run: { kind: "unsupported", version: "3.59.1" } }),
		});
		await page.screen.findByText("Fallow 3.59.1 is too old");
	});

	it("not a git repository", async () => {
		const { page } = await start(pane, { board: boardWith({ strips, run: { kind: "not-repository" } }) });
		await page.screen.findByText("The sessions do not work in a git repository");
	});

	it("a failed run, with its output on request", async () => {
		const { page } = await start(pane, {
			board: boardWith({
				strips,
				run: { kind: "failed", message: "Fallow ended with code 2.", output: "error: bad ref" },
			}),
		});
		await page.screen.findByText("Fallow could not read the changes");
		const show = page.screen.getByRole("button", { name: "Show the output" });
		assert.ok(page.screen.getByText("error: bad ref").hidden);
		await page.user.click(show);
		assert.ok(!page.screen.getByText("error: bad ref").hidden);
	});

	it("the gate is off", async () => {
		const { page } = await start(pane, { board: boardWith({ strips, gate: "off" }) });
		await page.screen.findByText(/^The gate is off/);
	});

	it("only a person who can configure can run Fallow again", async () => {
		const { page, calls } = await start(pane, { board: boardWith({ strips }), ticks: ["read"] });
		await page.screen.findByText("Refund partial sailings");
		assert.ok(page.screen.queryByRole("button", { name: "Run again" }) === null);
		page.behavior.setTicks(commons, ["read", "configure"]);
		await page.user.click(await page.screen.findByRole("button", { name: "Run again" }));
		await waitFor(() => assert.deepEqual(calls, [["refresh", {}]]));
	});
});

describe("the chip", () => {
	const chip = <HeaderChip conversation={"main" as never} session={session} />;

	it("counts the crossings of its session, then says when it lands", async () => {
		const { page, board } = await start(chip, { board: crossed });
		await page.screen.findByText("1 crossing");
		board.set(boardWith({ strips: [strip("B", { bay: "clear", order: 2 })] }));
		await page.screen.findByText("Aligned, lands 2nd");
	});

	it("says that it needs Fallow, and never clear, when Fallow gives no contract changes", async () => {
		const { page } = await start(chip, { board: boardWith({ run: { kind: "no-fallow" } }) });
		await page.screen.findByText("Needs Fallow");
	});
});

/** The props of a request's form, as the request's frame gives them. */
function form<I, A>(input: I, more: Partial<RequestFormProps<I, A>> = {}): RequestFormProps<I, A> {
	return {
		request: "r1" as never,
		workspace: session,
		place: "Harbourline",
		openSheet: () => {},
		input,
		why: "",
		asker: "Pi",
		mine: undefined,
		progress: { answered: 0, declined: 0, of: 1 },
		compact: true,
		status: "open",
		canAnswer: true,
		pending: false,
		failed: false,
		refreshing: false,
		draft: undefined,
		setDraft: () => {},
		answer: async () => {},
		decline: async () => {},
		...more,
	};
}

describe("the crossing card", () => {
	const input: CrossingInput = {
		changer: { letter: "A", name: "Refund partial sailings", person: "Mira" },
		export: "quoteRefund",
		changedFile: "packages/payments/src/refund.ts",
		line: 7,
		before: "function quoteRefund(booking: Booking): Quote",
		after: "function quoteRefund(booking: Booking, legs: LegId[]): Quote",
		others: 3,
		call: { tool: "edit", file: DIALOG, excerpt: "- quoteRefund(booking)\n+ quoteRefund(booking, legs)" },
		askable: true,
	};
	const buttons = (page: PageStandIns) => page.screen.queryAllByRole("button").map((one) => one.textContent);

	it("shows both sides and gives each choice", async () => {
		const answers: Choice[] = [];
		const { page } = await start(
			<CrossingCard {...form(input, { answer: async ({ choice }) => void answers.push(choice) })} />,
		);
		await page.screen.findByText("Their contract");
		page.screen.getByText("quoteRefund(booking, legs)");
		assert.deepEqual(buttons(page), ["Adopt their contract", "Ask Mira", "Proceed on the old contract"]);
		for (const one of page.screen.getAllByRole("button")) fireEvent.click(one);
		assert.deepEqual(answers, ["adopt", "ask", "proceed"]);
	});

	it("offers no question when nobody can answer it", async () => {
		const { page } = await start(<CrossingCard {...form({ ...input, askable: false })} />);
		await page.screen.findByText("Their contract");
		assert.deepEqual(buttons(page), ["Adopt their contract", "Proceed on the old contract"]);
	});

	it("shows a private session with no name, path or code, and the one choice to ask its owner", async () => {
		const answers: Choice[] = [];
		const { page } = await start(
			<CrossingCard
				{...form(
					{
						...input,
						changer: { letter: "A", name: null, person: null },
						export: "",
						changedFile: null,
						line: null,
						before: null,
						after: null,
						others: 0,
						call: { tool: "edit", file: "", excerpt: "" },
						askable: true,
					},
					{ answer: async ({ choice }) => void answers.push(choice) },
				)}
			/>,
		);
		await page.screen.findByText("A private session changed a contract that this edit uses.");
		assert.deepEqual(buttons(page), ["Ask its owner"]);
		assert.equal(document.querySelector("[data-commons-card] code"), null, "no code and no path");
		fireEvent.click(page.screen.getByRole("button", { name: "Ask its owner" }));
		assert.deepEqual(answers, ["ask"]);
	});

	it("shows the answer, and no buttons, after it", async () => {
		const { page } = await start(
			<CrossingCard {...form(input, { canAnswer: false, status: "resolved", mine: { choice: "adopt" } })} />,
		);
		await page.screen.findByText("You chose: adopt their contract.");
		assert.deepEqual(buttons(page), []);
	});

	it("says when an answer did not arrive", async () => {
		const { page } = await start(<CrossingCard {...form(input, { failed: true })} />);
		await page.screen.findByText("The answer did not arrive. Try again.");
	});
});

it("the question card gives the owner two answers", async () => {
	const answers: Reply[] = [];
	const input: AskInput = {
		consumer: { letter: "B", name: "Cancel flow on mobile web", person: "Jonas" },
		file: DIALOG,
		export: "quoteRefund",
		before: "a",
		after: "b",
	};
	const { page } = await start(
		<AskCard {...form(input, { answer: async ({ reply }) => void answers.push(reply) })} />,
	);
	await page.screen.findByText(/^Jonas is about to edit a file that uses your change/);
	for (const one of page.screen.getAllByRole("button")) fireEvent.click(one);
	assert.deepEqual(answers, ["adopt", "proceed"]);
});

/** The Settings part with the Commons held, as the Settings face draws it. */
function SettingsPart({ readOnly = false }: { readonly readOnly?: boolean }) {
	const hold = useThing(BoardKind, pi, commons, SETTINGS_READ);
	if (hold.kind !== "ready") return null;
	const props = { held: hold.held, readOnly, workspace: pi, thing: commons, kept: null };
	return <CommonsSettings {...(props as ComponentProps<typeof CommonsSettings>)} />;
}

describe("the Settings part", () => {
	const ticks = ["read", "configure"];

	it("changes Private sessions, a tool and the base", async () => {
		const { page, calls } = await start(<SettingsPart />, { ticks });
		await page.user.click(await page.screen.findByRole("switch", { name: /Include Private sessions/ }));
		await page.user.click(page.screen.getByRole("switch", { name: /^Brief/ }));
		const base = page.screen.getByRole("textbox", { name: /Compare with/ });
		await page.user.clear(base);
		await page.user.type(base, "develop{Enter}");
		await waitFor(() =>
			assert.deepEqual(calls, [
				["setPrivateSessions", { on: true }],
				["switchTool", { tool: "brief", on: false }],
				["setBase", { base: "develop" }],
			]),
		);
	});

	it("changes the gate", async () => {
		const { page, calls } = await start(<SettingsPart />, { ticks });
		await page.user.click(await page.screen.findByRole("button", { name: /Before an edit that crosses a change/ }));
		await page.user.click(await page.screen.findByRole("menuitemradio", { name: "Ask a person" }));
		await waitFor(() => assert.deepEqual(calls, [["setGate", { gate: "ask" }]]));
	});

	it("changes nothing for a reader", async () => {
		const { page, calls } = await start(<SettingsPart />, { ticks: ["read"] });
		await page.user.click(await page.screen.findByText("Include Private sessions"));
		assert.deepEqual(calls, []);
	});
});
