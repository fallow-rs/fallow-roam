import { quoteRefund } from "./refund";

const booking = {
	id: "b1",
	feeCents: 0,
	legs: [
		{ id: "l1", fareCents: 4000, departed: true },
		{ id: "l2", fareCents: 6000, departed: false },
	],
};

if (quoteRefund(booking).refundCents !== 5400) throw new Error("refund of the open leg");
