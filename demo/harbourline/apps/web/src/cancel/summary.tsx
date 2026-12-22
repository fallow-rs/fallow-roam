import { money } from "@harbourline/ui";

export function CancelSummary({ cents }: { readonly cents: number }) {
	return <p>You pay {money(cents)} less.</p>;
}
