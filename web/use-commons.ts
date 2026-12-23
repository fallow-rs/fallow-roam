// The Commons in effect at a session: the nearest one above it that the reader sees and that is not hidden there.

import { idOf, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Hold, inEffectOf, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { BoardKind } from "../contract.ts";

const READ = ["board"] as const;

export type CommonsHold =
	| { readonly kind: "loading" }
	/** No Commons at the session, or none that the reader sees. */
	| { readonly kind: "none" }
	| { readonly kind: "failed"; readonly error: string }
	| { readonly kind: "ready"; readonly held: CommonsHeld };

/** The Commons that a part of the page holds: its board, and what the reader may do. */
export type CommonsHeld = Extract<Hold<typeof BoardKind.contract, typeof READ>, { kind: "ready" }>["held"];

export function useCommons(session: SessionId): CommonsHold {
	const workspace: WorkspaceId = session;
	const listed = useThings(workspace, { kind: BoardKind });
	const row = listed.kind === "ready" ? inEffectOf(listed.rows, BoardKind.name) : undefined;
	const hold = useThing(BoardKind, workspace, row === undefined ? undefined : idOf(BoardKind, row), READ);
	if (listed.kind === "failed") return { kind: "failed", error: listed.error };
	if (listed.kind === "loading") return { kind: "loading" };
	if (listed.kind === "unavailable" || row === undefined) return { kind: "none" };
	return hold.kind === "unavailable" ? { kind: "none" } : hold;
}
