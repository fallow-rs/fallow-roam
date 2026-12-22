// The spike's gate: a part of the probe kind, installed while the agents hold a probe thing. Its `beforeTool` sees
// every call; for the built-in `edit` and `write` it records the call (name, path, conversation, parent, location) on
// the server, then: a path with "block-me" is blocked with a reason, a path with "hold-me" is parked on a request
// that a person answers, and a path another session recorded first is blocked as a crossing (an in-memory lookup in
// the held reference's live state).
import { contribute, defineFacet, type JsonValue, type RequestId, withTicks } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	hook,
	RequestSettled,
	raiseAsAgents,
	ToolTask,
	WorkerRuntime,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { type HeldThing, SessionHarness, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { HoldRequest, ProbeKind } from "./contract.ts";
import { probePlugin } from "./plugin.ts";

const FILE_TOOLS = new Set(["edit", "write"]);
const RECORDED = probePlugin.id("recorded");
const ASKED = probePlugin.id("asked");

export default defineFacet((host) => {
	contribute(host, probePlugin.id("gate"), (self) => {
		const session = self.registry(WorkerRuntime).value.session;
		const harness = self.registry(SessionHarness);
		thingHarness(self, ProbeKind, (things) => {
			if (things.length === 0) return {};
			return { hooks: [gate(session, things, () => harness.value)] };
		});
	});
});

function gate(
	session: string,
	things: readonly HeldThing<typeof ProbeKind>[],
	open: () => { location: (key: ConversationKey, ctx: never) => Promise<unknown> } | undefined,
) {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			if (!FILE_TOOLS.has(call.name)) return undefined;
			const path = typeof call.arguments.path === "string" ? call.arguments.path : "";
			const held = things.at(-1)!;
			const started = performance.now();
			const others = (withTicks(held.ref, "read")?.seen.value ?? []).filter(
				(row) => row.path === path && row.session !== session,
			);
			const gateMs = (performance.now() - started).toFixed(3);
			if ((await api.memo<boolean>(RECORDED, context)) !== true) {
				const where = (await open()?.location(
					api.conversationId as unknown as ConversationKey,
					context as never,
				)) as { machine: string; folder: string } | undefined;
				const record = withTicks(held.ref, "log");
				if (record !== undefined)
					await chord(
						(ctx) =>
							record.record(
								{
									tool: call.name,
									path,
									session,
									conversation: String(api.conversationId),
									parent: call.parent?.callId ?? null,
									machine: where?.machine ?? null,
									folder: where?.folder ?? null,
									gateMs,
								},
								ctx,
							),
						context,
					);
				await api.memo<boolean>(RECORDED, true, context);
			}
			if (path.includes("block-me")) return { block: `probe: blocked ${call.name} ${path}` };
			if (others.length > 0) return { block: `probe: crossing on ${path}, seen in session ${others[0]!.session}` };
			if (!path.includes("hold-me")) return undefined;
			const asked = await api.memo<RequestId>(ASKED, context);
			const settled = asked === undefined ? undefined : await api.readSignal(RequestSettled, asked, context);
			if (settled?.kind === "value")
				return settled.value.status === "resolved" && isAllow(settled.value.result)
					? undefined
					: { block: "probe: a person said no" };
			const gated = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
			const receipt = await raiseAsAgents(
				HoldRequest,
				{ input: { tool: call.name, path }, why: "probe" },
				withRequestInvocation(gated, context),
			);
			if (asked === undefined) await api.memo<RequestId>(ASKED, receipt.request, context);
			return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
		},
	});
}

function isAllow(result: JsonValue | undefined): boolean {
	return typeof result === "object" && result !== null && "allow" in result && result.allow === true;
}
