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
import { AskCard, AskTitle, CrossingCard, CrossingTitle } from "../web/cards.tsx";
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
					settle: call("settle"),
					index: agentsOnly,
					visit: agentsOnly,
					look: agentsOnly,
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

const HELD = { kind: "held", file: DIALOG, request: "r1" } as const;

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
			const bay = within(await page.screen.findByRole("region", { name: /^Crossings/ }));
			bay.getByText("Refund partial sailings");
			bay.getByText("Cancel flow on mobile web");
			bay.getByText("Edit on hold: refund-dialog.tsx");
			bay.getByText(codeIs("function quoteRefund(booking: Booking, legs: LegId[]): Quote"));
			bay.getByText("The edit is on hold until a person answers.");
			bay.getByText("Needs an answer");
			bay.getByText(/and 2 more/);
			bay.getByText("web → payments");
			bay.getAllByText("1 file changed");
			bay.getByText("1 file affected");
			const working = within(page.screen.getByRole("region", { name: /^Working/ }));
			working.getByText("Move fares to date-fns");
		});

		it("moves both sessions to Ready to merge, in order, when the crossing is aligned", async () => {
			const { page, board } = await start(pane, { board: crossed, options });
			await page.screen.findByText("Edit on hold: refund-dialog.tsx");
			board.set(
				boardWith({
					strips: [strip("A", { bay: "clear", order: 1 }), strip("B", { bay: "clear", order: 2, after: ["A"] })],
					crossings: [crossing("A", "B", { kind: "aligned", same: false })],
				}),
			);
			await page.screen.findByText("Merge first");
			const clear = within(page.screen.getByRole("region", { name: /^Ready to merge/ }));
			const order = clear.getByText("Merge first").compareDocumentPosition(clear.getByText("Merge after A"));
			assert.equal(order, 4, "the first to merge stands first");
			const settled = within(page.screen.getByRole("region", { name: /^Settled/ }));
			await page.user.click(settled.getByRole("button", { name: /quoteRefund changed by A, used by B/ }));
			settled.getByText(/Fallow does not check the call\. Merge A \(Mira\) first, then B \(Jonas\)\./);
			page.screen.getByText(/^None\. All crossings are settled/);
		});
	});

/** The line of code `text`, also when a part of it is marked. */
const codeIs = (text: string) => (_: string, element: Element | null) =>
	(element?.tagName === "INS" || element?.tagName === "DEL") && element.textContent === text;

describe("the board", () => {
	it("opens a strip with the keyboard and shows its files and packages", async () => {
		const { page } = await start(pane, { board: crossed });
		const head = await page.screen.findByRole("button", { name: /Cancel flow on mobile web/ });
		assert.equal(head.getAttribute("aria-expanded"), "false");
		head.focus();
		await page.user.keyboard("{Enter}");
		assert.equal(head.getAttribute("aria-expanded"), "true");
		const detail = page.screen.getByText(
			(_, element) => element?.tagName === "LI" && element.textContent === "route.tsx apps/web/src/cancel",
		);
		assert.ok(detail.closest("[hidden]") === null, "shown");
	});

	it("closes and opens a crossing", async () => {
		const { page } = await start(pane, { board: crossed });
		const line = await page.screen.findByRole("button", { name: /quoteRefund changed by A, used by B/ });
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
		await page.screen.findByText("Private session");
		page.screen.getByText("Crossing of A and B");
		page.screen.getByText("The code of a Private session is not shown.");
		await page.user.click(page.screen.getByRole("button", { name: /Private session/ }));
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
						files: [],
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
		await page.screen.findByText("Crossing of A and B");
		page.screen.getByText("The code is not shown, because the other session is Private.");
		page.screen.getByText("A file of a Private session");
		assert.ok(page.screen.queryByText("apps/web") === null);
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
		const head = await page.screen.findByRole("button", { name: /Not sure about 3 exports/ });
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
		await page.screen.findByText("No edits yet");
	});

	it("loading: a placeholder with a name, and then the board", async () => {
		const { page } = await start(pane, { board: crossed });
		await page.screen.findByText("Loading the board");
		await page.screen.findByText("Edit on hold: refund-dialog.tsx");
	});

	it("fresh, stale and running", async () => {
		const { page, board } = await start(pane, { board: boardWith({ strips }) });
		await page.screen.findByText(/^Checked \d\d:\d\d$/);
		board.set(boardWith({ strips, status: { dirtySince: 1 } }));
		await page.screen.findByText(/^Changed since/);
		board.set(boardWith({ strips, status: { running: true } }));
		await page.screen.findByText("Checking…");
	});

	it("no Fallow", async () => {
		const { page } = await start(pane, { board: boardWith({ strips, run: { kind: "no-fallow" } }) });
		await page.screen.findByText("Fallow is not installed on this machine");
		page.screen.getByText("Refund partial sailings");
		page.screen.getByText("npm install --global fallow");
		page.screen.getByText("1 session, crossings not checked");
		page.screen.getByText("Not checked. Fallow must work first.");
		assert.ok(page.screen.queryByText(/open crossings|0 open/) === null, "no claim that nobody checked");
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

	it("a failed run, with the command that shows why", async () => {
		const { page } = await start(pane, {
			board: boardWith({ strips, run: { kind: "failed", message: "Fallow ended with code 2." } }),
		});
		await page.screen.findByText("The last check failed");
		page.screen.getByText("fallow audit --brief");
	});

	it("the gate is off", async () => {
		const { page } = await start(pane, { board: boardWith({ strips, gate: "off" }) });
		await page.screen.findByText(/^The gate is off/);
	});

	it("only a person who can configure can run Fallow again", async () => {
		const { page, calls } = await start(pane, { board: boardWith({ strips }), ticks: ["read"] });
		await page.screen.findByText("Refund partial sailings");
		assert.ok(page.screen.queryByRole("button", { name: "Check again" }) === null);
		page.behavior.setTicks(commons, ["read", "configure"]);
		await page.user.click(await page.screen.findByRole("button", { name: "Check again" }));
		await waitFor(() => assert.deepEqual(calls, [["refresh", {}]]));
	});
});

describe("a crossing's way to its end", () => {
	const board = (state: Parameters<typeof crossing>[2]) =>
		boardWith({
			strips: [strip("A", { bay: "crossing" }), strip("B", { bay: "crossing" })],
			crossings: [crossing("A", "B", state)],
		});

	it("a person of the project marks an open one as settled, a reader can not", async () => {
		const { page, calls } = await start(pane, { board: board({ kind: "proceeded" }), ticks: ["read"] });
		await page.screen.findByText(/Fix the code before you merge both/);
		assert.ok(page.screen.queryByRole("button", { name: "Mark as settled" }) === null);
		page.behavior.setTicks(commons, ["read", "decide"]);
		await page.user.click(await page.screen.findByRole("button", { name: "Mark as settled" }));
		await waitFor(() => assert.deepEqual(calls, [["settle", { id: "A-B" }]]));
	});

	it("one that waits for an answer gives no other way", async () => {
		const { page } = await start(pane, { board: board(HELD), ticks: ["read", "decide"] });
		await page.screen.findByText("The edit is on hold until a person answers.");
		assert.ok(page.screen.queryByRole("button", { name: "Mark as settled" }) === null);
	});

	it("says what the gate does with an open one", async () => {
		const { page, board: shown } = await start(pane, { board: board({ kind: "open" }) });
		await page.screen.findByText("Fallow Commons asks a person before the next edit.");
		shown.set({ ...board({ kind: "open" }), gate: "off" });
		await page.screen.findByText("The gate is off, so nobody is told.");
	});

	it("says that the same edit came again", async () => {
		const { page } = await start(pane, {
			board: boardWith({ strips: [strip("A")], crossings: [crossing("A", "B", { kind: "aligned", same: true })] }),
		});
		await page.user.click(await page.screen.findByRole("button", { name: /changed by A, used by B/ }));
		page.screen.getByText(/sent the same edit again/);
		page.screen.getByText("Edit not changed");
	});
});

describe("the chip", () => {
	const chip = <HeaderChip conversation={"main" as never} session={session} />;

	it("says that an edit needs an answer, counts the crossings, then says when to merge", async () => {
		const { page, board } = await start(chip, { board: crossed });
		await page.screen.findByText("Needs an answer");
		board.set({ ...crossed, crossings: [crossing("A", "B")] });
		await page.screen.findByText("1 crossing");
		board.set(boardWith({ strips: [strip("B", { bay: "clear", order: 2, after: ["A"] })] }));
		await page.screen.findByText("Merge after A");
	});

	it("never says that there are no crossings when Fallow gives no contract changes", async () => {
		const { page } = await start(chip, { board: boardWith({ run: { kind: "no-fallow" } }) });
		await page.screen.findByText("Not checked");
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
		also: [],
		others: 3,
		apart: false,
		landed: false,
		undone: false,
		call: { tool: "edit", file: DIALOG, excerpt: "- quoteRefund(booking)\n+ quoteRefund(booking, legs)" },
		askable: true,
	};
	const buttons = (page: PageStandIns) => page.screen.queryAllByRole("button").map((one) => one.textContent);

	it("shows both sides and gives each choice", async () => {
		const answers: Choice[] = [];
		const { page } = await start(
			<CrossingCard {...form(input, { answer: async ({ choice }) => void answers.push(choice) })} />,
		);
		await page.screen.findByText(codeIs(input.after!));
		assert.deepEqual(buttons(page), ["Use the new signature", "Ask Mira", "Keep the old signature", "Show the edit"]);
		for (const one of page.screen.getAllByRole("button")) fireEvent.click(one);
		await waitFor(() =>
			assert.ok(page.screen.getByText(codeIs("quoteRefund(booking, legs)")).closest("[hidden]") === null),
		);
		assert.deepEqual(answers, ["adopt", "ask", "proceed"]);
	});

	it("offers no question when nobody can answer it", async () => {
		const { page } = await start(<CrossingCard {...form({ ...input, askable: false })} />);
		await page.screen.findByText(codeIs(input.after!));
		assert.deepEqual(buttons(page), ["Use the new signature", "Keep the old signature", "Show the edit"]);
	});

	it("puts the old signature first when the change is in another work tree", async () => {
		const { page } = await start(<CrossingCard {...form({ ...input, apart: true })} />);
		await page.screen.findByText(/^Mira works in another work tree/);
		assert.deepEqual(buttons(page)[0], "Keep the old one for now");
	});

	it("has the sentence of each change as its heading", async () => {
		const { page } = await start(
			<>
				<CrossingTitle input={input} />
				<CrossingTitle input={{ ...input, after: null }} />
				<CrossingTitle input={{ ...input, undone: true }} />
			</>,
		);
		await waitFor(() =>
			assert.match(
				document.body.textContent ?? "",
				/Mira changed quoteRefund\. This edit uses it\..*Mira removed quoteRefund.*Mira took back the change of quoteRefund/,
			),
		);
		assert.ok(page);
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
		await page.screen.findByText("Its code is not shown. Only its owner can say what this edit must do.");
		assert.deepEqual(buttons(page), ["Ask its owner"]);
		assert.equal(document.querySelector("[data-commons-card] code"), null, "no code and no path");
		fireEvent.click(page.screen.getByRole("button", { name: "Ask its owner" }));
		assert.deepEqual(answers, ["ask"]);
	});

	it("shows the answer, and no buttons, after it", async () => {
		const { page } = await start(
			<CrossingCard {...form(input, { canAnswer: false, status: "resolved", mine: { choice: "adopt" } })} />,
		);
		await page.screen.findByText("You: use the new signature");
		assert.deepEqual(buttons(page), ["Show the edit"]);
	});

	it("names the owner who gets the question", async () => {
		const { page } = await start(
			<CrossingCard {...form(input, { canAnswer: false, status: "resolved", mine: { choice: "ask" } })} />,
		);
		await page.screen.findByText("You: ask Mira");
		assert.equal(document.querySelector("[data-commons-reply]"), null, "the board has no question of this card");
	});

	for (const [name, state, reply, text] of [
		["waits for the owner", "asked", null, "Mira did not answer yet."],
		["has the answer of the owner", "adopting", { by: "Mira", says: "adopt" }, "Mira: use the new signature"],
		["got no answer", "open", null, "Mira gave no answer."],
	] as const)
		it(`says that it ${name}`, async () => {
			const asked = { kind: "asked", person: "Mira", file: DIALOG, request: "r2" } as const;
			const { page } = await start(
				<CrossingCard {...form(input, { canAnswer: false, status: "resolved", mine: { choice: "ask" } })} />,
				{
					board: boardWith({
						crossings: [
							crossing("A", "B", state === "asked" ? asked : { kind: state }, {
								question: { card: "r1", person: "Mira", reply },
							}),
						],
					}),
				},
			);
			await page.screen.findByText(text);
		});

	it("says that another person was first, when an answer came too late", async () => {
		const { page } = await start(
			<CrossingCard {...form(input, { failed: true, canAnswer: false, status: "resolved" })} />,
		);
		await page.screen.findByText("Another person answered first.");
	});

	it("says when an answer did not arrive", async () => {
		const { page } = await start(<CrossingCard {...form(input, { failed: true })} />);
		await page.screen.findByText("The answer did not arrive. Try again.");
	});
});

describe("the question card", () => {
	const input: AskInput = {
		consumer: { letter: "B", name: "Cancel flow on mobile web", person: "Jonas" },
		file: DIALOG,
		export: "quoteRefund",
		before: "a",
		after: "b",
		also: [],
		call: { tool: "edit", excerpt: "+ quoteRefund(booking)" },
	};
	const asked = (request: string) =>
		boardWith({ crossings: [crossing("B", "A", { kind: "asked", person: "Mira", file: DIALOG, request })] });

	it("gives the owner two answers, and the edit", async () => {
		const answers: Reply[] = [];
		const { page } = await start(
			<>
				<AskTitle input={input} />
				<AskCard {...form(input, { answer: async ({ reply }) => void answers.push(reply) })} />
			</>,
			{ board: asked("r1") },
		);
		await page.screen.findByText(/^The edit waits 15 minutes/);
		assert.match(document.body.textContent ?? "", /Must Jonas use your new quoteRefund\?/);
		await page.user.click(page.screen.getByRole("button", { name: "Yes, use the new one" }));
		await page.user.click(page.screen.getByRole("button", { name: "No, keep the old one" }));
		assert.deepEqual(answers, ["adopt", "proceed"]);
		await page.user.click(page.screen.getByRole("button", { name: "Show the edit" }));
		page.screen.getByText("quoteRefund(booking)");
	});

	it("says that the edit no longer waits, and can only be dismissed then", async () => {
		let declined = 0;
		const decline = async () => void declined++;
		const { page } = await start(<AskCard {...form(input, { decline })} />, { board: asked("another") });
		await page.screen.findByText("The edit no longer waits for this answer.");
		assert.ok(page.screen.queryByRole("button", { name: /^Yes/ }) === null);
		await page.user.click(page.screen.getByRole("button", { name: "Dismiss" }));
		assert.equal(declined, 1);
	});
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
		const base = page.screen.getByRole("textbox", { name: /Merge into/ });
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

	it("takes an empty base for the default branch", async () => {
		const { page, calls } = await start(<SettingsPart />, {
			ticks,
			settings: { ...DEFAULT_SETTINGS, base: "develop" },
		});
		await page.user.clear(await page.screen.findByRole("textbox", { name: /Merge into/ }));
		await page.user.click(page.screen.getByRole("button", { name: "Save" }));
		await waitFor(() => assert.deepEqual(calls, [["setBase", { base: "" }]]));
	});

	it("changes the gate", async () => {
		const { page, calls } = await start(<SettingsPart />, { ticks });
		await page.user.click(await page.screen.findByRole("button", { name: /When edits cross/ }));
		await page.user.click(await page.screen.findByRole("menuitemradio", { name: "Ask a person" }));
		await waitFor(() => assert.deepEqual(calls, [["setGate", { gate: "ask" }]]));
	});

	it("changes nothing for a reader", async () => {
		const { page, calls } = await start(<SettingsPart />, { ticks: ["read"] });
		await page.user.click(await page.screen.findByText("Include Private sessions"));
		assert.deepEqual(calls, []);
	});
});
