// The root queue: a run starts 1.5 s after the last request, one run at a time per root, a request during a run gives
// one more run after it, roots run apart, and close stops every timer.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Clock, DEBOUNCE_MS, MAX_WAIT_MS, RootQueue } from "../fallow/queue.ts";

/** A clock the test moves by hand. */
function manual() {
	let now = 0;
	let timers: { at: number; fn: () => void; id: number }[] = [];
	let next = 0;
	const clock: Clock = {
		now: () => now,
		set: (fn, ms) => {
			const id = next++;
			timers.push({ at: now + ms, fn, id });
			return id;
		},
		clear: (handle) => {
			timers = timers.filter((one) => one.id !== handle);
		},
	};
	return {
		clock,
		advance(ms: number) {
			now += ms;
			const due = timers.filter((one) => one.at <= now);
			timers = timers.filter((one) => one.at > now);
			for (const one of due) one.fn();
		},
		pending: () => timers.length,
	};
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("RootQueue", () => {
	it("starts one run 1.5 s after the last request", async () => {
		const time = manual();
		const runs: string[] = [];
		const queue = new RootQueue(async (key) => void runs.push(key), time.clock);
		queue.request("r");
		time.advance(1_000);
		queue.request("r");
		time.advance(1_000);
		assert.deepEqual(runs, [], "the second request moved the start");
		time.advance(DEBOUNCE_MS - 1_000);
		await tick();
		assert.deepEqual(runs, ["r"]);
	});

	it("starts a run at last when requests never stop", async () => {
		const time = manual();
		const runs: number[] = [];
		const queue = new RootQueue(async () => void runs.push(time.clock.now()), time.clock);
		for (let at = 0; at < 12_000; at += 1_000) {
			queue.request("r");
			time.advance(1_000);
			await tick();
		}
		assert.ok(runs[0]! <= MAX_WAIT_MS && runs.length >= 2, `runs at ${runs.join(", ")}`);
	});

	it("runs once more after a run when a request came during it, and only once", async () => {
		const time = manual();
		const runs: string[] = [];
		let release: () => void = () => {};
		const queue = new RootQueue(async (key) => {
			runs.push(key);
			if (runs.length === 1)
				await new Promise<void>((resolve) => {
					release = resolve;
				});
		}, time.clock);
		queue.request("r");
		time.advance(DEBOUNCE_MS);
		await tick();
		queue.request("r");
		queue.request("r");
		assert.equal(queue.busy("r"), true);
		release();
		await tick();
		await tick();
		time.advance(DEBOUNCE_MS);
		await tick();
		assert.deepEqual(runs, ["r", "r"]);
	});

	it("keeps roots apart", async () => {
		const time = manual();
		const runs: string[] = [];
		const queue = new RootQueue(async (key) => void runs.push(key), time.clock);
		queue.request("a");
		queue.request("b");
		time.advance(DEBOUNCE_MS);
		await tick();
		assert.deepEqual(runs.sort(), ["a", "b"]);
	});

	it("stops every timer on close", () => {
		const time = manual();
		const queue = new RootQueue(async () => {}, time.clock);
		queue.request("a");
		queue.close();
		assert.equal(time.pending(), 0);
		queue.request("a");
		assert.equal(time.pending(), 0, "no request after close");
	});

	it("is idle after the last run, a run asked for during it included", async () => {
		const time = manual();
		let queue: RootQueue;
		let runs = 0;
		queue = new RootQueue(async (key) => {
			if (++runs === 1) queue.request(key);
		}, time.clock);
		await queue.idle();
		queue.request("a");
		let idle = false;
		void queue.idle().then(() => {
			idle = true;
		});
		time.advance(DEBOUNCE_MS);
		await tick();
		assert.equal(idle, false, "one more run waits");
		time.advance(DEBOUNCE_MS);
		await tick();
		assert.equal(idle, true);
	});

	it("is idle after close", async () => {
		const queue = new RootQueue(async () => {}, manual().clock);
		queue.request("a");
		const idle = queue.idle();
		queue.close();
		await idle;
		assert.equal(queue.waits, false);
	});
});
