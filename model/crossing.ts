// The crossing state machine (see `schemas.ts` for the picture). `step` is pure: an event that does not apply to a
// state leaves the state as it is, so a late or repeated event (a wake after an answer, a second report) does no harm.

import type { CrossingState } from "./schemas.ts";

/** A person's choice on the crossing card. */
export type Choice = "adopt" | "ask" | "proceed";

/** The answer of the owner of the change, when they were asked. */
export type Reply = "adopt" | "proceed";

export type CrossingEvent =
	/** The gate parked a call of `conversation` on the card `request`. */
	| { readonly kind: "hold"; readonly conversation: string; readonly request: string; readonly file: string }
	/** A person answered the card. `asked`: for "ask", who is asked, and the request that asks them. */
	| {
			readonly kind: "answer";
			readonly choice: Choice;
			readonly by: string;
			readonly at: number;
			readonly asked?: { readonly person: string; readonly request: string };
	  }
	/** The owner of the change answered the question `request`. */
	| {
			readonly kind: "reply";
			readonly request: string;
			readonly reply: Reply;
			readonly by: string;
			readonly at: number;
	  }
	/** The gate told the agent the new contract without a person ("tell" mode). */
	| { readonly kind: "tell" }
	/** The gate could not tell the agent in time after all: the call passed. */
	| { readonly kind: "passed" }
	/** The consumer session edited each of its files after it got the contract. */
	| { readonly kind: "edited"; readonly at: number }
	/**
	 * The card or the question ended with no answer (declined, expired, closed): the gate let the call pass. `request`:
	 * the question that ended; left out: whatever the crossing waits for.
	 */
	| { readonly kind: "released"; readonly request?: string }
	/** A person said on the board that the crossing is done. */
	| { readonly kind: "settle"; readonly at: number };

/** Who adopted a contract that the gate told without a person. */
const AGENT = "agent";

/** The state after `event`. */
export function step(state: CrossingState, event: CrossingEvent): CrossingState {
	switch (event.kind) {
		case "hold":
			return state.kind === "open" || state.kind === "held"
				? { kind: "held", conversation: event.conversation, request: event.request, file: event.file }
				: state;
		case "answer":
			// The hold can arrive late or not at all: an answer counts for an open crossing too.
			if (state.kind !== "held" && state.kind !== "open") return state;
			if (event.choice === "adopt") return { kind: "adopting", by: event.by };
			if (event.choice === "proceed") return { kind: "proceeded", by: event.by, at: event.at };
			return event.asked === undefined
				? state
				: {
						kind: "asked",
						person: event.asked.person,
						request: event.asked.request,
						file: state.kind === "held" ? state.file : "",
					};
		case "reply":
			// An answer to an earlier question decides nothing: that question was about another contract.
			if (state.kind !== "asked" || state.request !== event.request) return state;
			return event.reply === "adopt"
				? { kind: "adopting", by: event.by }
				: { kind: "proceeded", by: event.by, at: event.at };
		case "tell":
			return state.kind === "open" ? { kind: "adopting", by: AGENT } : state;
		case "passed":
			return state.kind === "adopting" && state.by === AGENT ? { kind: "open" } : state;
		case "edited":
			return state.kind === "adopting" ? { kind: "aligned", by: state.by, at: event.at } : state;
		case "released":
			if (event.request !== undefined && (state.kind !== "asked" || state.request !== event.request)) return state;
			return state.kind === "held" || state.kind === "asked" ? { kind: "open" } : state;
		case "settle":
			return state.kind === "aligned" || state.kind === "settled" ? state : { kind: "settled", at: event.at };
	}
}

/** Whether a crossing still needs a person or an agent: it keeps its sessions out of "Ready to merge". */
export function unsettled(state: { readonly kind: CrossingState["kind"] }): boolean {
	return state.kind !== "aligned" && state.kind !== "settled";
}

/** Whether nobody decided about a crossing in this state yet: in the "ask" mode a call then asks a person. */
export function undecided(state: CrossingState["kind"]): boolean {
	return state === "open" || state === "held" || state === "asked";
}
