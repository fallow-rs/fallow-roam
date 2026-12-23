// The one adapter between Fallow's JSON and the plugin. Every Fallow output the plugin reads goes through this file,
// and nothing else in the plugin knows a Fallow field name. The plugin works on the small internal shape
// `ContractChange`.
//
// The source of a contract change is the review brief (`fallow audit --base <ref> --brief --format json`), in
// `deltas.contract_deltas`: four arrays, `changed`, `added`, `removed` and `incomplete` (fallow-rs/fallow#7200). The field
// is always there when the brief has a base. A Fallow without it can't tell a body edit from a signature change
// (docs/spikes.md, (d)): `readBrief` then answers `unsupported`, and the plugin raises no crossing. The field decides,
// never the version number.

import { cutPair } from "../model/cut.ts";

/** How an export changed. `incomplete`: Fallow cannot tell whether the contract changed; it never holds an edit. */
export type ContractStatus = "changed" | "added" | "removed" | "incomplete";

/** One export whose contract changed, as the plugin uses it. Paths are relative to the repository root, with `/`. */
export type ContractChange = {
	readonly file: string;
	readonly export: string;
	readonly before: string | null;
	readonly after: string | null;
	readonly line: number | null;
	/** All of them: Fallow gives those that the diff holds too in a list of their own. */
	readonly consumers: readonly string[];
	readonly status: ContractStatus;
	/** Why Fallow cannot tell (`incomplete`), as Fallow names it; else `null`. */
	readonly reason: string | null;
};

/** What one brief gave. */
export type ContractReport =
	| {
			readonly kind: "delta";
			readonly version: string;
			readonly changes: readonly ContractChange[];
			/** False when the plugin cut the delta at one of its bounds. */
			readonly complete: boolean;
	  }
	| { readonly kind: "unsupported"; readonly version: string }
	| { readonly kind: "invalid"; readonly reason: string };

/** The most changes one brief may give the plugin. More are cut, and the report says so through `complete: false`. */
export const CHANGES_MAX = 500;

/** The most consumers one change keeps. Fallow gives all of them. */
export const CONSUMERS_MAX = 2_000;

/** The longest signature the plugin keeps. A longer one keeps the part that changed. */
export const SIGNATURE_MAX = 2_000;

/** Reads a review brief (the parsed JSON of `fallow audit --brief --format json`). */
export function readBrief(json: unknown): ContractReport {
	if (!isRecord(json)) return { kind: "invalid", reason: "the brief is not a JSON object" };
	if (json.kind !== "audit-brief")
		return { kind: "invalid", reason: `the output is ${describe(json.kind)}, not a brief` };
	const version = typeof json.version === "string" ? json.version : "unknown";
	const deltas = isRecord(json.deltas) ? json.deltas.contract_deltas : undefined;
	if (deltas === undefined || deltas === null) return { kind: "unsupported", version };
	const read = readDeltas(deltas);
	if (read === undefined) return { kind: "invalid", reason: "the contract deltas have an unknown shape" };
	return { kind: "delta", version, ...read };
}

/** The arrays of the contract deltas, those that can hold an edit first: a cut never drops them for the others. */
const STATUSES = ["removed", "changed", "incomplete", "added"] as const;

function readDeltas(value: unknown): { changes: ContractChange[]; complete: boolean } | undefined {
	if (!isRecord(value)) return undefined;
	const changes: ContractChange[] = [];
	let complete = true;
	for (const status of STATUSES) {
		const rows = value[status];
		if (!Array.isArray(rows)) return undefined;
		for (const row of rows) {
			const read = readChange(row, status);
			if (read === undefined) return undefined;
			if (read.cut) complete = false;
			if (changes.length === CHANGES_MAX) return { changes, complete: false };
			changes.push(read.change);
		}
	}
	return { changes, complete };
}

function readChange(row: unknown, status: ContractStatus): { change: ContractChange; cut: boolean } | undefined {
	if (!isRecord(row) || typeof row.file !== "string" || typeof row.export_name !== "string") return undefined;
	if (!Array.isArray(row.consumers)) return undefined;
	// Fallow leaves `consumers_in_diff` out when it is empty.
	const inDiff = row.consumers_in_diff ?? [];
	if (!Array.isArray(inDiff)) return undefined;
	const { before, after } = cutPair(
		{ before: textOf(row.old_signature), after: textOf(status === "changed" ? row.new_signature : row.signature) },
		SIGNATURE_MAX,
	);
	// A change that must show a side and has none is no shape this adapter knows.
	if ((status === "changed" || status === "removed") && before === null) return undefined;
	if ((status === "changed" || status === "added") && after === null) return undefined;
	const consumers = [...new Set([...strings(row.consumers), ...strings(inDiff)].map(normal))].sort();
	return {
		change: {
			file: normal(row.file),
			export: row.export_name,
			before,
			after,
			line: typeof row.line === "number" && Number.isInteger(row.line) && row.line > 0 ? row.line : null,
			consumers: consumers.slice(0, CONSUMERS_MAX),
			status,
			reason: status === "incomplete" && typeof row.reason === "string" ? row.reason : null,
		},
		cut: consumers.length > CONSUMERS_MAX,
	};
}

const textOf = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** The workspaces of a project (`fallow project workspaces --format json`): each path relative to the root. */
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

/** The reason of a failed command: the message of Fallow's JSON error, or `output` as it is. */
export function readFailure(output: string): string {
	try {
		const json: unknown = JSON.parse(output);
		return isRecord(json) && json.error === true && typeof json.message === "string" ? json.message : output;
	} catch {
		return output;
	}
}
