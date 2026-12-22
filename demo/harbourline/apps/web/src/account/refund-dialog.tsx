import { type Booking, quoteRefund } from "@harbourline/payments";
import { money } from "@harbourline/ui";

/** The refund dialog in Account: the refund for the whole booking. */
export function RefundDialog({ booking }: { readonly booking: Booking }) {
	const quote = quoteRefund(booking);
	return (
		<dialog open>
			<p>Refund: {money(quote.refundCents)}</p>
		</dialog>
	);
}
