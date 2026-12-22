// The server: the Commons' store (a value per thing), the board and the index made from it, and one engine per thing
// that runs Fallow on the sessions' machine. The engine has one queue per repository root (1.5 s debounce, one run at
// a time), runs each command as an argument array with a bound on its output, and follows the questions it asks the
// owners of changes. Nothing outlives the engine: its timers and follows end with it.

import { randomUUID } from "node:crypto";
import {
	arr,
	BACKGROUND_CONTEXT,
	type Ctx,
	defineFacet,
	type FacetHost,
	type IdOf,
	invalid,
	method,
	obj,
	type PersonId,
	type PiRoamPrincipal,
	type RequestId,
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
	AskRequest,
	BoardKind,
	type Brief,
	Brief as BriefSchema,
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
	type ContractReport,
	filesToScope,
	readBrief,
	readBriefSummary,
	readGuard,
	readVersion,
	readWorkspaces,
	withScoped,
} from "./fallow/contract-source.ts";
import { RootQueue } from "./fallow/queue.ts";
import {
	BRIEF_LIMIT,
	COMMANDS,
	isBase,
	RUN_TIMEOUT_MS,
	type RunResult,
	run,
	runScoped,
	SMALL_LIMIT,
	SMALL_TIMEOUT_MS,
} from "./fallow/runner.ts";
import { messages } from "./messages.ts";
import { boardOf, indexOf } from "./model/board.ts";
import { repositoryId } from "./model/keys.ts";
import { repoPath, rootKey } from "./model/paths.ts";
import { DEFAULT_SETTINGS, EMPTY_STORE, type Root, Settings, Store } from "./model/schemas.ts";
import {
	claim,
	crossingEvent,
	ensureCrossing,
	forget,
	forgetPrivate,
	markTold,
	newRoot,
	type RunOutcome,
	ran,
	repositoryKey,
	type SessionInfo,
	salted,
	started,
} from "./model/store.ts";
import { commonsPlugin } from "./plugin.ts";

type BoardId = IdOf<typeof BoardKind>;

/** A folder's work tree root, and the git folder that all work trees of its repository share. */
type Repository = { readonly root: string; readonly repository: string };

/** The settings of each Commons. */
export const SettingsValue = commonsPlugin.thingValue(BoardKind, "settings", {
	version: 1,
	schema: Settings,
	empty: DEFAULT_SETTINGS,
});

/** The sessions, roots and crossings of each Commons. */
export const StoreValue = commonsPlugin.thingValue(BoardKind, "store", {
	version: 1,
	schema: Store,
	empty: EMPTY_STORE,
});

/** How long a brief tool waits for the run it asked for. */
const BRIEF_WAIT_MS = 60_000;

/** The most folders whose root the engine keeps in memory. */
const ROOTS_CACHED = 500;

/** The most contract changes the brief tool gives an agent. */
const BRIEF_CHANGES_MAX = 50;

const SessionCall = { session: str() };

/** One engine per Commons thing: the runs, the queue and the follows of its questions. */
export const Engine = commonsPlugin.local("engine", {
	version: 1,
	params: { thing: str() },
	members: {
		visit: method(obj({ ...SessionCall, where: Where }), Place),
		claim: method(obj({ ...SessionCall, report: Report })),
		cross: method(obj({ ...SessionCall, cross: Cross }), Crossed),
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
	if (!isBase(base))
		throw invalid("args", "fallow.commons: the base is not a branch or ref", {
			message: messages.message("baseRefused"),
		});
}

/** The most changed files whose consumers one run completes with a brief of their own. */
const SCOPED_MAX = 8;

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
		/** The questions followed, by request: how to stop following. */
		const following = new Map<string, () => void>();
		/** The sessions followed (name, Private, archived), by session: how to stop following. */
		const sessions = new Map<string, () => void>();
		let live: Ctx<PiRoamPrincipal> | undefined;
		const queue = new RootQueue((key) => runRoot(key));
		const runtime = own.registry(ServerRuntime);
		let held = false;

		/** Asks for a run of root `key`, and holds this engine until it ended. */
		function askRun(key: string): void {
			queue.request(key);
			if (!held) hold();
		}

		/**
		 * Holds this engine until no run waits or goes on. An engine lives only while someone holds it: without this, the
		 * run would go when the session's worker stops and no board is open.
		 */
		function hold(): void {
			held = true;
			void runtime.value.host
				.root(async (ctx) => {
					await ctx.get(Engine, { thing });
					await queue.idle();
				}, BACKGROUND_CONTEXT)
				.then(
					() => {
						held = false;
						// Asked for right after the last run ended.
						if (queue.waits) hold();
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
			followSessions(store.value.value);
			// A run that an engine before this one did not finish.
			for (const [key, root] of Object.entries(store.value.value.roots))
				if (root.dirtySince !== null || root.runningSince !== null) askRun(key);
			try {
				await untilAborted(ctx);
			} catch {
				// The engine ends.
			} finally {
				live = undefined;
				queue.close();
				for (const stop of [...following.values(), ...sessions.values()]) stop();
				following.clear();
				sessions.clear();
				for (const key of [...waiters.keys()]) wake(key);
			}
		});
		own.on(store.value, ({ value }) => {
			followAsks(value);
			followSessions(value);
		});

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
					await store.update((current) => started(current, key, startedAt), ctx);
					let outcome: RunOutcome;
					try {
						outcome = await analyse(via, root, settings.value.value.base, key, ctx);
					} catch (error) {
						if (ctx.abortSignal?.aborted === true) return;
						outcome = failed(error instanceof Error ? error.message : String(error), "");
					}
					await store.update((current) => ran(current, key, outcome, startedAt, Date.now()), ctx);
				});
			} finally {
				wake(key);
			}
		}

		/** Fallow on the root: its version, its workspaces and the brief against `base`. */
		async function analyse(
			via: string,
			root: Root,
			base: string,
			key: string,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<RunOutcome> {
			const at = await machineOf(via, root.machine, ctx);
			if (at === undefined) return failed(UNREACHABLE, "");
			const small = { cwd: root.root, limit: SMALL_LIMIT, timeout: SMALL_TIMEOUT_MS };
			const version = await run(at.env, COMMANDS.version(), small, ctx);
			if (version.kind !== "ok") return failureOf(version);
			const installed = readVersion(version.stdout) ?? "unknown";
			const workspaces = await run(at.env, COMMANDS.workspaces(), small, ctx);
			const packages = workspaces.kind === "ok" ? readWorkspaces(parsed(workspaces.stdout)) : [];
			const brief = await run(
				at.env,
				COMMANDS.brief(base),
				{ cwd: root.root, limit: BRIEF_LIMIT, timeout: RUN_TIMEOUT_MS },
				ctx,
			);
			if (brief.kind !== "ok") return { ...failureOf(brief), packages };
			const json = parsed(brief.stdout);
			if (json === undefined) return { ...failed("Fallow gave output that is not JSON.", ""), packages };
			const first = readBriefSummary(json);
			const report = await completed(first, at, root.root, base, key, ctx);
			briefs.set(key, { ...first, report });
			if (report.kind === "unsupported")
				return {
					kind: "status",
					status: { kind: "unsupported", version: report.version === "unknown" ? installed : report.version },
					packages,
				};
			if (report.kind === "invalid") return { ...failed(`Fallow's brief: ${report.reason}.`, ""), packages };
			return {
				kind: "delta",
				version: report.version,
				complete: report.complete,
				changes: report.changes,
				packages,
			};
		}

		/** The report of `summary` with its consumer lists complete: one brief more for each changed file that needs it. */
		async function completed(
			summary: BriefSummary,
			at: MachineHost,
			root: string,
			base: string,
			key: string,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<ContractReport> {
			// Only a change in a file that a session claims has a maker, so only that one can cross.
			const claimed = new Set(
				Object.values(store.value.value.sessions).flatMap((row) =>
					row.root === key ? Object.keys(row.files) : [],
				),
			);
			const files = filesToScope(summary, claimed);
			let report = summary.report;
			for (const file of files.slice(0, SCOPED_MAX)) {
				const result = await runScoped(
					at.env,
					base,
					file,
					{ cwd: root, limit: BRIEF_LIMIT, timeout: RUN_TIMEOUT_MS },
					ctx,
				);
				const scoped: ContractReport =
					result.kind === "ok"
						? readBrief(parsed(result.stdout))
						: { kind: "invalid", reason: "the brief for one file failed" };
				report = withScoped(report, file, scoped);
			}
			return files.length > SCOPED_MAX && report.kind === "delta" ? { ...report, complete: false } : report;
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
			const ended = new AbortController();
			const watching = withAbortSignal(ended.signal, ctx);
			let release = () => {};
			sessions.set(session, () => {
				ended.abort();
				release();
			});
			const workspace = session as WorkspaceId;
			const gone = async () => {
				const [row] = await things.archivedOf({ workspaces: [workspace] }, ctx);
				if (row === undefined || row.archived) await store.update((current) => forget(current, session), ctx);
			};
			const read = async (info: { name: string; present: boolean; private?: boolean }) => {
				const hidden = info.present ? info.private === true : true;
				await store.update((current) => {
					const row = current.sessions[session];
					if (row === undefined || (row.name === info.name && row.private === hidden)) return current;
					if (hidden && !settings.value.value.privateSessions) return forget(current, session);
					return {
						...current,
						sessions: { ...current.sessions, [session]: { ...row, name: info.name, private: hidden } },
					};
				}, ctx);
			};
			void (async () => {
				const ref = await ctx.get(Workspace, { workspace });
				release = () => ref.release();
				if (ended.signal.aborted) return release();
				const state = await ref.state.watch(watching);
				state.start(async (call) => {
					if (call.kind === "value" && call.value.kind !== "live" && call.value.kind !== "loading") await gone();
				});
				const info = await ref.info.watch(watching);
				info.start(async (call) => {
					if (call.kind === "value") await read(call.value);
				});
				await read(info.value);
			})().catch(async () => {
				if (ended.signal.aborted || ctx.abortSignal?.aborted === true) return;
				// Not there to follow: gone, or followed again at the next change of the store.
				sessions.delete(session);
				await gone().catch(() => {});
			});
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
				const by = outcome.answers?.[0]?.name ?? "the owner";
				await store.update(
					(current) =>
						crossingEvent(
							current,
							crossing,
							reply === undefined ? { kind: "released" } : { kind: "reply", reply, by, at },
						),
					ctx,
				);
			};
			void (async () => {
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
					if (call.kind === "value") await settle(call.value);
				});
				await settle(watch.value);
			})().catch(() => {
				following.delete(request);
			});
		}

		return {
			visit: async ({ session, where }, ctx) => {
				const at = await machineOf(session, where.machine, ctx);
				const found = at === undefined ? undefined : await repositoryOf(at, where.machine, where.folder, ctx);
				if (found === undefined || found === null) return null;
				vias.set(await knowRoot(where.machine, found, ctx), session);
				return {
					machine: where.machine,
					root: found.root,
					repository: repositoryId(
						store.value.value.salt,
						repositoryKey({ machine: where.machine, repository: found.repository }),
					),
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
							at: Date.now(),
						}),
					ctx,
				);
				askRun(key);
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
				let found: string | undefined;
				await store.update((current) => {
					const made = ensureCrossing(
						current,
						{ changer: cross.changer, consumer: info, file: cross.file, change: cross.change },
						at,
					);
					found = made.row?.id;
					return made.store;
				}, ctx);
				const crossing = found;
				if (crossing === undefined) return null;
				const event = cross.event;
				const conversation = cross.conversation;
				if (event.kind === "hold")
					await store.update(
						(current) => crossingEvent(current, crossing, { kind: "hold", conversation, request: event.request }),
						ctx,
					);
				else if (event.kind === "tell")
					await store.update((current) => crossingEvent(current, crossing, { kind: "tell" }, conversation), ctx);
				else if (event.kind === "released")
					await store.update(
						(current) => crossingEvent(current, crossing, { kind: "released" }, conversation),
						ctx,
					);
				else if (event.kind === "told")
					await store.update((current) => markTold(current, crossing, conversation), ctx);
				else if (event.choice !== "ask")
					await store.update(
						(current) =>
							crossingEvent(
								current,
								crossing,
								{ kind: "answer", choice: event.choice, by: event.by, at },
								conversation,
							),
						ctx,
					);
				else await ask(crossing, session, conversation, event.by, at, ctx);
				const state = store.value.value.crossings[crossing]?.state.kind;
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
				const result = await exclusive(rootKey(where.machine, root), () =>
					run(at.env, COMMANDS.guard(paths), { cwd: root, limit: SMALL_LIMIT, timeout: RUN_TIMEOUT_MS }, ctx),
				);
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
				return {
					run: "ok",
					message: read.length === 0 ? "No rules for these files." : "",
					files: read.map((file) => ({
						...file,
						allowedZones: [...file.allowedZones],
						forbiddenCalls: [...file.forbiddenCalls],
						notes: [...file.notes],
					})),
				};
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
		 * Asks the owner of the change of crossing `crossing`, in their session. The crossing is `asked` at once, with no
		 * request yet; the question is raised after, so the held call's hook never waits for it. Only a held crossing is
		 * asked: a repeated answer does nothing.
		 */
		async function ask(
			crossing: string,
			session: string,
			conversation: string,
			by: string,
			at: number,
			ctx: Ctx<PiRoamPrincipal>,
		) {
			const row = store.value.value.crossings[crossing];
			// The hold may not have reached the server (its report is bounded): the answer holds it first.
			if (row?.state.kind === "open")
				await store.update(
					(current) => crossingEvent(current, crossing, { kind: "hold", conversation, request: "" }),
					ctx,
				);
			else if (row?.state.kind !== "held") return;
			const person = store.value.value.sessions[row.changer]?.person ?? null;
			await store.update(
				(current) =>
					crossingEvent(current, crossing, {
						kind: "answer",
						choice: "ask",
						by,
						at,
						asked: { person: person?.name ?? "", request: "" },
					}),
				ctx,
			);
			const engine = live;
			if (engine === undefined) return;
			void raiseQuestion(crossing, session, engine).catch(async () => {
				await store.update((current) => crossingEvent(current, crossing, { kind: "released" }), engine);
			});
		}

		async function raiseQuestion(crossing: string, session: string, ctx: Ctx<PiRoamPrincipal>) {
			const value = store.value.value;
			const row = value.crossings[crossing];
			if (row === undefined) return;
			const owner = value.sessions[row.changer];
			const consumer = value.sessions[session];
			const person = owner?.person ?? null;
			const hidden = consumer?.private === true;
			const raised = await raiseAsServer(
				things,
				AskRequest,
				{
					workspace: row.changer as WorkspaceId,
					input: {
						consumer: {
							letter: consumer?.letter ?? "?",
							name: hidden ? "a private session" : (consumer?.name ?? "a session"),
							person: hidden ? null : (consumer?.person?.name ?? null),
						},
						file: hidden ? "a file" : row.file,
						export: row.export,
						before: row.before,
						after: row.after,
					},
					why: "Another session is about to edit a file that uses your change.",
					by: { kind: "thing", thing: id as ThingId },
					...(person === null ? {} : { to: [person.person as PersonId] }),
				},
				ctx,
			);
			await store.update((current) => {
				const now = current.crossings[crossing];
				if (now?.state.kind !== "asked" || now.state.request !== "") return current;
				return {
					...current,
					crossings: {
						...current.crossings,
						[crossing]: { ...now, state: { ...now.state, request: raised.request } },
					},
				};
			}, ctx);
		}
	});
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

function failed(message: string, output: string): Extract<RunOutcome, { kind: "status" }> {
	return { kind: "status", status: { kind: "failed", message, output } };
}

/** A command that did not end well, as a run's outcome. */
function failureOf(result: Exclude<RunResult, { kind: "ok" }>): Extract<RunOutcome, { kind: "status" }> {
	switch (result.kind) {
		case "not-installed":
			return { kind: "status", status: { kind: "no-fallow" } };
		case "failed":
			return failed(`Fallow stopped with exit code ${result.exitCode}.`, result.stderr);
		case "timeout":
			return failed(`Fallow took longer than ${Math.round(RUN_TIMEOUT_MS / 1000)} s.`, "");
		case "too-large":
			return failed(`Fallow's output is larger than ${Math.round(result.limit / 1024 / 1024)} MiB.`, "");
		case "error":
			return failed(result.message, "");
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
