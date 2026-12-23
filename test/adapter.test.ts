// The Fallow adapter, on real output of harbourline: a Fallow without contract deltas is unsupported; one with them
// (fallow-rs/fallow#7200) gives each changed export with both sides and its consumers; a body-only edit gives no change;
// an export that Fallow cannot tell keeps its reason; bad input is invalid.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
	CHANGES_MAX,
	CONSUMERS_MAX,
	readBrief,
	readBriefSummary,
	readFailure,
	readGuard,
	readVersion,
	readWorkspaces,
} from "../fallow/contract-source.ts";
import { COMMANDS } from "../fallow/runner.ts";

const fixture = (name: string): unknown =>
	JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

describe("readBrief", () => {
	it("says unsupported for Fallow 3.59.1, for a signature change and a body edit alike", () => {
		assert.deepEqual(readBrief(fixture("brief-3.59.1-signature.json")), { kind: "unsupported", version: "3.59.1" });
		assert.deepEqual(readBrief(fixture("brief-3.59.1-body.json")), { kind: "unsupported", version: "3.59.1" });
	});

	it("reads changed, removed and added exports with their sides, line and consumers", () => {
		const report = readBrief(fixture("brief-contract-deltas-mixed.json"));
		assert.equal(report.kind, "delta");
		if (report.kind !== "delta") return;
		assert.equal(report.complete, true);
		const [removed, changed, ...added] = report.changes;
		assert.deepEqual(changed, {
			file: "packages/payments/src/refund.ts",
			export: "quoteRefund",
			before: "function quoteRefund(booking: Booking): Quote",
			after: "function quoteRefund(booking: Booking, legs: readonly LegId[]): Quote",
			line: 7,
			consumers: [
				"apps/api/src/jobs/refund-batch.ts",
				"apps/api/src/routes/refunds.ts",
				"apps/web/src/account/refund-dialog.tsx",
				"packages/payments/src/refund.test.ts",
			],
			status: "changed",
			reason: null,
		});
		assert.deepEqual(removed, {
			file: "packages/ui/src/index.ts",
			export: "money",
			before: "function money(cents: number): string",
			after: null,
			line: 1,
			consumers: ["apps/web/src/account/refund-dialog.tsx", "apps/web/src/cancel/summary.tsx"],
			status: "removed",
			reason: null,
		});
		assert.deepEqual(
			added.map((change) => [change.export, change.status, change.before, change.after]),
			[
				["refundNote", "added", null, "function refundNote(booking: Booking): string"],
				["guess", "added", null, "function guess(n: number)"],
			],
		);
	});

	it("gives no change for a body-only edit", () => {
		const report = readBrief(fixture("brief-contract-deltas-body.json"));
		assert.deepEqual(report.kind === "delta" ? report.changes : undefined, []);
	});

	it("gives no change when no file changed", () => {
		assert.deepEqual(readBrief(fixture("brief-contract-deltas-no-change.json")), {
			kind: "delta",
			version: "3.59.1",
			changes: [],
			complete: true,
		});
	});

	it("says unsupported without the contract deltas, also when no file changed", () => {
		const brief = { kind: "audit-brief", version: "3.59.1", changed_files_count: 0, deltas: {} };
		assert.deepEqual(readBrief(brief), { kind: "unsupported", version: "3.59.1" });
	});

	it("keeps an export that Fallow cannot tell, with its reason", () => {
		const report = readBrief(fixture("brief-contract-deltas-incomplete.json"));
		const [change] = report.kind === "delta" ? report.changes : [];
		assert.deepEqual(
			[change?.export, change?.status, change?.reason, change?.before],
			["RefundDialog", "incomplete", "inferred_return_type", null],
		);
	});

	const delta = (rows: Record<string, unknown[]>) => ({
		kind: "audit-brief",
		version: "3.60.0",
		deltas: { contract_deltas: { changed: [], added: [], removed: [], incomplete: [], ...rows } },
	});

	it("cuts past its bounds and says so, and never drops a removed export for an added one", () => {
		const row = (i: number) => ({ file: `f${i}.ts`, export_name: "x", signature: "x()", consumers: [] });
		const removed = { file: "gone.ts", export_name: "y", old_signature: "y()", consumers: ["use.ts"] };
		const added = Array.from({ length: CHANGES_MAX + 3 }, (_, i) => row(i));
		const report = readBrief(delta({ added, removed: [removed] }));
		assert.equal(report.kind === "delta" ? report.changes.length : 0, CHANGES_MAX);
		assert.equal(report.kind === "delta" ? report.changes[0]?.status : "", "removed");
		assert.equal(report.kind === "delta" ? report.complete : true, false);
		const consumers = Array.from({ length: CONSUMERS_MAX + 1 }, (_, i) => `c${i}.ts`);
		const wide = readBrief(delta({ removed: [{ ...removed, consumers }] }));
		assert.equal(wide.kind === "delta" ? wide.changes[0]?.consumers.length : 0, CONSUMERS_MAX);
		assert.equal(wide.kind === "delta" ? wide.complete : true, false);
	});

	it("refuses output that is no brief, or deltas of an unknown shape", () => {
		assert.equal(readBrief(null).kind, "invalid");
		assert.equal(readBrief({ kind: "guard" }).kind, "invalid");
		assert.equal(readBrief({ kind: "audit-brief", deltas: { contract_deltas: { changed: [] } } }).kind, "invalid");
		assert.equal(readBrief(delta({ changed: [{ file: 1 }] })).kind, "invalid");
		const noSide = { file: "a.ts", export_name: "f", new_signature: "f()", consumers: [] };
		assert.equal(readBrief(delta({ changed: [noSide] })).kind, "invalid", "a changed export needs both sides");
	});
});

describe("consumers that are in the diff too", () => {
	it("counts them, on real output: the change, one consumer and the file that exports it again", () => {
		const report = readBrief(fixture("brief-contract-deltas-in-diff.json"));
		assert.equal(report.kind, "delta");
		if (report.kind !== "delta") return;
		assert.deepEqual(report.changes[0]?.consumers, [
			"apps/api/src/jobs/refund-batch.ts",
			"apps/api/src/routes/refunds.ts",
			"apps/web/src/account/refund-dialog.tsx",
			"packages/payments/src/refund.test.ts",
		]);
	});

	it("counts those of a deleted file", () => {
		const report = readBrief(fixture("brief-contract-deltas-deleted.json"));
		assert.equal(report.kind, "delta");
		if (report.kind !== "delta") return;
		const [removed] = report.changes;
		assert.equal(removed?.status, "removed");
		assert.ok(removed.consumers.includes("apps/api/src/routes/refunds.ts"));
		assert.ok(removed.consumers.includes("packages/payments/src/index.ts"));
	});

	it("refuses a list of an unknown shape", () => {
		const row = { file: "a.ts", export_name: "f", old_signature: "f()", consumers: [], consumers_in_diff: "b.ts" };
		const contract_deltas = { changed: [], added: [], removed: [row], incomplete: [] };
		assert.equal(readBrief({ kind: "audit-brief", deltas: { contract_deltas } }).kind, "invalid");
	});
});

describe("the other readers", () => {
	it("reads the workspaces as sorted paths", () => {
		assert.deepEqual(readWorkspaces(fixture("workspaces.json")), [
			"apps/api",
			"apps/web",
			"packages/fares",
			"packages/manifest",
			"packages/payments",
			"packages/ui",
		]);
		assert.deepEqual(readWorkspaces({}), []);
	});

	it("reads guard output", () => {
		assert.deepEqual(readGuard(fixture("guard.json")), [
			{
				path: "apps/web/src/account/refund-dialog.tsx",
				zone: null,
				allowedZones: [],
				forbiddenCalls: [],
				rules: 0,
				notes: ["No boundary zones, rule packs, or bannedDependencies are configured."],
			},
		]);
		assert.equal(readGuard({ kind: "audit-brief" }), undefined);
	});

	it("reads a brief summary for an agent", () => {
		const summary = readBriefSummary(fixture("brief-3.59.1-signature.json"));
		assert.equal(summary.verdict, "pass");
		assert.equal(summary.changedFiles, 1);
		assert.equal(summary.decisions.length, 1);
		assert.equal(summary.report.kind, "unsupported");
	});

	it("reads the message of a JSON error, and keeps other output as it is", () => {
		const error = { error: true, message: "could not determine changed files", exit_code: 2 };
		assert.equal(readFailure(JSON.stringify(error)), "could not determine changed files");
		assert.equal(readFailure("panic: boom"), "panic: boom");
		assert.equal(readFailure('{"kind":"guard"}'), '{"kind":"guard"}');
	});

	it("reads the version line", () => {
		assert.equal(readVersion("fallow 3.59.1\nverified: yes"), "3.59.1");
		assert.equal(readVersion("something else"), undefined);
	});
});

describe("the commands", () => {
	it("never reads a file name as a flag", () => {
		assert.deepEqual(COMMANDS.guard("fallow", ["--config=evil.json", "src/a.ts"]), [
			"fallow",
			"guard",
			"./--config=evil.json",
			"src/a.ts",
			"--format",
			"json",
			"--quiet",
		]);
	});
});
