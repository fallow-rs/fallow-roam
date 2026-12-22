import { type Booking, quoteRefund } from "@harbourline/payments";

export function refundBatch(bookings: readonly Booking[]): number {
	return bookings.reduce((sum, booking) => sum + quoteRefund(booking).refundCents, 0);
}
