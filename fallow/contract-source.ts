// The one adapter between Fallow's JSON and the plugin. Every Fallow output the plugin reads goes through this file,
// and nothing else in the plugin knows a Fallow field name. The plugin works on the small internal shape
// `ContractChange`.
//
// The source of a contract change is the review brief (`fallow audit --base <ref> --brief --format json`). Fallow
// 3.59 gives no contract delta: a body edit and a signature change give the same brief (docs/spikes.md, (d)). Then
// `readBrief` answers `unsupported`, and the plugin raises no crossing for an edit of a shared file.
//
// The contract delta comes from the Fallow branch `feat/internal-contract-delta`. Its JSON fields were not published
// when this adapter was written. `readDelta` reads the provisional shape below. When the branch lands, change
// `readDelta` and the fixture `test/fixtures/brief-contract-delta.provisional.json`, and nothing else.
//
//   "contract_delta": {
//     "complete": true,
//     "exports": [
//       { "file": "packages/payments/src/refund.ts", "export": "quoteRefund", "status": "changed",
//         "before": "quoteRefund(booking: Booking): Quote", "after": "quoteRefund(booking: Booking, legs: LegId[]): Quote",
//         "line": 7, "consumers": [{ "file": "apps/web/src/account/refund-dialog.tsx", "line": 6 }] }
//     ]
//   }

/** How an export changed. `incomplete`: Fallow could not tell the full shape, so a reader must check by hand. */
export type ContractStatus = "changed" | "added" | "removed" | "incomplete";

/** One export whose contract changed, as the plugin uses it. Paths are relative to the repository root, with `/`. */
export type ContractChange = {
	readonly file: string;
	readonly export: string;
	readonly before: string | null;
	readonly after: string | null;
	readonly line: number | null;
	readonly consumers: readonly string[];
	readonly status: ContractStatus;
};

/** What one brief gave. */
export type ContractReport =
	| {
			readonly kind: "delta";
			readonly version: string;
			readonly changes: readonly ContractChange[];
			/** False when Fallow said that the delta is not complete (some types were not resolved). */
			readonly complete: boolean;
	  }
	| { readonly kind: "unsupported"; readonly version: string }
	| { readonly kind: "invalid"; readonly reason: string };

/** The most changes one brief may give the plugin. More are cut, and the report says so through `complete: false`. */
export const CHANGES_MAX = 500;

/** The most consumers one change keeps. */
export const CONSUMERS_MAX = 200;

/** Reads a review brief (the parsed JSON of `fallow audit --brief --format json`). */
export function readBrief(json: unknown): ContractReport {
	if (!isRecord(json)) return { kind: "invalid", reason: "the brief is not a JSON object" };
	if (json.kind !== "audit-brief")
		return { kind: "invalid", reason: `the output is ${describe(json.kind)}, not a brief` };
	const version = typeof json.version === "string" ? json.version : "unknown";
	if (!("contract_delta" in json)) return { kind: "unsupported", version };
	const delta = readDelta(json.contract_delta);
	if (delta === undefined) return { kind: "invalid", reason: "the contract delta has an unknown shape" };
	return { kind: "delta", version, ...delta };
}

/** Reads the provisional contract delta (see the file's head). */
function readDelta(value: unknown): { changes: ContractChange[]; complete: boolean } | undefined {
	if (!isRecord(value) || !Array.isArray(value.exports)) return undefined;
	let complete = value.complete !== false;
	const changes: ContractChange[] = [];
	for (const row of value.exports) {
		const change = readChange(row);
		if (change === undefined) return undefined;
		if (changes.length === CHANGES_MAX) {
			complete = false;
			break;
		}
		changes.push(change);
	}
	return { changes, complete };
}

function readChange(row: unknown): ContractChange | undefined {
	if (!isRecord(row) || typeof row.file !== "string" || typeof row.export !== "string") return undefined;
	const status = readStatus(row.status);
	if (status === undefined) return undefined;
	const before = typeof row.before === "string" ? row.before : null;
	const after = typeof row.after === "string" ? row.after : null;
	// A change with no shape on a side that must have one is incomplete: the plugin can't show both sides.
	const shaped =
		status === "changed" ? before !== null && after !== null : status === "added" ? after !== null : before !== null;
	const consumers = Array.isArray(row.consumers)
		? row.consumers.flatMap((one) => {
				const file =
					typeof one === "string" ? one : isRecord(one) && typeof one.file === "string" ? one.file : undefined;
				return file === undefined ? [] : [normal(file)];
			})
		: [];
	return {
		file: normal(row.file),
		export: row.export,
		before,
		after,
		line: typeof row.line === "number" && Number.isInteger(row.line) && row.line > 0 ? row.line : null,
		consumers: [...new Set(consumers)].sort().slice(0, CONSUMERS_MAX),
		status: shaped ? status : "incomplete",
	};
}

function readStatus(value: unknown): ContractStatus | undefined {
	return value === "changed" || value === "added" || value === "removed" || value === "incomplete" ? value : undefined;
}

/** The workspaces of a project (`fallow workspaces --format json`): each path relative to the root. */
export function readWorkspaces(json: unknown): readonly string[] {
	if (!isRecord(json) || !Array.isArray(json.workspaces)) return [];
	const paths = json.workspaces.flatMap((row) =>
		isRecord(row) && typeof row.path === "string" && row.path !== "" ? [normal(row.path)] : [],
	);
	return [...new Set(paths)].sort();
}

/** One file's rules before an edit (`fallow guard <files> --format json`), in a few short lines. */
export type GuardFile = {
	readonly path: string;
	readonly zone: string | null;
	readonly allowedZones: readonly string[];
	readonly forbiddenCalls: readonly string[];
	readonly rules: number;
	readonly notes: readonly string[];
};

/** Reads `fallow guard --format json`. */
export function readGuard(json: unknown): readonly GuardFile[] | undefined {
	if (!isRecord(json) || json.kind !== "guard" || !Array.isArray(json.files)) return undefined;
	return json.files.flatMap((row) => {
		if (!isRecord(row) || typeof row.path !== "string") return [];
		const boundary = isRecord(row.boundary) ? row.boundary : {};
		return [
			{
				path: normal(row.path),
				zone: typeof row.zone === "string" ? row.zone : null,
				allowedZones: strings(boundary.allowed_zones),
				forbiddenCalls: strings(boundary.forbidden_calls),
				rules: Array.isArray(row.policy_rules) ? row.policy_rules.length : 0,
				notes: strings(row.notes).slice(0, 5),
			},
		];
	});
}

/** A short summary of a brief for an agent: the verdict, the counts and the contract changes. */
export type BriefSummary = {
	readonly verdict: string;
	readonly changedFiles: number;
	readonly decisions: readonly string[];
	readonly report: ContractReport;
};

/** Reads the parts of a brief that an agent needs. */
export function readBriefSummary(json: unknown): BriefSummary {
	const report = readBrief(json);
	if (!isRecord(json)) return { verdict: "unknown", changedFiles: 0, decisions: [], report };
	const decisions =
		isRecord(json.decisions) && Array.isArray(json.decisions.decisions) ? json.decisions.decisions : [];
	return {
		verdict: typeof json.verdict === "string" ? json.verdict : "unknown",
		changedFiles: typeof json.changed_files_count === "number" ? json.changed_files_count : 0,
		decisions: decisions
			.flatMap((row) => (isRecord(row) && typeof row.question === "string" ? [row.question] : []))
			.slice(0, 10),
		report,
	};
}

/** A Fallow version line (`fallow 3.59.1`, and maybe more lines) as `3.59.1`. */
export function readVersion(text: string): string | undefined {
	return /^fallow (\d+\.\d+\.\d+\S*)/m.exec(text)?.[1];
}

function strings(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : [];
}

function normal(path: string): string {
	return path.replaceAll("\\", "/").replace(/^\.\//, "");
}

function describe(value: unknown): string {
	return typeof value === "string" ? `"${value.slice(0, 40)}"` : typeof value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
