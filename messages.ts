// The texts people see: the kind's ticks and Settings, the board, the header chip and the two request cards.

import { commonsPlugin } from "./plugin.ts";

/** 1st, 2nd, 3rd, 4th, 11th, 21st. */
function ordinal(n: number): string {
	const tens = n % 100;
	const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th");
	return `${n}${suffix}`;
}

export const messages = commonsPlugin.messages({
	en: {
		kindTitle: "Commons",
		kindNote:
			"Fallow Commons shows when the change of one session reaches the files that another session edits. " +
			"Before such an edit, it tells the agent, or asks a person.",
		hiddenLine: "Disabled here: sessions here and below are not in a Commons.",
		tickRead: "See the board",
		tickWork: "Report edits and read crossings (agents)",
		tickConfigure: "Change the gate and the tools",
		// Settings.
		gateHeading: "Before an edit that crosses a change",
		gateTell: "Tell the agent",
		gateTellLine: "The agent gets the new contract one time, then goes on.",
		gateAsk: "Ask a person",
		gateAskLine: "The edit waits for a person in the session: adopt, ask the owner, or proceed.",
		gateOff: "Off",
		gateOffLine: "No gate. The board still shows crossings.",
		baseLabel: "Compare with",
		baseLine: "The branch or ref that each session's change is measured against.",
		privateLabel: "Include Private sessions",
		privateLine: "Off: Private sessions stay out. On: the board shows them without names or paths.",
		toolsHeading: "Agent tools",
		toolReach: "Reach: what this session's change reaches",
		toolCrossings: "Crossings: open crossings with other sessions",
		toolRules: "Rules: the project rules for files before an edit",
		toolBrief: "Brief: Fallow's review brief of the working tree",
		save: "Save",
		baseRefused: "A branch or ref cannot start with a dash or a space.",
		// The board.
		boardTitle: "Commons",
		summary: (sessions: number, open: number, aligned: number) =>
			[
				sessions === 1 ? "1 session" : `${sessions} sessions`,
				open === 1 ? "1 crossing" : `${open} crossings`,
				...(aligned === 0 ? [] : [`${aligned} aligned`]),
			].join(", "),
		bayCrossing: "Crossing",
		bayCrossingCount: (count: number) => `${count} open`,
		bayCrossingEmpty: "No session edits a file in the reach of another change.",
		bayWorking: "Working",
		baySessions: (count: number) => (count === 1 ? "1 session" : `${count} sessions`),
		bayWorkingEmpty: "No other session is at work.",
		bayClear: "Clear to land",
		bayClearOrder: "in this order",
		bayClearEmpty: "No session is ready to land.",
		claim: "Claim",
		reach: "Reach",
		claimUnit: "claim",
		reachUnit: "reach",
		moreFiles: (count: number) => (count === 1 ? "1 more file" : `${count} more files`),
		hiddenPaths: "The paths of a Private session are not shown.",
		openSession: "Open the session",
		privateSession: "A private session",
		sessionMark: (letter: string) => `Session ${letter}`,
		cellsClaim: (packages: string) => `Claim in ${packages}`,
		cellsReach: (packages: string) => `Reach in ${packages}`,
		cellsCrossing: (packages: string) => `Crossing in ${packages}`,
		cellsNone: "No package",
		doingWorks: "Works",
		doingChanged: (exports: string) => `Works. Contract changed: ${exports}`,
		doingChanger: "Its contract is in a crossing",
		doingOpen: (file: string) => `Edits a file in the reach: ${file}`,
		doingHeld: (file: string) => `Edit held: ${file}`,
		doingAsked: (person: string) => (person === "" ? "Waits for the owner" : `Waits for ${person}`),
		doingAdopting: "The agent writes the call again",
		doingProceeded: "Proceeds on the old contract",
		doingLands: (order: number) => `Lands ${ordinal(order)}`,
		crossingLine: (changer: string, consumer: string) =>
			`${changer} changed the contract, ${consumer} edits a consumer`,
		crossingLinePrivate: (changer: string, consumer: string) => `A crossing of ${changer} and ${consumer}`,
		show: "Show",
		hide: "Hide",
		stateOpen: "Open. The gate acts before the next edit of this file.",
		stateHeld: "The edit waits for a person in the session.",
		stateAsked: (person: string) =>
			person === "" ? "The edit waits for the owner of the change." : `The edit waits for ${person}.`,
		stateAdopting: "The agent has the new contract and writes the call again.",
		stateAligned: (first: string, second: string) =>
			`${second} changed the file after it got the new contract. Fallow does not check the call. ` +
			`Land ${first} first, then ${second}.`,
		stateProceeded: "The edit went on with the old contract. Fix the call before both sessions land.",
		stale: "From an older run of Fallow",
		theirSide: "Their contract",
		consumerSide: "The consumer",
		removed: "The export is gone.",
		hiddenContract: "This contract is of a Private session.",
		hiddenCrossing: "Not shown: the other session is Private.",
		hiddenFile: "A file of a Private session",
		alsoReaches: "Also in the reach:",
		andMore: (count: number) => `and ${count} more`,
		footnote:
			"Solid cell: the session changed files in that package. Dashed cell: its reach. The reach comes from the " +
			"syntax of the code and is not a proof. The gate is advice: an edit through the shell does not pass it.",
		// The head of the board and its states.
		empty: "No session has changed a file yet",
		emptyLine: "When agents edit files in this project, their sessions show here.",
		loading: "Loading the board",
		none: "No Commons here",
		noneLine: "Add a Commons to the project to see where the changes of its sessions meet.",
		running: "Fallow reads the changes",
		ranAt: (time: string) => `Read at ${time}`,
		dirty: (time: string) => `Older than the last edit, read at ${time}`,
		waiting: "Waits for the first read",
		noFallow: "Fallow is not installed on the machine",
		noFallowLine: "Install Fallow on the machine where the sessions work, then run it again.",
		unsupported: (version: string) => `Fallow ${version} is too old`,
		unsupportedLine:
			"It does not give contract changes. The board shows claims, but it cannot find crossings. Install a newer Fallow.",
		notRepository: "The sessions do not work in a git repository",
		notRepositoryLine: "Fallow compares the files with a branch, so it needs a repository.",
		failed: "Fallow could not read the changes",
		failedLine: "The board keeps the last good result.",
		showOutput: "Show the output",
		hideOutput: "Hide the output",
		cut: "The change is large, so some consumers can be missing.",
		unclear: (count: number) =>
			count === 1 ? "Fallow cannot tell for 1 export" : `Fallow cannot tell for ${count} exports`,
		unclearLine: "Their contract can be different. They never hold an edit.",
		reasonReturn: "the return type is inferred",
		reasonType: "the type is inferred",
		reasonReference: "a type that it uses changed",
		reasonSyntax: "the syntax is not supported",
		reasonParse: "the file does not parse",
		gateIsOff: "The gate is off: edits pass, and crossings only show here.",
		runAgain: "Run again",
		// The session header chip.
		chipClear: "Clear",
		chipCrossing: (count: number) => (count === 1 ? "1 crossing" : `${count} crossings`),
		chipAligned: (order: number) => `Aligned, lands ${ordinal(order)}`,
		chipProblem: "Needs Fallow",
		chipLabel: (state: string) => `Commons: ${state}`,
		// The crossing request (a person in the consumer session answers).
		crossingTitle: "A crossing before this edit",
		yourCall: "Your call",
		cardLine: (who: string, others: number) =>
			`${who} changed this contract.${
				others === 0 ? "" : others === 1 ? " 1 more file uses it." : ` ${others} more files use it.`
			}`,
		cardLinePrivate: "A private session changed a contract that this edit uses.",
		cardFailed: "The answer did not arrive. Try again.",
		answeredAdopt: "You chose: adopt their contract.",
		answeredAsk: "You chose: ask the owner.",
		answeredProceed: "You chose: proceed on the old contract.",
		adopt: "Adopt their contract",
		askItsOwner: "Ask its owner",
		askOwner: (who: string) => `Ask ${who}`,
		proceed: "Proceed on the old contract",
		// The question to the owner of the change.
		askTitle: "A question about your change",
		askBody: (who: string) => `${who} is about to edit a file that uses your change. The edit waits for you.`,
		ownContract: "Your contract",
		theirEdit: "Their edit",
		replyAdopt: "They adopt my contract",
		replyProceed: "They go on with the old contract",
		repliedAdopt: "You answered: they adopt your contract.",
		repliedProceed: "You answered: they go on with the old contract.",
	},
});
