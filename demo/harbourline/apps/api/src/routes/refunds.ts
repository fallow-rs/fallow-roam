import { type Booking, quoteRefund } from "@harbourline/payments";

export function refundRoute(booking: Booking): { status: number; body: string } {
	const quote = quoteRefund(booking);
	return { status: 200, body: JSON.stringify(quote) };
}
