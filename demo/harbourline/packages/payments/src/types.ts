export type LegId = string;

export type Leg = {
	readonly id: LegId;
	readonly fareCents: number;
	readonly departed: boolean;
};

export type Booking = {
	readonly id: string;
	readonly legs: readonly Leg[];
	readonly feeCents: number;
};

export type Quote = {
	readonly bookingId: string;
	readonly refundCents: number;
};
