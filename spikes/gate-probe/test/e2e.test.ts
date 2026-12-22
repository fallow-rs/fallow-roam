// Spike evidence (docs/spikes.md). A real server, real session workers and the test model:
// (a) a part's beforeTool sees each built-in edit and write call with its path, in the main conversation, in a
//     script's nested call and in a subagent's conversation; it blocks with a reason and parks for a person's answer;
// (b) the plugin server reaches the session's machine (`reachMachine`) and runs a program there (`env.exec`);
// (c) state on the plugin server reaches a second session live: its gate blocks a path the first session recorded,
//     with an in-memory lookup.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	idOf,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	sessionOf,
	type ThingId,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { ProbeKind } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let t: TestServer;
let folder: FolderPath;
let owner: PagePerson;
let home: WorkspaceId;
let probe: ThingId;

beforeEach(async () => {
	folder = ids.folder(await mkdtemp(join(tmpdir(), "probe-e2e-")));
	for (const name of ["a.ts", "b.ts", "block-me.ts", "sub.ts", "nested.ts", "shared.ts"])
		writeFileSync(join(folder, name), "export const value = 1;\n");
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	home = await asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const pi = await things.pi({}, ctx);
		const { workspace } = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Home", input: { folder }, by },
			ctx,
		);
		probe = (await makeThing(things, ProbeKind, { workspace, name: "Probe", input: {}, by }, ctx)).thing;
		return workspace;
	});
});

afterEach(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
});

const EDIT = (path: string) => callAnswer("edit", { path, edits: [{ oldText: "value = 1", newText: "value = 2" }] });

it("(a) sees edit and write in the main conversation, with the path, the conversation and the location", async () => {
	const session = await sessionWith([EDIT("a.ts"), callAnswer("write", { path: "c.ts", content: "x\n" }), "Done."]);
	await send(session);
	const seen = await seenRows();
	assert.deepEqual(
		seen.map((row) => [row.tool, row.path, row.parent]),
		[
			["edit", "a.ts", null],
			["write", "c.ts", null],
		],
	);
	assert.equal(seen[0]!.session, session);
	assert.equal(seen[0]!.folder, folder, "the conversation's folder, read in the hook");
	assert.ok(seen[0]!.machine, "the conversation's machine, read in the hook");
	assert.match(readFileSync(join(folder, "a.ts"), "utf8"), /value = 2/);
	assert.ok(existsSync(join(folder, "c.ts")));
	console.log("SPIKE (a) main rows:", JSON.stringify(seen));
});

it("(a) blocks a call with a reason that the agent gets as the tool result", async () => {
	const session = await sessionWith([EDIT("block-me.ts"), "Done."]);
	const view = await send(session);
	assert.equal(lastToolResult(view), blocked("probe: blocked edit block-me.ts"));
	assert.match(readFileSync(join(folder, "block-me.ts"), "utf8"), /value = 1/, "the edit did not run");
	console.log("SPIKE (a) block result:", lastToolResult(view));
});

it("(a) parks a call on a request; the card shows under the call; a yes runs it", async () => {
	const session = await sessionWith([callAnswer("write", { path: "hold-me.ts", content: "held\n" }), "Done."]);
	const answered = send(session);
	const request = await asked();
	assert.equal(existsSync(join(folder, "hold-me.ts")), false, "parked until answered");
	assert.equal(await cardIn(session), request, "its card under the parked call");
	await as(owner, async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { allow: true } }, ctx));
	await answered;
	assert.equal(readFileSync(join(folder, "hold-me.ts"), "utf8"), "held\n");
	assert.equal((await seenRows()).filter((row) => row.path === "hold-me.ts").length, 1, "recorded once per call");
});

it("(a) sees a nested call from a code mode script, with its parent", async () => {
	const code =
		'await tools.edit({ path: "nested.ts", edits: [{ oldText: "value = 1", newText: "value = 3" }] }); return "ok";';
	const session = await sessionWith([callAnswer("codemode", { code }), "Done."]);
	await send(session);
	const [row] = (await seenRows()).filter((r) => r.path === "nested.ts");
	assert.ok(row, "the nested edit was seen");
	assert.notEqual(row.parent, null, "a nested call carries its parent");
	assert.match(readFileSync(join(folder, "nested.ts"), "utf8"), /value = 3/);
	console.log("SPIKE (a) nested row:", JSON.stringify(row));
});

it("(a) sees an edit in a subagent's conversation", async () => {
	const sub = await provider([EDIT("sub.ts"), "Sub done."], "Sub");
	const code =
		'return await tools.pi__subagents__tools__spawn({ name: "helper", task: "Edit sub.ts", wait: true, ' +
		`model: { provider: ${JSON.stringify(sub)}, model: "faux-1", thinking: "off" } });`;
	const session = await sessionWith([callAnswer("codemode", { code }), "Done."]);
	await send(session);
	const rows = await seenRows();
	const [row] = rows.filter((r) => r.path === "sub.ts");
	assert.ok(row, `the subagent's edit was seen: ${JSON.stringify(rows)}`);
	assert.equal(row.session, session);
	const main = await as(owner, async (ctx) => (await mainKey(session, ctx)) as string);
	assert.notEqual(row.conversation, main, "a conversation other than main");
	assert.match(readFileSync(join(folder, "sub.ts"), "utf8"), /value = 2/);
	console.log("SPIKE (a) subagent row:", JSON.stringify(row), "main:", main);
});

it("(b) the server reaches the session's machine and runs a program there with an argument array", async () => {
	const session = await sessionWith([EDIT("b.ts"), "Done."]);
	await send(session);
	const [row] = await seenRows();
	await as(owner, async (ctx) => {
		const exec = withTicks(await ctx.get(ProbeKind.contract, { workspace: home, thing: probe }), "run")!;
		await exec.exec({ session, machine: row!.machine!, folder: row!.folder!, argv: ["node", "--version"] }, ctx);
		await exec.exec({ session, machine: row!.machine!, folder: row!.folder!, argv: ["pwd"] }, ctx);
		await exec.exec({ session, machine: row!.machine!, folder: row!.folder!, argv: ["fallow", "--version"] }, ctx);
	});
	const ran = await as(owner, async (ctx) => {
		const read = withTicks(await ctx.get(ProbeKind.contract, { workspace: home, thing: probe }), "read")!;
		return (await until(read.ran, (list) => list.length === 3, within("three runs", ctx))) ?? [];
	});
	assert.equal(ran[0]!.exitCode, "0");
	assert.match(ran[0]!.stdout, /^v\d+/);
	assert.equal(ran[1]!.stdout, folder, "runs in the session's folder");
	console.log("SPIKE (b) runs:", JSON.stringify(ran));
});

it("(c) a path that session X recorded blocks session Y's edit, from live server state", async () => {
	const x = await sessionWith([
		callAnswer("write", { path: "shared.ts", content: "export const value = 9;\n" }),
		"Done.",
	]);
	await send(x);
	const y = await sessionWith([EDIT("shared.ts"), "Done."], "Y");
	const view = await send(y);
	assert.equal(lastToolResult(view), blocked(`probe: crossing on shared.ts, seen in session ${x}`));
	const rows = await seenRows();
	console.log("SPIKE (c) gate lookup ms:", rows.map((r) => r.gateMs).join(", "));
});

/** A block reason as the agent gets it: the harness wraps it. */
function blocked(reason: string): string {
	return `<harness>\n[error] Tool call blocked: ${reason}\n</harness>`;
}

async function provider(script: readonly string[], name = "Faux") {
	return testModelProvider(t, { workspace: home, by: owner, script, name }, context);
}

async function sessionWith(script: readonly string[], label = "X"): Promise<SessionId> {
	const p = await provider(script, `Faux ${label}`);
	const model = { provider: p, model: ids.model("faux-1"), thinking: "off" } as const;
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: home, name: `Session ${label}`, input: { model }, by },
			ctx,
		);
		return sessionOf(made.workspace);
	});
}

async function seenRows() {
	return as(owner, async (ctx) => {
		const read = withTicks(await ctx.get(ProbeKind.contract, { workspace: home, thing: probe }), "read")!;
		return read.seen.value ?? [];
	});
}

async function send(session: SessionId): Promise<ConversationView> {
	await as(owner, async (ctx) => {
		const feed = await mainOf(session, ctx);
		await withTicks(feed, "send")!.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});
	return as(owner, async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		return (await until(read.view, (view) => answered(view as ConversationView | null), within("the answer", ctx)))!;
	}) as Promise<ConversationView>;
}

async function mainKey(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	return (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
}

async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	return ctx.get(AgentConversation, { session, conversation: await mainKey(session, ctx) });
}

function cardIn(session: SessionId) {
	return as(owner, async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		const card = (view: unknown) =>
			(view as ConversationView | null)?.entries.find((entry) => entry.kind === "pi.things.request");
		const view = await until(read.view, (now) => card(now) !== undefined, within("the request's card", ctx));
		return (card(view)?.data as { request: string }).request;
	});
}

function asked() {
	return as(owner, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		const watching = await inbox.revision.watch(ctx);
		try {
			for (;;) {
				const revision = inbox.revision.value;
				const [row] = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
				if (row !== undefined) return row.request;
				await until(inbox.revision, (now) => now !== revision, within("the request", ctx));
			}
		} finally {
			await watching.stop();
		}
	});
}

function answered(view: ConversationView | null): boolean {
	return view?.entries.some((entry) => entry.kind === "pi.assistant" && textOf(entry) === "Done.") ?? false;
}

function lastToolResult(view: ConversationView): string {
	const results = view.entries.filter((entry) => entry.kind === "pi.tool-result");
	const message = (results.at(-1) as EntryRecord | undefined)?.model?.[0];
	if (message?.role !== "toolResult") return "";
	return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

function textOf(entry: EntryRecord): string | undefined {
	const message = entry.model?.[0];
	if (message?.role !== "assistant") return undefined;
	return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}
