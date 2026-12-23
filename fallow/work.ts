// The work that an engine does apart from the calls it answers: the runs, the questions and the follows. The end of the
// engine waits for all of it. Work that the end stops is no failure; any other failure is reported. So no error is
// left with nobody to take it.

export class Work {
	readonly #open = new Set<Promise<void>>();
	readonly #ended: () => boolean;
	readonly #report: (error: unknown) => void;

	/** `ended`: whether the engine ended. `report`: takes the failure of a job that the end did not stop. */
	constructor(ended: () => boolean, report: (error: unknown) => void) {
		this.#ended = ended;
		this.#report = report;
	}

	/** Runs `job`, unless the engine ended. Settles when it is over; it never rejects. */
	run(job: () => Promise<void>): Promise<void> {
		if (this.#ended()) return Promise.resolve();
		const done = (async () => {
			try {
				await job();
			} catch (error) {
				if (!this.#ended()) this.#report(error);
			}
		})();
		this.#open.add(done);
		void done.then(() => this.#open.delete(done));
		return done;
	}

	/** Whether a job goes on. */
	get goesOn(): boolean {
		return this.#open.size > 0;
	}

	/** Settles when no job goes on, the ones that start in the meantime included. */
	async drained(): Promise<void> {
		while (this.#open.size > 0) await Promise.all(this.#open);
	}
}
