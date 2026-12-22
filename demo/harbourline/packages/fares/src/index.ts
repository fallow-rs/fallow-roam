import { isPeak } from "./season";

export function fareFor(baseCents: number, date: Date): number {
	return isPeak(date) ? Math.round(baseCents * 1.25) : baseCents;
}
