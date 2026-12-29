// The server of the page tests: a Commons whose board a test sets as a whole. Its settings are the real ones. The rules
// that make a board are tested in `model.test.ts` and in the end-to-end tests.

import { defineFacet, type IdOf, method, obj, str } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { BoardKind } from "../../contract.ts";
import { Board, DEFAULT_SETTINGS, Settings } from "../../model/schemas.ts";
import { commonsPlugin } from "../../plugin.ts";
import { boardWith } from "../board-fixtures.ts";

const SettingsValue = commonsPlugin.thingValue(BoardKind, "settings", {
	version: 1,
	schema: Settings,
	empty: DEFAULT_SETTINGS,
});

const BoardValue = commonsPlugin.thingValue(BoardKind, "stand-in-board", {
	version: 1,
	schema: Board,
	empty: boardWith(),
});

/** Sets what a Commons shows (`board.node.ts`). */
export const StandIn = commonsPlugin.local("stand-in", {
	version: 1,
	params: { thing: str() },
	members: {
		setBoard: method(obj({ board: Board })),
		setSettings: method(obj({ settings: Settings })),
	},
});

/** A member of the agents: a page that asks for one has a fault. */
const agentsOnly = (): never => {
	throw new Error("a page asked for a member of the agents");
};

export default defineFacet((host) => {
	host.serve(StandIn, ({ thing }, own) => {
		const settingsValue = SettingsValue.at(own, thing as IdOf<typeof BoardKind>);
		const boardValue = BoardValue.at(own, thing as IdOf<typeof BoardKind>);
		return {
			setBoard: async ({ board }, ctx) => {
				await boardValue.update(() => board, ctx);
				return null;
			},
			setSettings: async ({ settings }, ctx) => {
				await settingsValue.update(() => settings, ctx);
				return null;
			},
		};
	});
	thingServer(host, BoardKind, {
		values: [SettingsValue, BoardValue],
		implement: ({ thing, self: own }) => {
			const settings = SettingsValue.at(own, thing);
			const board = BoardValue.at(own, thing);
			return {
				settings: () => settings.value,
				board: () => board.value,
				setGate: async ({ gate }, ctx) => {
					await settings.update((current) => ({ ...current, gate }), ctx);
					return null;
				},
				setBase: async ({ base }, ctx) => {
					await settings.update((current) => ({ ...current, base }), ctx);
					return null;
				},
				setPrivateSessions: async ({ on }, ctx) => {
					await settings.update((current) => ({ ...current, privateSessions: on }), ctx);
					return null;
				},
				switchTool: async ({ tool, on }, ctx) => {
					await settings.update((current) => ({ ...current, tools: { ...current.tools, [tool]: on } }), ctx);
					return null;
				},
				refresh: async () => null,
				settle: async () => null,
				index: agentsOnly,
				visit: agentsOnly,
				look: agentsOnly,
				report: agentsOnly,
				cross: agentsOnly,
				rules: agentsOnly,
				brief: agentsOnly,
			};
		},
	});
});
