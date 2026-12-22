// One queue per repository root: at most one run at a time, started 1.5 s after the last request. A request while a
// run goes on asks for one more run after it; requests in the meantime join that one. Timers come from `clock`, so a
// test drives them. Nothing outlives `close`.

/** The quiet time after the last request before a run starts. */
export const DEBOUNCE_MS = 1_500;

/** Timers, real or a test's. */
export type Clock = {
	readonly set: (fn: () => void, ms: number) => unknown;
	readonly clear: (handle: unknown) => void;
};

export const REAL_CLOCK: Clock = {
	set: (fn, ms) => setTimeout(fn, ms),
	clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

type Lane = { timer: unknown; running: boolean; again: boolean };

/** Runs `job(key)` for each key, debounced and one at a time per key. */
export class RootQueue {
	readonly #lanes = new Map<string, Lane>();
	readonly #job: (key: string) => Promise<void>;
	readonly #clock: Clock;
	readonly #debounce: number;
	#closed = false;
	#idle: (() => void)[] = [];

	constructor(job: (key: string) => Promise<void>, clock: Clock = REAL_CLOCK, debounce = DEBOUNCE_MS) {
		this.#job = job;
		this.#clock = clock;
		this.#debounce = debounce;
	}

	/** Asks for a run of `key`: it starts `debounce` ms after the last ask, after the run that goes on. */
	request(key: string): void {
		if (this.#closed) return;
		const lane = this.#lanes.get(key) ?? { timer: undefined, running: false, again: false };
		this.#lanes.set(key, lane);
		if (lane.running) {
			lane.again = true;
			return;
		}
		if (lane.timer !== undefined) this.#clock.clear(lane.timer);
		lane.timer = this.#clock.set(() => void this.#start(key, lane), this.#debounce);
	}

	/** Whether a run of `key` waits or goes on. */
	busy(key: string): boolean {
		const lane = this.#lanes.get(key);
		return lane !== undefined && (lane.running || lane.timer !== undefined);
	}

	/** Whether a run of any key waits or goes on. */
	get waits(): boolean {
		return this.#lanes.size > 0;
	}

	/** Settles once no run waits or goes on, or the queue closed. */
	idle(): Promise<void> {
		if (this.#lanes.size === 0) return Promise.resolve();
		return new Promise((resolve) => this.#idle.push(resolve));
	}

	#settle(): void {
		if (this.#lanes.size > 0) return;
		const waiting = this.#idle;
		this.#idle = [];
		for (const resolve of waiting) resolve();
	}

	/** Stops every timer. A run that goes on ends by its own context. */
	close(): void {
		this.#closed = true;
		for (const lane of this.#lanes.values()) if (lane.timer !== undefined) this.#clock.clear(lane.timer);
		this.#lanes.clear();
		this.#settle();
	}

	async #start(key: string, lane: Lane): Promise<void> {
		lane.timer = undefined;
		if (this.#closed) return;
		lane.running = true;
		try {
			await this.#job(key);
		} finally {
			lane.running = false;
			if (lane.again && !this.#closed) {
				lane.again = false;
				this.request(key);
			} else if (!lane.again) this.#lanes.delete(key);
			this.#settle();
		}
	}
}
