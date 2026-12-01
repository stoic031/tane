import type { App } from 'obsidian';
import { describe, expect, it } from 'vitest';
import { migrateBudgets } from '../../src/data/migrate';
import { setup } from './setup';

describe('migrateBudgets', () => {
	it('Food budget: 60000 and totalBudget 150,000 become monthly budget notes; twice creates nothing new', async () => {
		const { app, index, writer, settings } = await setup({ schemaVersion: 1, totalBudget: 150000 });
		app.note('Tane/categories/Food.md', { kind: 'expense', budget: 60000 });
		await index.rebuild();
		const n = await migrateBudgets(app as unknown as App, index.paths, writer, settings, '2026-12-02');
		expect(n).toBe(2);
		expect(app.fm('Tane/budgets/Food · month.md')).toEqual({ category: '[[Food]]', amount: 60000, period: 'month', start: '2026-12-01', repeat: true });
		expect(app.fm('Tane/budgets/All · month.md')).toMatchObject({ amount: 150000, period: 'month' });
		expect(app.fm('Tane/categories/Food.md').budget).toBeUndefined();
		expect(settings).toMatchObject({ schemaVersion: 2, totalBudget: undefined });
		const s = await index.rebuild();
		expect(s.problems).toEqual([]);
		expect(Object.keys(s.budgets).sort()).toEqual(['All · month', 'Eating out · month', 'Food · month']);

		settings.schemaVersion = 1;
		settings.totalBudget = 150000;
		expect(await migrateBudgets(app as unknown as App, index.paths, writer, settings, '2026-12-02')).toBe(0);
	});
});
