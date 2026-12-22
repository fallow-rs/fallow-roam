export function isPeak(date: Date): boolean {
	const month = date.getUTCMonth();
	return month >= 5 && month <= 7;
}
