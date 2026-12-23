// The server: the Commons' store (a value per thing), the board and the index made from it, and one engine per thing
// that runs Fallow on the sessions' machine. The engine has one queue per repository root (1.5 s debounce, one run at
// a time), runs each command as an argument array with a bound on its output, and follows the questions it asks the
// owners of changes. Nothing outlives the engine: its end stops the timers, the follows and the commands, and waits for
// the work that goes on. After the end nothing writes the store.

import { randomUUID } from "node:crypto";
import {
	arr,
	BACKGROUND_CONTEXT,
	type Ctx,
	defineFacet,
	type FacetHost,
	type IdOf,
	invalid,
	type JsonValue,
	method,
	obj,
	type PersonId,
	type PiRoamPrincipal,
	type RequestId,
	type SessionId,
	str,
	type ThingId,
	untilAborted,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	RequestOutcomeOf,
	raiseAsServer,
	ServerRuntime,
	serveRequestTypes,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import {
	type AlsoChanged,
	ASK_WAIT_MS,
	type AskInput,
	AskRequest,
	BoardKind,
	type Brief,
	Brief as BriefSchema,
	Cards,
	Cross,
	Crossed,
	CrossingRequest,
	Place,
	Report,
	type Rules,
	Rules as RulesSchema,
	Where,
} from "./contract.ts";
import {
	type BriefSummary,
	type ContractChange,
	readBriefSummary,
	readFailure,
	readGuard,
	readVersion,
	readWorkspaces,
} from "./fallow/contract-source.ts";
import { commitsOf, type Git, historyOf } from "./fallow/history.ts";
import { byProject, inRoot, joined, projectsOf } from "./fallow/projects.ts";
import { RootQueue } from "./fallow/queue.ts";
import {
	BRIEF_LIMIT,
	COMMANDS,
	isBase,
	RUN_TIMEOUT_MS,
	type RunResult,
	run,
	SMALL_LIMIT,
	SMALL_TIMEOUT_MS,
} from "./fallow/runner.ts";
import { Work } from "./fallow/work.ts";
import { messages } from "./messages.ts";
import { boardOf, indexOf } from "./model/board.ts";
import { changeKey, crossingKey, repositoryId, treeId } from "./model/keys.ts";
import { repoPath, rootKey } from "./model/paths.ts";
import { type CrossingRow, DEFAULT_SETTINGS, EMPTY_STORE, type Root, Settings, Store } from "./model/schemas.ts";
import {
	ACTIVE_MS,
	changesOf,
	claim,
	claimsOf,
	crossingEvent,
	ensureCrossing,
	forget,
	forgetPrivate,
	markTold,
	measuredFrom,
	newRoot,
	type RunOutcome,
	ran,
	repositoryKey,
	type SessionInfo,
	salted,
	started,
	untold,
} from "./model/store.ts";
import { commonsPlugin } from "./plugin.ts";

type BoardId = IdOf<typeof BoardKind>;

/** A folder's work tree root, and the git folder that all work trees of its repository share. */
type Repository = { readonly root: string; readonly repository: string };

/** The settings of version 1, whose default branch was always `main`: now it is the one of the repository. */
export function settingsFrom(old: JsonValue): Settings {
	const before = old as Settings;
	return { ...before, base: before.base === "main" ? "" : before.base };
}

/** The settings of each Commons. */
export const SettingsValue = commonsPlugin.thingValue(BoardKind, "settings", {
	version: 2,
	schema: Settings,
	empty: DEFAULT_SETTINGS,
	migrate: settingsFrom,
});

/** The sessions, roots and crossings of each Commons. */
export const StoreValue = commonsPlugin.thingValue(BoardKind, "store", {
	version: 2,
	schema: Store,
	empty: EMPTY_STORE,
	// It holds work in progress only: the next edit of each session fills it again.
	migrate: () => EMPTY_STORE,
});

/** How long a brief tool waits for the run it asked for. */
const BRIEF_WAIT_MS = 60_000;

/** The most folders whose root the engine keeps in memory. */
const ROOTS_CACHED = 500;

/** The most contract changes the brief tool gives an agent. */
const BRIEF_CHANGES_MAX = 50;

/** How long after a failed run the next one starts, one after the other. A good run, or an edit, starts again. */
const RETRY_MS = [5_000, 30_000, 120_000] as const;

/** How often the engine looks for commits and merges that no session made. */
const LOOK_MS = 30_000;

/** The most edits of one file that the engine keeps until the next run, to tell who made a change. */
const EDITS_KEPT = 20;

const SessionCall = { session: str() };

/** One engine per Commons thing: the runs, the queue and the follows of its questions. */
export const Engine = commonsPlugin.local("engine", {
	version: 1,
	params: { thing: str() },
	members: {
		visit: method(obj({ ...SessionCall, where: Where }), Place),
		claim: method(obj({ ...SessionCall, report: Report })),
		cross: method(obj({ ...SessionCall, cross: Cross }), Crossed),
		look: method(obj({ ...SessionCall, where: Where })),
		settle: method(obj({ id: str() })),
		refresh: method(obj({})),
		forgetPrivate: method(obj({})),
		rules: method(obj({ ...SessionCall, where: Where, files: arr(str()) }), RulesSchema),
		brief: method(obj({ ...SessionCall, where: Where }), BriefSchema),
	},
});

export default defineFacet((host, self) => {
	serveRequestTypes(self, [CrossingRequest, AskRequest]);
	serveEngine(host);
	thingServer(host, BoardKind, {
		values: [SettingsValue, StoreValue],
		implement: ({ thing, caller, self: own }) => {
			const settings = SettingsValue.at(own, thing);
			const store = StoreValue.at(own, thing);
			const engine = own.get(Engine, { thing: String(thing) });
			const things = own.get(Things, {});
			/** The calling session: the agent methods are for a session's agents only. */
			const agents = () => {
				if (caller.kind !== "agent") throw invalid("args", "fallow.commons: only a session's agents call this");
				return String(caller.session);
			};
			/** Whether the calling session's agents reach `machine` (Work there: all of it). */
			const reaches = async (session: string, machine: string, ctx: Ctx<PiRoamPrincipal>) =>
				(
					await placeReachNow(
						things,
						{ workspace: session as WorkspaceId, machine: machine as MachineId },
						caller,
						ctx,
					)
				).kind === "use";
			return {
				settings: () => settings.value,
				board: () => own.derive([store.value, settings.value], ([value, set]) => boardOf(value, set)),
				// Made for the caller: each session's worker gets its own.
				index: () => {
					const session = caller.kind === "agent" ? String(caller.session) : "";
					return own.derive([store.value, settings.value], ([value, set]) => indexOf(value, set, session));
				},
				setGate: async ({ gate }, ctx) => {
					await settings.update((current) => ({ ...current, gate }), ctx);
					return null;
				},
				setBase: async ({ base }, ctx) => {
					refuseFlag(base);
					await settings.update((current) => ({ ...current, base }), ctx);
					await engine.refresh({}, ctx);
					return null;
				},
				setPrivateSessions: async ({ on }, ctx) => {
					await settings.update((current) => ({ ...current, privateSessions: on }), ctx);
					if (!on) await engine.forgetPrivate({}, ctx);
					return null;
				},
				switchTool: async ({ tool, on }, ctx) => {
					await settings.update((current) => ({ ...current, tools: { ...current.tools, [tool]: on } }), ctx);
					return null;
				},
				refresh: async (_args, ctx) => {
					await engine.refresh({}, ctx);
					return null;
				},
				visit: async (where, ctx) => {
					const session = agents();
					if (!(await reaches(session, where.machine, ctx))) return null;
					return engine.visit({ session, where }, ctx);
				},
				look: async (where, ctx) => {
					const session = agents();
					if (await reaches(session, where.machine, ctx)) await engine.look({ session, where }, ctx);
					return null;
				},
				settle: async ({ id }, ctx) => {
					await engine.settle({ id }, ctx);
					return null;
				},
				report: async (report, ctx) => {
					const session = agents();
					if (!(await reaches(session, report.machine, ctx))) return null;
					await engine.claim({ session, report }, ctx);
					return null;
				},
				cross: async (cross, ctx) => engine.cross({ session: agents(), cross }, ctx),
				rules: async ({ machine, folder, files }, ctx) => {
					const session = agents();
					if (!(await reaches(session, machine, ctx))) return UNREACHABLE_RULES;
					return engine.rules({ session, where: { machine, folder }, files }, ctx);
				},
				brief: async (where, ctx) => {
					const session = agents();
					if (!(await reaches(session, where.machine, ctx))) return briefFailed("unreachable", UNREACHABLE);
					return engine.brief({ session, where }, ctx);
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			if (input.base !== undefined) refuseFlag(input.base);
			await SettingsValue.start(
				thing,
				{
					...DEFAULT_SETTINGS,
					gate: input.gate ?? DEFAULT_SETTINGS.gate,
					base: input.base ?? DEFAULT_SETTINGS.base,
				},
				ctx,
			);
		},
	});
});

/** Refuses a base that git or Fallow would read as a flag. */
function refuseFlag(base: string): void {
	if (base !== "" && !isBase(base))
		throw invalid("args", "fallow.commons: the base is not a branch or ref", {
			message: messages.message("baseRefused"),
		});
}

const NO_REPOSITORY = "This folder is not in a git repository.";
const UNREACHABLE = "The machine of this session can't be reached.";
const UNREACHABLE_RULES: Rules = { run: "unreachable", message: UNREACHABLE, files: [] };

function serveEngine(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Engine, ({ thing }, own) => {
		const id = thing as BoardId;
		const store = StoreValue.at(own, id);
		const settings = SettingsValue.at(own, id);
		const things = own.get(Things, {});
		const keep = own.registry(MachineConnections);
		/** The repository of a folder on a machine (`machine\nfolder`); `null`: none. */
		const roots = new Map<string, Repository | null>();
		/** The session whose machine a root's runs reach, by root key: the last one to claim or ask there. */
		const vias = new Map<string, string>();
		/** The last brief of each root. */
		const briefs = new Map<string, BriefSummary>();
		/** Who waits for the end of the next run of a root. */
		const waiters = new Map<string, (() => void)[]>();
		/** The end of the last command of each root: one command at a time per root. */
		const lanes = new Map<string, Promise<void>>();
		/** The commits that the last run of each root saw. */
		const commits = new Map<string, string>();
		/** The failed runs of each root since the last good one, and the timer of the next try. */
		const retries = new Map<string, { tries: number; timer?: ReturnType<typeof setTimeout> }>();
		/** What sessions wrote in each file (`root key\nfile`) since the last run. */
		const edits = new Map<string, { readonly session: string; readonly text: string; readonly at: number }[]>();
		/** The questions followed, by request: how to stop following. */
		const following = new Map<string, () => void>();
		/** The cards of held calls, by request: the session that raised each. */
		const cards = new Map<string, string>();
		/** The sessions followed (name, Private, archived), by session: how to stop following. */
		const sessions = new Map<string, () => void>();
		let live: Ctx<PiRoamPrincipal> | undefined;
		/** Whether this engine ended (or did not start): the store then takes no write. */
		const ended = () => live === undefined || live.abortSignal?.aborted === true;
		const work = new Work(ended, (error) => console.error("fallow.commons: work of the engine failed", error));
		const queue = new RootQueue((key) => work.run(() => runRoot(key)));
		const runtime = own.registry(ServerRuntime);
		let held = false;

		/** Asks for a run of root `key`, and holds this engine until it ended. */
		function askRun(key: string): void {
			queue.request(key);
			if (!held) hold();
		}

		/** Runs `job`, and holds this engine until it ended. */
		function toEnd(job: () => Promise<void>): void {
			void work.run(job);
			if (!held) hold();
		}

		/**
		 * Holds this engine until no run and no other work waits or goes on. An engine lives only while someone holds it:
		 * without this, a run or an open card would stay behind when the session's worker stops and no board is open.
		 */
		function hold(): void {
			held = true;
			void runtime.value.host
				.root(async (ctx) => {
					await ctx.get(Engine, { thing });
					do {
						await queue.idle();
						await work.drained();
					} while (queue.waits);
				}, BACKGROUND_CONTEXT)
				.then(
					() => {
						held = false;
						// Asked for right after the last run ended.
						if (queue.waits || work.goesOn) hold();
					},
					// The server ends: the root stays marked, and the next engine asks for its run.
					() => {
						held = false;
					},
				);
		}

		own.onLive(async (ctx) => {
			live = ctx;
			followAsks(store.value.value);
			followCards(store.value.value);
			followSessions(store.value.value);
			// A run that an engine before this one did not finish.
			for (const [key, root] of Object.entries(store.value.value.roots))
				if (root.dirtySince !== null || root.runningSince !== null) askRun(key);
			const looks = setInterval(() => void work.run(lookAround), LOOK_MS);
			looks.unref?.();
			try {
				await untilAborted(ctx);
			} catch {
				// The engine ends.
			} finally {
				clearInterval(looks);
				for (const { timer } of retries.values()) clearTimeout(timer);
				queue.close();
				for (const stop of [...following.values(), ...sessions.values()]) stop();
				following.clear();
				sessions.clear();
				for (const key of [...waiters.keys()]) wake(key);
				await work.drained();
				live = undefined;
			}
		});
		own.on(store.value, ({ value }) => {
			followAsks(value);
			followCards(value);
			followSessions(value);
		});
		own.on(settings.value, () => followCards(store.value.value));

		/** Writes the store for the engine's own work, unless the engine ended. */
		async function save(fn: (current: Store) => Store): Promise<void> {
			if (live !== undefined && !ended()) await store.update(fn, live);
		}

		const machineOf = (session: string, machine: string, ctx: Ctx<PiRoamPrincipal>) =>
			reachMachine(things, keep.value, session as WorkspaceId, machine as ThingId, ctx);

		/** Runs `fn` after the command that goes on in root `key`. */
		function exclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
			const before = lanes.get(key) ?? Promise.resolve();
			const next = before.then(fn);
			const tail = next.then(
				() => undefined,
				() => undefined,
			);
			lanes.set(key, tail);
			void tail.then(() => {
				if (lanes.get(key) === tail) lanes.delete(key);
			});
			return next;
		}

		function wake(key: string): void {
			const list = waiters.get(key) ?? [];
			waiters.delete(key);
			for (const resolve of list) resolve();
		}

		/** The repository of `folder` (one `git rev-parse` there, kept); `null`: none; `undefined`: git gave no answer. */
		async function repositoryOf(
			at: MachineHost,
			machine: string,
			folder: string,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<Repository | null | undefined> {
			const cacheKey = `${machine}\n${folder}`;
			const known = roots.get(cacheKey);
			if (known !== undefined) return known;
			const result = await run(
				at.env,
				COMMANDS.gitRoot(),
				{ cwd: folder, limit: SMALL_LIMIT, timeout: SMALL_TIMEOUT_MS },
				ctx,
			);
			let found: Repository | null;
			if (result.kind === "ok") {
				const [root, repository] = result.stdout.split("\n").map((line) => line.trim());
				if (root === undefined || root === "" || repository === undefined || repository === "") return undefined;
				found = { root, repository };
			} else if (result.kind === "failed" || result.kind === "not-installed") found = null;
			else return undefined;
			if (roots.size >= ROOTS_CACHED) roots.delete(roots.keys().next().value as string);
			// A folder with no repository can get one: only a root is kept.
			if (found !== null) roots.set(cacheKey, found);
			return found;
		}

		/** Knows root `found` of `machine`, with no run asked. */
		async function knowRoot(machine: string, found: Repository, ctx: Ctx<PiRoamPrincipal>): Promise<string> {
			const key = rootKey(machine, found.root);
			if (!(key in store.value.value.roots))
				await store.update(
					(current) =>
						key in current.roots
							? current
							: {
									...salted(current, randomUUID()),
									roots: { ...current.roots, [key]: newRoot(machine, found.root, found.repository) },
								},
					ctx,
				);
			return key;
		}

		/** The session through which the runs of root `key` reach its machine. */
		function viaOf(key: string): string | undefined {
			const via = vias.get(key);
			if (via !== undefined) return via;
			return Object.entries(store.value.value.sessions).find(([, row]) => row.root === key)?.[0];
		}

		async function runRoot(key: string): Promise<void> {
			const ctx = live;
			if (ctx === undefined) return;
			try {
				await exclusive(key, async () => {
					const root = store.value.value.roots[key];
					const via = viaOf(key);
					if (root === undefined || via === undefined) return;
					const startedAt = Date.now();
					await save((current) => started(current, key, startedAt));
					let outcome: RunOutcome;
					try {
						const { base } = settings.value.value;
						outcome = await analyse(via, key, root, base, ctx, (summary) => briefs.set(key, summary));
					} catch (error) {
						outcome = failed("The check stopped with an error.", ended() ? undefined : error);
					}
					// After the end this writes nothing: the root stays marked, and the next engine runs it.
					await save((current) => ran(current, key, outcome, startedAt, Date.now()));
					if (outcome.kind === "delta") dropEdits(key, startedAt);
					retry(key, outcome.kind === "status" && outcome.status.kind === "failed");
				});
			} finally {
				wake(key);
			}
		}

		/** Forgets what sessions wrote in root `key` before `at`: a run read it. */
		function dropEdits(key: string, at: number): void {
			for (const [file, list] of edits) {
				if (!file.startsWith(`${key}\n`)) continue;
				const left = list.filter((one) => one.at > at);
				if (left.length === 0) edits.delete(file);
				else edits.set(file, left);
			}
		}

		/** Starts the next try after a failed run, some time later each time. */
		function retry(key: string, failed: boolean): void {
			const before = retries.get(key);
			clearTimeout(before?.timer);
			retries.delete(key);
			const tries = before?.tries ?? 0;
			const wait = failed ? RETRY_MS[tries] : undefined;
			if (wait === undefined || ended()) return;
			const timer = setTimeout(() => askRun(key), wait);
			timer.unref?.();
			retries.set(key, { tries: tries + 1, timer });
		}

		/** Asks for a run of each root in use whose history moved: a person committed or merged in a terminal. */
		async function lookAround(): Promise<void> {
			const ctx = live;
			if (ctx === undefined) return;
			const { sessions, roots } = store.value.value;
			const used = new Set(
				Object.values(sessions).flatMap((row) => (Date.now() - row.lastAt < ACTIVE_MS ? [row.root] : [])),
			);
			for (const [key, root] of Object.entries(roots)) if (used.has(key)) await lookAt(key, root, ctx);
		}

		async function lookAt(key: string, root: Root, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
			const via = viaOf(key);
			const seen = commits.get(key);
			if (via === undefined || root.base === "" || queue.busy(key)) return;
			const at = await machineOf(via, root.machine, ctx);
			if (at === undefined) return;
			const now = await commitsOf(gitIn(at, root.root, ctx), root.base);
			if (now.kind !== "ok" || now.stdout === seen) return;
			// Kept now: a run that fails before it reads the history is not asked for again and again.
			commits.set(key, now.stdout);
			askRun(key);
		}

		const gitIn =
			(at: MachineHost, cwd: string, ctx: Ctx<PiRoamPrincipal>): Git =>
			(argv, limit) =>
				run(at.env, argv, { cwd, limit, timeout: SMALL_TIMEOUT_MS }, ctx);

		/** Fallow on the root: its version, its workspaces and the brief against the base. */
		async function analyse(
			via: string,
			key: string,
			root: Root,
			base: string,
			ctx: Ctx<PiRoamPrincipal>,
			keep: (summary: BriefSummary) => void,
		): Promise<RunOutcome> {
			const at = await machineOf(via, root.machine, ctx);
			if (at === undefined) return failed(UNREACHABLE);
			const sameBase = root.base === "" || base === "" || root.base === base;
			const history = await historyOf(gitIn(at, root.root, ctx), base, sameBase ? root.from?.commit : undefined);
			if (history.kind === "no-commit") return failed("The repository has no commit yet.");
			if (history.kind === "no-base")
				return failed(`The repository has no branch "${history.base}". Choose another one in the settings.`);
			if (history.kind === "failed") return failureOf(history.result);
			commits.set(key, history.commits);
			const known = sameBase ? store.value.value : { ...store.value.value, roots: {} };
			const measured = measuredFrom(known, key, history.git, Date.now());
			const cwdOf = (folder: string) => (folder === "" ? root.root : `${root.root}/${folder}`);
			// The board shows the packages to everyone: the place of a Private session must not be one of them.
			const [folders, open] = await Promise.all(
				(["all", "public"] as const).map((whose) =>
					projectsOf(gitIn(at, root.root, ctx), claimsOf(store.value.value, key, whose)),
				) as [Promise<readonly string[]>, Promise<readonly string[]>],
			);
			const packages: string[] = [];
			for (const folder of open) {
				const workspaces = await run(
					at.env,
					COMMANDS.workspaces(),
					{ cwd: cwdOf(folder), limit: SMALL_LIMIT, timeout: SMALL_TIMEOUT_MS },
					ctx,
				);
				const inside = workspaces.kind === "ok" ? readWorkspaces(parsed(workspaces.stdout)) : [];
				packages.push(
					...(inside.length === 0 && folder !== "" ? [folder] : inside.map((one) => inRoot(folder, one))),
				);
			}
			const projects: { folder: string; summary: BriefSummary }[] = [];
			for (const folder of folders) {
				const brief = await run(
					at.env,
					COMMANDS.brief(measured.from?.commit ?? history.git.fork),
					{ cwd: cwdOf(folder), limit: BRIEF_LIMIT, timeout: RUN_TIMEOUT_MS },
					ctx,
				);
				if (brief.kind !== "ok") return { ...failureOf(brief), packages };
				const json = parsed(brief.stdout);
				if (json === undefined) return { ...failed("Fallow gave output that is not JSON."), packages };
				projects.push({ folder, summary: readBriefSummary(json) });
			}
			const summary = joined(projects);
			const { report } = summary;
			keep(summary);
			if (report.kind === "unsupported") {
				const said = await gitIn(at, root.root, ctx)(COMMANDS.version(), SMALL_LIMIT);
				const installed = said.kind === "ok" ? readVersion(said.stdout) : undefined;
				const version = report.version === "unknown" ? (installed ?? "unknown") : report.version;
				return { kind: "status", status: { kind: "unsupported", version }, packages };
			}
			if (report.kind === "invalid") return { ...failed(`Fallow's brief: ${report.reason}.`), packages };
			return {
				kind: "delta",
				version: report.version,
				complete: report.complete,
				changes: report.changes,
				packages,
				base: history.base,
				measured,
				pending: history.git.pending,
				maker: (change, among) =>
					makerByText(
						change,
						among.map((session) => ({
							session,
							text: (edits.get(`${key}\n${change.file}`) ?? [])
								.filter((one) => one.session === session)
								.map((one) => one.text)
								.join("\n"),
						})),
					),
			};
		}

		/** Follows each session of the store: one made Private hides or goes at once, an archived or removed one goes. */
		function followSessions(value: Store): void {
			for (const [session, stop] of sessions)
				if (!(session in value.sessions)) {
					stop();
					sessions.delete(session);
				}
			for (const session of Object.keys(value.sessions)) if (!sessions.has(session)) followSession(session);
		}

		function followSession(session: string): void {
			const ctx = live;
			if (ctx === undefined) return;
			const stopped = new AbortController();
			const watching = withAbortSignal(stopped.signal, ctx);
			let release = () => {};
			sessions.set(session, () => {
				stopped.abort();
				release();
			});
			const workspace = session as WorkspaceId;
			const gone = async () => {
				const [row] = await things.archivedOf({ workspaces: [workspace] }, ctx);
				if (row === undefined || row.archived) await save((current) => forget(current, session));
			};
			const read = async (info: { name: string; present: boolean; private?: boolean }) => {
				const hidden = info.present ? info.private === true : true;
				const before = store.value.value.sessions[session];
				// The packages of the board come from the claims of public sessions: they are found again.
				if (hidden && before?.private === false && before.root !== null && before.root in store.value.value.roots)
					askRun(before.root);
				await save((current) => {
					const row = current.sessions[session];
					if (row === undefined || (row.name === info.name && row.private === hidden)) return current;
					if (hidden && !settings.value.value.privateSessions) return forget(current, session);
					return {
						...current,
						sessions: { ...current.sessions, [session]: { ...row, name: info.name, private: hidden } },
					};
				});
			};
			const start = async () => {
				const ref = await ctx.get(Workspace, { workspace });
				release = () => ref.release();
				if (stopped.signal.aborted) return release();
				const state = await ref.state.watch(watching);
				state.start(async (call) => {
					if (call.kind === "value" && call.value.kind !== "live" && call.value.kind !== "loading")
						await work.run(gone);
				});
				const info = await ref.info.watch(watching);
				info.start(async (call) => {
					if (call.kind === "value") await work.run(() => read(call.value));
				});
				await read(info.value);
			};
			void work.run(async () => {
				try {
					await start();
				} catch {
					if (stopped.signal.aborted || ended()) return;
					// Not there to follow: gone, or followed again at the next change of the store.
					sessions.delete(session);
					await gone();
				}
			});
		}

		/**
		 * Closes each card whose crossing no longer waits for it: the contract changed again or went back, the session
		 * stopped, or the gate asks nobody now. The server does it because the worker of a session that only waits is not
		 * there: the closed card wakes the call. To close a card that a person answered does nothing.
		 */
		function followCards(value: Store): void {
			const asks = settings.value.value.gate === "ask";
			const held = new Map<string, string>();
			for (const row of Object.values(value.crossings))
				if (row.state.kind === "held") held.set(row.state.request, row.consumer);
			for (const [request, session] of held) cards.set(request, session);
			for (const [request, session] of cards) {
				if (asks && held.has(request)) continue;
				cards.delete(request);
				toEnd(() => closeCard(request, session));
			}
		}

		async function closeCard(request: string, session: string): Promise<void> {
			const ctx = live;
			if (ctx === undefined) return;
			try {
				await (await ctx.get(Cards, { session: session as SessionId })).close({ request }, ctx);
			} catch {
				// The request is gone with its session, or its time is up.
			}
		}

		/** Follows each open question of the store, and stops following the others. */
		function followAsks(value: Store): void {
			const asked = new Map<string, string>();
			for (const row of Object.values(value.crossings))
				if (row.state.kind === "asked" && row.state.request !== "") asked.set(row.state.request, row.id);
			for (const [request, stop] of following)
				if (!asked.has(request)) {
					stop();
					following.delete(request);
				}
			for (const [request, crossing] of asked) if (!following.has(request)) follow(request, crossing);
		}

		/** Follows the question `request` about crossing `crossing` until it settles. */
		function follow(request: string, crossing: string): void {
			const ctx = live;
			if (ctx === undefined) return;
			let stopped = false;
			let stop = () => {
				stopped = true;
			};
			following.set(request, () => stop());
			const settle = async (outcome: { kind: string; result?: unknown; answers?: readonly { name?: string }[] }) => {
				if (outcome.kind === "open") return;
				const at = Date.now();
				const reply = replyOf(outcome.kind === "resolved" ? outcome.result : undefined);
				await save((current) => {
					const row = current.crossings[crossing];
					const hidden = row === undefined || current.sessions[row.changer]?.private !== false;
					// The store has no name of the owner of a Private session.
					const by = (hidden ? undefined : outcome.answers?.[0]?.name) ?? "the owner";
					return crossingEvent(
						current,
						crossing,
						reply === undefined ? { kind: "released", request } : { kind: "reply", request, reply, by, at },
					);
				});
			};
			const start = async () => {
				const ref = await ctx.get(RequestOutcomeOf, { request: request as RequestId });
				const watch = await ref.outcome.watch(ctx);
				stop = () => {
					void watch.stop();
					ref.release();
				};
				if (stopped) {
					stop();
					return;
				}
				watch.start(async (call) => {
					if (call.kind === "value") await work.run(() => settle(call.value));
				});
				await settle(watch.value);
			};
			void work.run(async () => {
				try {
					await start();
				} catch (error) {
					// Followed again at the next change of the store.
					following.delete(request);
					throw error;
				}
			});
		}

		return {
			visit: async ({ session, where }, ctx) => {
				const at = await machineOf(session, where.machine, ctx);
				const found = at === undefined ? undefined : await repositoryOf(at, where.machine, where.folder, ctx);
				if (found === undefined || found === null) return null;
				const key = await knowRoot(where.machine, found, ctx);
				vias.set(key, session);
				const { salt } = store.value.value;
				return {
					machine: where.machine,
					root: found.root,
					repository: repositoryId(salt, repositoryKey({ machine: where.machine, repository: found.repository })),
					tree: treeId(salt, key),
					// The folder is one of the session that asks.
					own: true,
				};
			},
			claim: async ({ session, report }, ctx) => {
				const allowed = !report.private || settings.value.value.privateSessions;
				if (!allowed) {
					if (session in store.value.value.sessions)
						await store.update((current) => forget(current, session), ctx);
					return null;
				}
				const at = await machineOf(session, report.machine, ctx);
				const found = at === undefined ? undefined : await repositoryOf(at, report.machine, report.folder, ctx);
				if (found === undefined) return null;
				if (found === null) {
					const key = rootKey(report.machine, report.folder);
					await store.update(
						(current) =>
							key in current.roots
								? current
								: {
										...current,
										roots: {
											...current.roots,
											[key]: {
												...newRoot(report.machine, report.folder, report.folder),
												status: { kind: "not-repository" },
											},
										},
									},
						ctx,
					);
					return null;
				}
				const { root, repository } = found;
				const file = repoPath(root, report.folder, report.path);
				if (file === undefined) return null;
				const key = rootKey(report.machine, root);
				vias.set(key, session);
				if (report.text !== "") {
					const edit = { session, text: report.text, at: Date.now() };
					const list = edits.get(`${key}\n${file}`) ?? [];
					edits.set(`${key}\n${file}`, [...list, edit].slice(-EDITS_KEPT));
				}
				clearTimeout(retries.get(key)?.timer);
				retries.delete(key);
				await store.update(
					(current) =>
						claim(salted(current, randomUUID()), {
							session,
							name: report.name,
							private: report.private,
							person: report.person,
							conversation: report.conversation,
							tool: report.tool,
							machine: report.machine,
							root,
							repository,
							file,
							call: report.call,
							at: Date.now(),
						}),
					ctx,
				);
				askRun(key);
				return null;
			},
			look: async ({ session, where }, ctx) => {
				const at = await machineOf(session, where.machine, ctx);
				const found = at === undefined ? undefined : await repositoryOf(at, where.machine, where.folder, ctx);
				if (found == null) return null;
				const key = rootKey(where.machine, found.root);
				const root = store.value.value.roots[key];
				if (root !== undefined) await lookAt(key, root, ctx);
				return null;
			},
			settle: async ({ id: crossing }, ctx) => {
				await store.update((current) => {
					const row = Object.values(current.crossings).find(
						(one) => crossingKey(current.salt, one.id) === crossing,
					);
					return row === undefined ? current : crossingEvent(current, row.id, { kind: "settle", at: Date.now() });
				}, ctx);
				return null;
			},
			cross: async ({ session, cross }, ctx) => {
				const allowed = !cross.private || settings.value.value.privateSessions;
				if (!allowed) return null;
				const info: SessionInfo = {
					session,
					name: cross.name,
					private: cross.private,
					person: cross.person,
					machine: cross.machine,
					root: cross.root,
				};
				const at = Date.now();
				// Values of their own: a row of the store can not be read after its write.
				let state: string | undefined;
				let question: Question | undefined;
				await store.update((current) => {
					state = undefined;
					question = undefined;
					// Too late: the gate let the call go, so the agent was told nothing.
					if (cross.until !== null && Date.now() > cross.until) return current;
					const { changer, file, change, contract } = cross;
					const found = ensureCrossing(current, { changer, consumer: info, file, change, contract }, at);
					if (found.row === undefined) return current;
					const next = gateEvent(found.store, found.row, cross, at);
					const row = next.crossings[found.row.id];
					state = row?.state.kind;
					if (row?.state.kind === "asked" && found.row.state.kind !== "asked") {
						const { id: crossing, before, after, export: exported } = row;
						const { excerpt = "", also: keys = [] } = cross.event.kind === "answer" ? cross.event : {};
						const also = changesOf(next, changer)
							.filter((one) => keys.includes(changeKey(next.salt, changer, one.file, one.export)))
							.map((one) => ({ export: one.export, before: one.before, after: one.after }));
						question = {
							crossing,
							changer,
							file,
							export: exported,
							before,
							after,
							also,
							excerpt,
							private: cross.private,
						};
					}
					return next;
				}, ctx);
				if (question !== undefined) ask(question, session);
				return state === undefined ? null : { state };
			},
			refresh: async () => {
				for (const key of Object.keys(store.value.value.roots)) askRun(key);
				return null;
			},
			forgetPrivate: async (_args, ctx) => {
				await store.update((current) => forgetPrivate(current), ctx);
				return null;
			},
			rules: async ({ session, where, files }, ctx) => {
				const at = await machineOf(session, where.machine, ctx);
				if (at === undefined) return UNREACHABLE_RULES;
				const found = await repositoryOf(at, where.machine, where.folder, ctx);
				if (found == null) return { run: "not-repository", message: NO_REPOSITORY, files: [] };
				const { root } = found;
				const paths = files.flatMap((file) => {
					const path = repoPath(root, where.folder, file);
					return path === undefined ? [] : [path];
				});
				if (paths.length === 0) return { run: "ok", message: "None of the files is in the repository.", files: [] };
				const projects = await byProject(gitIn(at, root, ctx), paths);
				const rules: Rules["files"] = [];
				for (const [folder, inProject] of projects) {
					const inside = inProject.map((path) => (folder === "" ? path : path.slice(folder.length + 1)));
					const result = await exclusive(rootKey(where.machine, root), () => {
						const cwd = folder === "" ? root : `${root}/${folder}`;
						const options = { cwd, limit: SMALL_LIMIT, timeout: RUN_TIMEOUT_MS };
						return run(at.env, COMMANDS.guard(inside), options, ctx);
					});
					if (result.kind === "not-installed")
						return { run: "no-fallow", message: "Fallow is not installed on the machine.", files: [] };
					if (result.kind !== "ok") {
						const failure = failureOf(result);
						return {
							run: "failed",
							message: failure.status.kind === "failed" ? failure.status.message : "Fallow failed.",
							files: [],
						};
					}
					const read = readGuard(parsed(result.stdout));
					if (read === undefined)
						return { run: "failed", message: "Fallow's rules have an unknown shape.", files: [] };
					rules.push(
						...read.map((file) => ({
							...file,
							path: inRoot(folder, file.path),
							allowedZones: [...file.allowedZones],
							forbiddenCalls: [...file.forbiddenCalls],
							notes: [...file.notes],
						})),
					);
				}
				return { run: "ok", message: rules.length === 0 ? "No rules for these files." : "", files: rules };
			},
			brief: async ({ session, where }, ctx) => {
				const at = await machineOf(session, where.machine, ctx);
				if (at === undefined) return briefFailed("unreachable", UNREACHABLE);
				const found = await repositoryOf(at, where.machine, where.folder, ctx);
				if (found == null) return briefFailed("not-repository", NO_REPOSITORY);
				const key = await knowRoot(where.machine, found, ctx);
				vias.set(key, session);
				const before = store.value.value.roots[key];
				const fresh =
					before !== undefined &&
					briefs.has(key) &&
					before.dirtySince === null &&
					before.runningSince === null &&
					!queue.busy(key);
				if (!fresh) {
					const done = new Promise<void>((resolve) => {
						waiters.set(key, [...(waiters.get(key) ?? []), resolve]);
					});
					askRun(key);
					await Promise.race([done, new Promise<void>((resolve) => setTimeout(resolve, BRIEF_WAIT_MS).unref?.())]);
				}
				return briefOf(store.value.value.roots[key], briefs.get(key));
			},
		};

		/**
		 * Asks the owner of a change, in their session. The crossing is `asked` already, with no
		 * request yet: the held call's hook never waits for the question.
		 */
		function ask(question: Question, session: string): void {
			const { crossing } = question;
			toEnd(async () => {
				const ctx = live;
				if (ctx === undefined) return;
				let request = "";
				try {
					request = await raiseQuestion(question, session, ctx);
				} catch {
					await save((current) => crossingEvent(current, crossing, { kind: "released", request: "" }));
					return;
				}
				await save((current) => {
					const now = current.crossings[crossing];
					// The contract changed in the meantime: the question is about the earlier one, so it decides nothing.
					if (now?.state.kind !== "asked" || now.state.request !== "" || !sameContract(now, question))
						return current;
					const state = { ...now.state, request };
					return { ...current, crossings: { ...current.crossings, [crossing]: { ...now, state } } };
				});
			});
		}

		async function raiseQuestion(question: Question, session: string, ctx: Ctx<PiRoamPrincipal>): Promise<string> {
			const value = store.value.value;
			const person = value.sessions[question.changer]?.person ?? null;
			if (value.crossings[question.crossing] === undefined) throw new Error("The crossing is gone.");
			const raised = await raiseAsServer(
				things,
				AskRequest,
				{
					workspace: question.changer as WorkspaceId,
					input: questionInput(question, value.sessions[session]),
					why: "",
					by: { kind: "thing", thing: id as ThingId },
					// The held call waits no longer than this.
					lasts: ASK_WAIT_MS,
					...(person === null ? {} : { to: [person.person as PersonId] }),
				},
				ctx,
			);
			return raised.request;
		}
	});
}

/** The store after the gate event of `cross` on the crossing `row`. */
function gateEvent(store: Store, row: CrossingRow, cross: Cross, at: number): Store {
	const { event, call, conversation } = cross;
	const held = { call, told: conversation };
	switch (event.kind) {
		case "hold":
			return crossingEvent(
				store,
				row.id,
				{ kind: "hold", conversation, request: event.request, file: cross.file },
				{ call },
			);
		case "tell":
		case "released":
			return crossingEvent(store, row.id, { kind: event.kind }, held);
		case "stopped":
			return crossingEvent(store, row.id, { kind: "released" }, { call });
		case "told":
			return markTold(store, row.id, held);
		case "passed":
			return untold(store, row.id, held);
		case "answer": {
			const { choice, by } = event;
			if (choice !== "ask") return crossingEvent(store, row.id, { kind: "answer", choice, by, at }, held);
			const owner = store.sessions[row.changer];
			// The store has no name of the owner of a Private session.
			const person = owner === undefined || owner.private ? "" : (owner.person?.name ?? "");
			return crossingEvent(
				store,
				row.id,
				{ kind: "answer", choice, by, at, asked: { person, request: "" } },
				{ call },
			);
		}
	}
}

type Sides = Pick<CrossingRow, "before" | "after">;

/** What the owner of a change is asked: values of the crossing at the moment of the answer. */
export type Question = Sides & {
	readonly crossing: string;
	readonly changer: string;
	readonly file: string;
	readonly export: string;
	readonly also: readonly AlsoChanged[];
	readonly excerpt: string;
	/** Whether the session that asks was Private at the answer. */
	readonly private: boolean;
};

/** What the owner sees of the question. Nothing of the session that asks, unless the store knows it as a public one. */
export function questionInput(question: Question, consumer: Store["sessions"][string] | undefined): AskInput {
	const shown = consumer !== undefined && !consumer.private && !question.private ? consumer : undefined;
	return {
		consumer: {
			letter: consumer?.letter ?? "?",
			name: shown?.name ?? null,
			person: shown?.person?.name ?? null,
		},
		file: shown === undefined ? "" : question.file,
		export: question.export,
		before: question.before,
		after: question.after,
		also: [...question.also],
		call: { tool: "edit", excerpt: shown === undefined ? "" : question.excerpt },
	};
}

/**
 * Which of the sessions that edited a file wrote `change`: the one whose calls have the most of its new words. A tie
 * says nothing.
 */
export function makerByText(
	change: Pick<ContractChange, "export" | "before" | "after">,
	editors: readonly { readonly session: string; readonly text: string }[],
): string | undefined {
	const wordsOf = (text: string | null) => new Set(text?.match(/[\p{L}\p{N}_$]+/gu) ?? []);
	const before = wordsOf(change.before);
	const after = wordsOf(change.after);
	const marks = [...(change.after === null ? before : after)].filter(
		(word) => change.after === null || !before.has(word),
	);
	const scores = editors
		.map(({ session, text }) => {
			const words = wordsOf(text);
			const named = words.has(change.export) ? 1 : 0;
			return { session, score: named + 2 * marks.filter((word) => words.has(word)).length };
		})
		.sort((a, b) => b.score - a.score);
	const [first, second] = scores;
	return first === undefined || first.score === 0 || first.score === second?.score ? undefined : first.session;
}

function sameContract(a: Sides, b: Sides): boolean {
	return a.before === b.before && a.after === b.after;
}

function replyOf(result: unknown): "adopt" | "proceed" | undefined {
	if (typeof result !== "object" || result === null || !("reply" in result)) return undefined;
	return result.reply === "adopt" || result.reply === "proceed" ? result.reply : undefined;
}

function parsed(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/** A failed run. `why` goes to the log of the server only: it can name files, and the board is for everyone. */
function failed(message: string, why?: unknown): Extract<RunOutcome, { kind: "status" }> {
	if (why !== undefined && why !== "") console.error(`fallow.commons: ${message}`, why);
	return { kind: "status", status: { kind: "failed", message } };
}

/** A command that did not end well, as a run's outcome. */
function failureOf(result: Exclude<RunResult, { kind: "ok" }>): Extract<RunOutcome, { kind: "status" }> {
	switch (result.kind) {
		case "not-installed":
			return { kind: "status", status: { kind: "no-fallow" } };
		case "failed":
			return failed(`Fallow stopped with exit code ${result.exitCode}.`, readFailure(result.output));
		case "timeout":
			return failed(`Fallow took longer than ${Math.round(result.timeout / 1000)} s.`);
		case "too-large":
			return failed(`Fallow's output is larger than ${Math.round(result.limit / 1024 / 1024)} MiB.`);
		case "error":
			return failed("Fallow did not start.", result.message);
	}
}

function briefFailed(run: Brief["run"], message: string): Brief {
	return {
		run,
		message,
		version: null,
		verdict: null,
		changedFiles: 0,
		decisions: [],
		contracts: "none",
		changes: [],
	};
}

/** The brief tool's answer from a root's last run. */
function briefOf(root: Root | undefined, summary: BriefSummary | undefined): Brief {
	if (root === undefined) return briefFailed("failed", "Fallow has not run here yet.");
	switch (root.status.kind) {
		case "no-fallow":
			return briefFailed("no-fallow", "Fallow is not installed on the machine.");
		case "not-repository":
			return briefFailed("not-repository", NO_REPOSITORY);
		case "failed":
			return briefFailed("failed", root.status.message);
		case "idle":
			return briefFailed("failed", "Fallow has not run here yet. Try again in a moment.");
		default:
			break;
	}
	const version = root.status.version;
	const report = summary?.report;
	const contracts = report === undefined ? "none" : report.kind;
	const changes = report?.kind === "delta" ? report.changes : [];
	return {
		run: "ok",
		message:
			contracts === "unsupported"
				? `Fallow ${version} gives no contract delta: it can't tell a contract change from a body edit.`
				: "",
		version,
		verdict: summary?.verdict ?? null,
		changedFiles: summary?.changedFiles ?? 0,
		decisions: [...(summary?.decisions ?? [])],
		contracts,
		changes: changes.slice(0, BRIEF_CHANGES_MAX).map((change) => ({ ...change, consumers: [...change.consumers] })),
	};
}
