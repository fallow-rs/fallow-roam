export type ManifestRow = { readonly name: string; readonly cabin: string };

export function manifestText(rows: readonly ManifestRow[]): string {
	return rows.map((row) => `${row.name}\t${row.cabin}`).join("\n");
}
