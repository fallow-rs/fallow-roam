// The spike's server: the seen list and the ran list, and `exec`, which reaches the machine of a session with
// `reachMachine` and runs a program there with an argument array.
import { arr, defineFacet, type ThingId, type WorkspaceId, withCancel } from "@earendil-works/pi-roam/v1";
import { serveRequestTypes, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { HoldRequest, ProbeKind, Ran, Seen } from "./contract.ts";
import { probePlugin } from "./plugin.ts";

const SeenList = probePlugin.thingValue(ProbeKind, "seen", { version: 1, schema: arr(Seen), empty: [] });
const RanList = probePlugin.thingValue(ProbeKind, "ran", { version: 1, schema: arr(Ran), empty: [] });

export default defineFacet((host, self) => {
	serveRequestTypes(self, [HoldRequest]);
	thingServer(host, ProbeKind, {
		values: [SeenList, RanList],
		implement: ({ thing, self: own }) => {
			const seen = SeenList.at(own, thing);
			const ran = RanList.at(own, thing);
			const things = own.get(Things, {});
			const keep = own.registry(MachineConnections);
			return {
				seen: () => seen.value,
				ran: () => ran.value,
				record: async (call, ctx) => {
					await seen.update((list) => [...list, call], ctx);
					return null;
				},
				exec: async ({ session, machine, folder, argv }, ctx) => {
					const at = await reachMachine(things, keep.value, session as WorkspaceId, machine as ThingId, ctx);
					if (at === undefined) {
						await ran.update(
							(list) => [...list, { argv, exitCode: null, stdout: "", error: "unreachable" }],
							ctx,
						);
						return null;
					}
					const run = withCancel(ctx);
					let stdout = "";
					const result = await at.env.exec(
						argv,
						{
							cwd: folder,
							timeout: 10_000,
							onOutput: (text, _c, info) => {
								if (info.stream === "stdout" && stdout.length < 4096) stdout += text;
							},
						},
						run.context,
					);
					const row = result.ok
						? { argv, exitCode: String(result.value.exitCode), stdout: stdout.trim(), error: null }
						: { argv, exitCode: null, stdout, error: `${result.error.code}: ${result.error.message}` };
					await ran.update((list) => [...list, row], ctx);
					return null;
				},
			};
		},
	});
});
