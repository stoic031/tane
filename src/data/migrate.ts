import { type App, TFile } from 'obsidian';
import type { TaneSettings } from '../core/settings';
import type { TanePaths } from './paths';
import type { Writer } from './writer';

/**
 * Schema 1 → 2 (D-021): each category `budget` and the `totalBudget` setting become monthly,
 * repeating budget notes; the old property and setting are removed. Safe to run on two devices:
 * a budget note that already exists is not created again.
 */
export async function migrateBudgets(app: App, paths: TanePaths, writer: Writer, settings: TaneSettings, today: string): Promise<number> {
	const start = `${today.slice(0, 7)}-01`;
	let created = 0;
	const make = async (name: string, category: string | undefined, amount: number) => {
		if (app.vault.getAbstractFileByPath(`${paths.budgets}/${name}.md`)) return;
		const r = await writer.createEntity('budgets', name, { category, amount, period: 'month', start, repeat: true });
		if (r.ok) created++;
	};
	for (const file of app.vault.getMarkdownFiles()) {
		if (!(file instanceof TFile) || !file.path.startsWith(paths.categories + '/')) continue;
		const budget: unknown = app.metadataCache.getFileCache(file)?.frontmatter?.budget;
		if (budget === undefined) continue;
		if (typeof budget === 'number' && budget > 0) await make(`${file.basename} · month`, file.basename, budget);
		await writer.setProperties(file.path, { budget: undefined });
	}
	if (settings.totalBudget !== undefined && settings.totalBudget > 0) await make('All · month', undefined, settings.totalBudget);
	settings.totalBudget = undefined;
	settings.schemaVersion = 2;
	return created;
}
