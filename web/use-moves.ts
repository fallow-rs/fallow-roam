// Strips that change bays move to their new place in a short animation, so that a person can follow them. With reduced
// motion they are at their new place at once.

import { type RefObject, useLayoutEffect, useRef } from "react";

/** Animates the elements `selector` under `root` from where they were at the last render. */
export function useMoves(
	root: RefObject<HTMLElement | null>,
	selector: string,
	keyOf: (element: HTMLElement) => string,
) {
	const before = useRef(new Map<string, { readonly top: number; readonly width: number }>());
	useLayoutEffect(() => {
		const element = root.current;
		if (element === null) return;
		const origin = element.getBoundingClientRect().top;
		const now = new Map<string, { readonly top: number; readonly width: number }>();
		const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? true;
		for (const one of element.querySelectorAll<HTMLElement>(selector)) {
			const box = one.getBoundingClientRect();
			const key = keyOf(one);
			const place = { top: box.top - origin, width: box.width };
			now.set(key, place);
			const old = before.current.get(key);
			// A pane that is resized moves its strips too: that is not a change of bay.
			if (still || old === undefined || old.width !== place.width || old.top === place.top) continue;
			one.animate?.([{ transform: `translateY(${old.top - place.top}px)` }, { transform: "none" }], {
				duration: MOVE_MS,
				easing: "cubic-bezier(.2,.7,.2,1)",
			});
		}
		before.current = now;
	});
}

const MOVE_MS = 380;
