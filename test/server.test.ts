// The Commons on the server: who gets what, and what each setting does. No Fallow runs here: the end-to-end tests
// have a machine.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type PiRoamPrincipal,
	type PluginFacet,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { type KindServer, kindServer, type PagePerson, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { AskRequest, BoardKind, CrossingRequest } from "../contract.ts";
import { DEFAULT_SETTINGS } from "../model/schemas.ts";
import { commonsPlugin } from "../plugin.ts";
import commonsServer, { settingsFrom } from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** No machine is here: each reach finds none. */
const noMachines: PluginFacet<PiRoamPrincipal> = {
	name: "test.no-machines",
	facet: defineFacet((host) => {
		host.serve(MachineConnections, {
			compose: () => ({ reach: async () => undefined, status: () => "ready" as const }),
		});
	}),
};

let k: KindServer<typeof BoardKind>;
let ann: PagePerson;
beforeEach(async () => {
	k = await kindServer({ name: commonsPlugin.name, root: ROOT, server: commonsServer }, BoardKind, context, [
		noMachines,
	]);
	ann = await k.person("Ann");
});
afterEach(() => k.close());

const AGENTS_ONLY = ["index", "visit", "report", "cross", "rules", "brief"];
const CONFIGURE = ["setGate", "setBase", "setPrivateSessions", "switchTool", "refresh"];

describe("who gets what", () => {
	it("lets a Viewer see the board, and nothing else", async () => {
		const commons = await k.thingIn(k.pi);
		await k.role(k.pi, commons, { kind: "person", person: ann.person }, "viewer");
		const given = await k.granted(ann, k.pi, commons);
		assert.ok(given.includes("board"));
		for (const member of [...AGENTS_ONLY, ...CONFIGURE]) assert.ok(!given.includes(member), `${member} is not given`);
	});

	it("lets an Editor configure, and gives no person the agents' members", async () => {
		const commons = await k.thingIn(k.pi);
		const given = await k.granted(ann, k.pi, commons);
		for (const member of CONFIGURE) assert.ok(given.includes(member), `${member} is given`);
		// The index holds paths and contracts for the gate: a person reads the board, which hides Private sessions.
		for (const member of AGENTS_ONLY) assert.ok(!given.includes(member), `${member} is not given`);
	});
});

describe("the settings", () => {
	it("starts with the defaults, and with the input of its make", async () => {
		const plain = await k.thingIn(k.pi);
		await k.holding(ann, k.pi, plain, async (ref, ctx) => {
			await until(ref.settings!, (now) => now.gate === "tell", within("the defaults", ctx));
			assert.deepEqual(ref.settings!.value, DEFAULT_SETTINGS);
		});
	});

	it("is made by an Editor with a gate and a base", async () => {
		const commons = await k.host.root(
			async (ctx) => {
				const pi = await ctx.get(Workspace, { workspace: k.pi });
				await until(pi.state, () => pi.makeThing !== undefined, within("Make", ctx));
				const input = { gate: "ask", base: "develop" };
				return (await pi.makeThing!({ kind: BoardKind.name, name: "Commons", input }, ctx)).thing;
			},
			context,
			{ principal: ann },
		);
		await k.holding(ann, k.pi, commons, async (ref, ctx) => {
			const now = await until(ref.settings!, (one) => one.gate === "ask", within("the input", ctx));
			assert.equal(now.base, "develop");
		});
	});

	it("keeps each change, and the board says when the gate is off", async () => {
		const commons = await k.thingIn(k.pi);
		await k.holding(ann, k.pi, commons, async (ref, ctx) => {
			await ref.setGate!({ gate: "off" }, ctx);
			await ref.setBase!({ base: "develop" }, ctx);
			await ref.setPrivateSessions!({ on: true }, ctx);
			await ref.switchTool!({ tool: "brief", on: false }, ctx);
			await until(ref.settings!, (now) => !now.tools.brief, within("the last change", ctx));
			assert.deepEqual(ref.settings!.value, {
				gate: "off",
				base: "develop",
				privateSessions: true,
				tools: { ...DEFAULT_SETTINGS.tools, brief: false },
			});
			await until(ref.board!, (board) => board.gate === "off", within("the board", ctx));
		});
	});

	it("refuses a base that a command would read as a flag, on a change and on the make", async () => {
		const commons = await k.thingIn(k.pi);
		await k.holding(ann, k.pi, commons, async (ref, ctx) => {
			for (const base of ["--output=/tmp/x", "-h", " --config=x", "main\n--config=x"])
				await refused(ref.setBase!({ base }, ctx), "invalid");
			await ref.setBase!({ base: "origin/main~1" }, ctx);
			assert.equal((await until(ref.settings!, () => true, within("the base", ctx))).base, "origin/main~1");
		});
		await refused(k.thingIn(k.pi, "Other", { base: "--output=/tmp/x" }), "invalid");
	});

	it("starts with an empty board", async () => {
		const commons = await k.thingIn(k.pi);
		await k.holding(ann, k.pi, commons, async (ref, ctx) => {
			const board = await until(ref.board!, () => true, within("the board", ctx));
			assert.deepEqual(board.strips, []);
			assert.deepEqual(board.status, { run: { kind: "idle" }, ranAt: null, running: false, dirtySince: null });
		});
	});
});

describe("data of version 1", () => {
	const contract = { export: "quoteRefund", before: "a", after: "b" };

	it("keeps the settings, and takes the default branch of the repository for the old default", () => {
		const old = { ...DEFAULT_SETTINGS, gate: "ask", base: "main" };
		assert.deepEqual(settingsFrom(old), { ...old, base: "" });
		assert.equal(settingsFrom({ ...old, base: "develop" }).base, "develop");
	});

	it("reads an open card and an open question", () => {
		const changer = { letter: "A", name: "Refunds", person: "Mira" };
		const call = { tool: "edit", file: "web/x.ts", excerpt: "" };
		const card = { changer, ...contract, changedFile: "p/refund.ts", line: 7, others: 1, call, askable: true };
		assert.partialDeepStrictEqual(CrossingRequest.inputAt(card, 1), { ...card, also: [], landed: false });
		const question = { consumer: { ...changer, letter: "B" }, file: "web/x.ts", ...contract };
		assert.partialDeepStrictEqual(AskRequest.inputAt(question, 1), { ...question, also: [] });
	});
});
