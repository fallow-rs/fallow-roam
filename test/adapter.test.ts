// The Fallow adapter: Fallow 3.59 briefs give no contract delta (unsupported); the provisional contract delta gives
// the changed export with both sides and its consumers; a body-only edit gives no change; bad input is invalid.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
	CHANGES_MAX,
	readBrief,
	readBriefSummary,
	readGuard,
	readVersion,
	readWorkspaces,
} from "../fallow/contract-source.ts";

const fixture = (name: string): unknown =>
	JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

describe("readBrief", () => {
	it("says unsupported for Fallow 3.59.1, for a signature change and a body edit alike", () => {
		assert.deepEqual(readBrief(fixture("brief-3.59.1-signature.json")), { kind: "unsupported", version: "3.59.1" });
		assert.deepEqual(readBrief(fixture("brief-3.59.1-body.json")), { kind: "unsupported", version: "3.59.1" });
	});

	it("reads the changed export, both sides, the line and the consumers from a contract delta", () => {
		const report = readBrief(fixture("brief-contract-delta.provisional.json"));
		assert.equal(report.kind, "delta");
		if (report.kind !== "delta") return;
		assert.equal(report.complete, true);
		assert.deepEqual(report.changes, [
			{
				file: "packages/payments/src/refund.ts",
				export: "quoteRefund",
				before: "quoteRefund(booking: Booking): Quote",
				after: "quoteRefund(booking: Booking, legs: readonly LegId[]): Quote",
				line: 7,
				consumers: [
					"apps/api/src/jobs/refund-batch.ts",
					"apps/api/src/routes/refunds.ts",
					"apps/web/src/account/refund-dialog.tsx",
					"packages/payments/src/index.ts",
				],
				status: "changed",
			},
		]);
	});

	it("gives no change for a body-only edit", () => {
		const report = readBrief(fixture("brief-contract-delta-body.provisional.json"));
		assert.deepEqual(report.kind === "delta" ? report.changes : undefined, []);
	});

	it("marks a change without both sides as incomplete", () => {
		const report = readBrief({
			kind: "audit-brief",
			version: "4.0.0",
			contract_delta: {
				complete: false,
				exports: [{ file: "a.ts", export: "f", status: "changed", after: "f(x)" }],
			},
		});
		assert.equal(report.kind === "delta" ? report.changes[0]?.status : undefined, "incomplete");
		assert.equal(report.kind === "delta" ? report.complete : undefined, false);
	});

	it("cuts a delta past its bound and says it is not complete", () => {
		const exports = Array.from({ length: CHANGES_MAX + 3 }, (_, i) => ({
			file: `f${i}.ts`,
			export: "x",
			status: "removed",
			before: "x()",
			consumers: [],
		}));
		const report = readBrief({ kind: "audit-brief", version: "4.0.0", contract_delta: { complete: true, exports } });
		assert.equal(report.kind === "delta" ? report.changes.length : 0, CHANGES_MAX);
		assert.equal(report.kind === "delta" ? report.complete : true, false);
	});

	it("refuses output that is no brief, or a delta of an unknown shape", () => {
		assert.equal(readBrief(null).kind, "invalid");
		assert.equal(readBrief({ kind: "guard" }).kind, "invalid");
		assert.equal(readBrief({ kind: "audit-brief", contract_delta: { changed: [] } }).kind, "invalid");
		assert.equal(readBrief({ kind: "audit-brief", contract_delta: { exports: [{ file: 1 }] } }).kind, "invalid");
	});
});

describe("the other readers", () => {
	it("reads the workspaces as sorted paths", () => {
		assert.deepEqual(readWorkspaces(fixture("workspaces-3.59.1.json")), [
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
		assert.deepEqual(readGuard(fixture("guard-3.59.1.json")), [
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

	it("reads the version line", () => {
		assert.equal(readVersion("fallow 3.59.1\nverified: yes"), "3.59.1");
		assert.equal(readVersion("something else"), undefined);
	});
});
