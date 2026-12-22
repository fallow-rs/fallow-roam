import { fareFor } from "@harbourline/fares";

export function priceOn(baseCents: number, date: Date): number {
	return fareFor(baseCents, date);
}
