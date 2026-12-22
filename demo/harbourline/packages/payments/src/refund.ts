import type { Booking, Quote } from "./types";

/** The share of a fare that a refund keeps back as a fee. */
const FEE_SHARE = 0.1;

/** The refund for a booking: every leg that did not depart, less the fee. */
export function quoteRefund(booking: Booking): Quote {
	const open = booking.legs.filter((leg) => !leg.departed);
	const fares = open.reduce((sum, leg) => sum + leg.fareCents, 0);
	const fee = Math.round(fares * FEE_SHARE) + booking.feeCents;
	return { bookingId: booking.id, refundCents: Math.max(0, fares - fee) };
}
