// The spike's contract: one configuration kind that agents hold (so its part's gate is installed), and the request
// the gate raises when it parks a call.
import { admin, arr, bool, method, nul, obj, participant, str, union, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { probePlugin } from "./plugin.ts";

/** One call that the gate saw. */
export const Seen = obj({
	tool: str(),
	path: str(),
	session: str(),
	conversation: str(),
	parent: union([str(), nul()]),
	machine: union([str(), nul()]),
	folder: union([str(), nul()]),
	gateMs: str(),
});

/** What the server ran on the machine of a recorded call. */
export const Ran = obj({
	argv: arr(str()),
	exitCode: union([str(), nul()]),
	stdout: str(),
	error: union([str(), nul()]),
});

export const ProbeKind = probePlugin.thing("probe", {
	version: 1,
	make: { atLeast: admin },
	state: { seen: arr(Seen), ran: arr(Ran) },
	methods: {
		record: method(Seen),
		exec: method(obj({ session: str(), machine: str(), folder: str(), argv: arr(str()) })),
	},
	ticks: {
		read: { label: messages.message("read"), gives: ["seen", "ran"], atLeast: viewer },
		log: { label: messages.message("record"), gives: ["read", "record"], atLeast: participant },
		run: { label: messages.message("exec"), for: "people", gives: ["read", "exec"], atLeast: admin },
	},
});

/** Allow this held call? A person in the session answers. */
export const HoldRequest = probePlugin.request("hold", {
	version: 1,
	input: obj({ tool: str(), path: str() }),
	answer: obj({ allow: bool() }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("held"),
	describe: ({ tool, path }) => `${tool} ${path}`,
	waiting: "Waiting for a person",
});
