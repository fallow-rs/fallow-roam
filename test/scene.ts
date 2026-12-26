// The scene, for the end-to-end tests and the demo script: a real server with real session workers and the test model,
// the harbourline repository in a temporary folder, Fallow on PATH (the stand-in, or the one of FALLOW_BIN), a project
// with a Commons, and its sessions. Each step waits on live state, never on a fixed sleep.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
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
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, makeWorkspace, OneThing, RequestOutcomeOf, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	person as newPerson,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { BoardKind } from "../contract.ts";
import { installFallow, prepareRepository } from "../demo/setup.ts";
import type { Board, GateMode } from "../model/schemas.ts";
import { pluginFolder } from "./plugin-folder.ts";

/** The Fallow on the machine: the stand-in with a contract delta, the stand-in acting as 3.59.1, or none. */
export type FallowKind = "delta" | "unsupported" | "none";

export type SceneOptions = {
	readonly gate: GateMode;
	readonly fallow?: FallowKind;
	readonly privateSessions?: boolean;
	/** Adds files to the repository before its first commit. */
	readonly prepare?: (folder: string) => void;
	/** The folder of the repository that holds the workspace, and that the project works in; left out: its root. */
	readonly within?: string;
	/** False: a server without the plugin, and so a project without a Commons. */
	readonly plugin?: boolean;
};

/** Who each step acts as, when it is not the owner. */
type Who = PagePerson | undefined;

/** The main conversation or the helper that it started. */
type Speaker = "agent" | "subagent";

export type SessionOptions = {
	readonly private?: boolean;
	/** Where it works; left out: the project's folder. */
	readonly folder?: string;
	/** Who makes it; left out: the owner. */
	readonly by?: PagePerson;
};

const PATH = process.env.PATH ?? "";

/** `PATH` without the folders that hold a Fallow: a developer's machine can have one installed. */
const PATH_WITHOUT_FALLOW = PATH.split(delimiter)
	.filter((folder) => !existsSync(join(folder, "fallow")))
	.join(delimiter);

export class Scene {
	t!: TestServer;
	folder!: FolderPath;
	owner!: PagePerson;
	home!: WorkspaceId;
	board!: ThingId;
	#temp!: string;
	#plugin!: string;

	static async start(options: SceneOptions): Promise<Scene> {
		const scene = new Scene();
		await scene.#start(options);
		return scene;
	}

	async #start(options: SceneOptions): Promise<void> {
		this.#temp = await mkdtemp(join(tmpdir(), "commons-"));
		const folder = join(this.#temp, "harbourline");
		prepareRepository(folder, options.prepare, options.within);
		this.folder = ids.folder(join(folder, options.within ?? ""));
		const fallow = options.fallow ?? "delta";
		// The machine's commands run in this process's environment: the stand-in goes first on PATH.
		const real = fallow === "delta" ? process.env.FALLOW_BIN : undefined;
		process.env.PATH =
			fallow === "none" ? PATH_WITHOUT_FALLOW : `${installFallow(join(this.#temp, "bin"), real)}:${PATH}`;
		if (fallow === "unsupported") process.env.FALLOW_STANDIN = "unsupported";
		else delete process.env.FALLOW_STANDIN;
		this.#plugin = pluginFolder();
		this.t = await testServer(
			{ plugins: options.plugin === false ? [TEST_MODEL_PROVIDER] : [this.#plugin, TEST_MODEL_PROVIDER] },
			context,
		);
		this.owner = await machineOwner(this.t, context);
		const made = await this.asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const by = { kind: "person", person: this.owner.person } as const;
			const pi = await things.pi({}, ctx);
			const { workspace } = await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Harbourline", input: { folder: this.folder }, by },
				ctx,
			);
			if (options.plugin === false) return { workspace };
			const board = (
				await makeThing(things, BoardKind, { workspace, name: "Commons", input: { gate: options.gate }, by }, ctx)
			).thing;
			return { workspace, board };
		});
		this.home = made.workspace;
		if (made.board === undefined) return;
		this.board = made.board;
		if (options.privateSessions === true)
			await this.as(async (ctx) => (await this.configure(ctx)).setPrivateSessions({ on: true }, ctx));
	}

	async close(): Promise<void> {
		await this.t?.close(context);
		process.env.PATH = PATH;
		delete process.env.FALLOW_STANDIN;
		await rm(this.#temp, { recursive: true, force: true });
		if (this.#plugin !== undefined) await rm(dirname(this.#plugin), { recursive: true, force: true });
	}

	/** Stops the server and starts a new one on the same data. */
	async restart(): Promise<void> {
		this.t = await this.t.restart(context);
	}

	/** A session in the project whose agent follows `script`. */
	async session(name: string, script: readonly string[], options: SessionOptions = {}): Promise<SessionId> {
		const session = await this.#session(name, script, options);
		if (options.private === true) await this.makePrivate(session);
		return session;
	}

	async makePrivate(session: SessionId): Promise<void> {
		await this.as(async (ctx) =>
			withTicks(await ctx.get(Workspace, { workspace: session }), "share")!.setPrivate({ private: true }, ctx),
		);
	}

	async archive(session: SessionId): Promise<void> {
		await this.as(async (ctx) =>
			withTicks(await ctx.get(Workspace, { workspace: this.home }), "move")!.archiveWorkspace(
				{ workspace: session, archived: true },
				ctx,
			),
		);
	}

	/** A second work tree of the repository, on a branch of its own. */
	workTree(name: string): string {
		const folder = join(this.#temp, name);
		execFileSync("git", ["worktree", "add", "--quiet", "-b", name, folder], { cwd: this.folder });
		return folder;
	}

	/** A person runs a git command in a terminal. */
	git(...args: string[]): string {
		const who = ["-c", "user.name=Mira", "-c", "user.email=mira@harbourline.invalid", "-c", "commit.gpgSign=false"];
		return execFileSync("git", [...who, ...args], { cwd: this.folder, encoding: "utf8", stdio: "pipe" });
	}

	/** Puts another program in the place of `fallow`; answers how to put the first one back. */
	replaceFallow(script: string): () => void {
		const program = join(this.#temp, "bin", "fallow");
		const before = readFileSync(program, "utf8");
		writeFileSync(program, script, { mode: 0o755 });
		return () => writeFileSync(program, before, { mode: 0o755 });
	}

	/** Makes `git` take `ms` longer to find the root of a work tree. */
	slowGit(ms: number): void {
		const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
		const program = join(this.#temp, "bin", "git");
		const slow = `case "$*" in *--git-common-dir*) sleep ${ms / 1000};; esac`;
		writeFileSync(program, `#!/bin/sh\n${slow}\nexec "${real}" "$@"\n`, { mode: 0o755 });
	}

	/** The text of a file of the repository. */
	read(file: string): string {
		return readFileSync(join(this.folder, file), "utf8");
	}

	/** The files that differ from the first commit, Fallow's cache left out, sorted. */
	changedFiles(): string[] {
		return execFileSync("git", ["status", "--porcelain=v1", "--untracked-files=all", "-z"], {
			cwd: this.folder,
			encoding: "utf8",
		})
			.split("\0")
			.filter((line) => line !== "")
			.map((line) => line.slice(3))
			.filter((file) => !file.startsWith(".fallow/"))
			.sort();
	}

	async #session(name: string, script: readonly string[], { folder, by: maker }: SessionOptions): Promise<SessionId> {
		const provider = await testModelProvider(
			this.t,
			{ workspace: this.home, by: this.owner, script, name: `Model ${name}` },
			context,
		);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		return this.asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const by = { kind: "person", person: (maker ?? this.owner).person } as const;
			const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
			const at =
				folder === undefined
					? {}
					: { location: { kind: "folder", location: { machine, folder: ids.folder(folder) } } as const };
			const made = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: this.home, name, input: { model, ...at }, by },
				ctx,
			);
			return sessionOf(made.workspace);
		});
	}

	/** The call that starts a subagent, which follows `script`. With `wait` the call ends when the subagent is done. */
	async subagent(script: readonly string[], { wait }: { readonly wait: boolean }): Promise<string> {
		const provider = await testModelProvider(
			this.t,
			{ workspace: this.home, by: this.owner, script, name: "Model subagent" },
			context,
		);
		const spawn = { name: "helper", task: "Go.", wait, model: { provider, model: "faux-1", thinking: "off" } };
		return callAnswer("codemode", {
			code: `return await tools.pi__subagents__tools__spawn(${JSON.stringify(spawn)});`,
		});
	}

	/** Sends `text` to the session's main conversation. */
	async send(session: SessionId, text = "Go.", who?: Who): Promise<void> {
		await this.as(async (ctx) => {
			const feed = await this.mainOf(session, ctx);
			await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
		}, who);
	}

	/** A person stops what the session's agent does. */
	async stop(session: SessionId): Promise<void> {
		await this.as(async (ctx) => withTicks(await this.mainOf(session, ctx), "stop")!.abort(ctx));
	}

	/** Waits until the request settled, and says how. */
	async settled(request: string): Promise<{ kind: string; why?: string }> {
		return this.asServer(async (ctx) => {
			const { outcome } = await ctx.get(RequestOutcomeOf, { request: request as never });
			return (await until(outcome, (now) => now.kind !== "open", within("the settled request", ctx))) as {
				kind: string;
				why?: string;
			};
		});
	}

	/** A new person with the role Editor in the project. */
	async person(name: string): Promise<PagePerson> {
		return newPerson(this.t, { name, in: [this.home] }, context);
	}

	/** Wait until the selected conversation contains `text`. */
	async said(session: SessionId, text: string, speaker: Speaker = "agent"): Promise<ConversationView> {
		const seen = (view: ConversationView) =>
			view.entries.some((entry) => entry.kind === "pi.assistant" && textOf(entry) === text);
		return this.#viewWhen(session, speaker, seen, `"${text}"`);
	}

	/** Wait until the gate holds a call in the selected conversation. */
	async onHold(session: SessionId, speaker: Speaker): Promise<void> {
		const sleeps = ({ docs }: ConversationView) => {
			const { tools = [] } = (docs["pi.live"] ?? {}) as { tools?: { status: string }[] };
			return tools.some(({ status }) => status === "sleeping");
		};
		await this.#viewWhen(session, speaker, sleeps, `a call of the ${speaker} on hold`);
	}

	async #viewWhen(
		session: SessionId,
		speaker: Speaker,
		test: (view: ConversationView) => boolean,
		what: string,
	): Promise<ConversationView> {
		return this.as(async (ctx) => {
			const feed = speaker === "agent" ? this.mainOf(session, ctx) : this.#subagentOf(session, ctx);
			const seen = (view: unknown) => view !== null && test(view as ConversationView);
			return (await until(withTicks(await feed, "read")!.view, seen, within(what, ctx))) as ConversationView;
		});
	}

	/** The board as the owner sees it, once `test` holds. */
	async boardWhen(test: (board: Board) => boolean, what: string): Promise<Board> {
		return this.as(async (ctx) => {
			const read = withTicks(
				await ctx.get(BoardKind.contract, { workspace: this.home, thing: this.board }),
				"read",
			)!;
			return (await until(read.board, test, within(what, ctx))) as Board;
		});
	}

	async configure(ctx: Ctx<PiRoamPrincipal>) {
		return withTicks(await ctx.get(BoardKind.contract, { workspace: this.home, thing: this.board }), "configure")!;
	}

	/** How many requests of type `type` are open in the owner's Inbox. */
	async openRequests(type: "crossing" | "ask"): Promise<number> {
		return this.as(async (ctx) => {
			const { rows } = await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 20 }, ctx);
			return rows.filter((row) => row.type === `fallow.commons.${type}`).length;
		});
	}

	/** The first open request of type `type` in the owner's Inbox. */
	async request(type: "crossing" | "ask", who?: Who): Promise<{ request: string; input: unknown }> {
		const name = `fallow.commons.${type}`;
		return this.as(async (ctx) => {
			const inbox = await ctx.get(RequestInbox, {});
			const watching = await inbox.revision.watch(ctx);
			try {
				for (;;) {
					const revision = inbox.revision.value;
					const row = (await inbox.actionablePage({ limit: 20 }, ctx)).rows.find((one) => one.type === name);
					if (row !== undefined) {
						const read = await (await ctx.get(Request, { request: row.request })).read!({}, ctx);
						return { request: row.request, input: (read as { input?: unknown }).input };
					}
					await until(inbox.revision, (now) => now !== revision, within(`the ${type} request`, ctx));
				}
			} finally {
				await watching.stop();
			}
		}, who);
	}

	async answer(request: string, answer: Record<string, string>, who?: Who): Promise<void> {
		await this.as(
			async (ctx) => (await ctx.get(Request, { request: request as never })).answer!({ answer }, ctx),
			who,
		);
	}

	async #agentOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
		return ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	}

	async mainKey(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
		const agent = await this.#agentOf(session, ctx);
		return (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	}

	async #subagentOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
		const { subagents } = await this.#agentOf(session, ctx);
		const [row] = (await until(subagents, (list) => list.rows.length > 0, within("the subagent", ctx))).rows;
		return ctx.get(AgentConversation, { session, conversation: row!.conversation });
	}

	async mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
		return ctx.get(AgentConversation, { session, conversation: await this.mainKey(session, ctx) });
	}

	asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.t.host.root(fn, context);
	}

	async as<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>, who: Who = this.owner): Promise<T> {
		return (await this.t.client(who, context)).root(fn, context);
	}
}

/** The tool results of a conversation, as the agent got them. */
export function toolResults(view: ConversationView): string[] {
	return resultMessages(view).map((message) =>
		message.content.map((part) => (part.type === "text" ? part.text : "")).join(""),
	);
}

/** When each tool call of a conversation ended, by the clock of its worker. */
export function toolEnds(view: ConversationView): number[] {
	return resultMessages(view).map((message) => message.timestamp);
}

function resultMessages(view: ConversationView) {
	return view.entries
		.filter((entry) => entry.kind === "pi.tool-result")
		.flatMap((entry) => (entry as EntryRecord).model ?? [])
		.filter((message) => message.role === "toolResult");
}

function textOf(entry: EntryRecord): string | undefined {
	const message = entry.model?.[0];
	if (message?.role !== "assistant") return undefined;
	return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

// The scripted calls of the scene.

/** Session A changes the contract of `quoteRefund`: a refund for some legs only. */
export const CHANGE_CONTRACT = callAnswer("write", {
	path: "packages/payments/src/refund.ts",
	content: [
		'import type { Booking, LegId, Quote } from "./types";',
		"",
		"/** The share of a fare that a refund keeps back as a fee. */",
		"const FEE_SHARE = 0.1;",
		"",
		"/** The refund for the legs `legs` of a booking that did not depart, less the fee. */",
		"export function quoteRefund(booking: Booking, legs: readonly LegId[]): Quote {",
		"\tconst open = booking.legs.filter((leg) => !leg.departed && legs.includes(leg.id));",
		"\tconst fares = open.reduce((sum, leg) => sum + leg.fareCents, 0);",
		"\tconst fee = Math.round(fares * FEE_SHARE) + booking.feeCents;",
		"\treturn { bookingId: booking.id, refundCents: Math.max(0, fares - fee) };",
		"}",
		"",
	].join("\n"),
});

/** Session A changes the contract of `quoteRefund` again. */
export const CHANGE_AGAIN = callAnswer("edit", {
	path: "packages/payments/src/refund.ts",
	edits: [{ oldText: "legs: readonly LegId[]): Quote", newText: "legs: readonly LegId[], at: Date): Quote" }],
});

/** Session A takes its change of `quoteRefund` back. */
export const REVERT_CONTRACT = callAnswer("write", {
	path: "packages/payments/src/refund.ts",
	content: readFileSync(new URL("../demo/harbourline/packages/payments/src/refund.ts", import.meta.url), "utf8"),
});

/** Session B edits the refund dialog on the old contract. */
export const EDIT_DIALOG_OLD = callAnswer("edit", {
	path: "apps/web/src/account/refund-dialog.tsx",
	edits: [
		{
			oldText: "<p>Refund: {money(quote.refundCents)}</p>",
			newText: "<p>You get back {money(quote.refundCents)}</p>",
		},
	],
});

/** Session B edits the refund dialog for the new contract. */
export const EDIT_DIALOG_NEW = callAnswer("edit", {
	path: "apps/web/src/account/refund-dialog.tsx",
	edits: [
		{
			oldText: "const quote = quoteRefund(booking);",
			newText: "const quote = quoteRefund(\n\t\tbooking,\n\t\tbooking.legs.map((leg) => leg.id),\n\t);",
		},
	],
});

/** A subagent of session B edits the route on the old contract. */
export const EDIT_ROUTE_OLD = callAnswer("edit", {
	path: "apps/api/src/routes/refunds.ts",
	edits: [{ oldText: "status: 200", newText: "status: 201" }],
});

/** The file whose contract session A changes. */
export const REFUND = "packages/payments/src/refund.ts";

/** The file that session B edits: it uses `quoteRefund`. */
export const DIALOG = "apps/web/src/account/refund-dialog.tsx";

/** The file that the subagent of session B edits: it uses `quoteRefund` too. */
export const ROUTE = "apps/api/src/routes/refunds.ts";

export function dialog(scene: Scene, folder: string = scene.folder): string {
	return readFileSync(join(folder, DIALOG), "utf8");
}

/**
 * Session A changes the contract; answers when the board shows the change, and how long that took after the write.
 * `more`: what its agent does on the next messages.
 */
export async function changeContract(scene: Scene, more: readonly string[] = []) {
	const a = await scene.session("Partial refunds", [CHANGE_CONTRACT, "Done.", ...more]);
	// Another person than the owner of the scene, who works in session B: a person gets no question about their own change.
	const mira = await scene.person("Mira");
	await scene.send(a, "Go.", mira);
	await scene.said(a, "Done.");
	const started = performance.now();
	const board = await scene.boardWhen(
		(now) => now.strips.some((strip) => strip.changed.includes("quoteRefund")),
		"the change on the board",
	);
	return { a, mira, board, ms: performance.now() - started };
}
