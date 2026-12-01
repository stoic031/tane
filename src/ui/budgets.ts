// Budget screen of the Tane panel (docs/ui.md § Budgets, D-021): one tab per period, a half-circle
// gauge of what is left, three figures, a create button and the period's budgets.
import { Notice } from 'obsidian';
import { budgetTab, type BudgetLine } from '../core/calc/budget';
import { categoryChoices, walletChoices } from '../core/choices';
import { BUDGET_PERIODS, type BudgetPeriod } from '../core/types';
import type TanePlugin from '../main';
import { type Field, FormModal } from './form-modal';
import { t } from './i18n';
import { todayLocal } from './time';
import { bar, button, money, muted, openPath, row, type WidgetCtx } from './widgets/kit';

const SVG_ARC = 'M 10 50 A 40 40 0 0 1 90 50';

/** Half-circle gauge: the share spent fills the arc; the amount left sits in the middle. */
function gauge(el: HTMLElement, ctx: WidgetCtx, total: number, spent: number, left: number): void {
	const g = el.createDiv({ cls: 'tane-gauge' });
	const svg = g.createSvg('svg', { attr: { viewBox: '0 0 100 55', 'aria-hidden': 'true' } });
	svg.createSvg('path', { cls: 'tane-gauge-track', attr: { d: SVG_ARC, pathLength: '100' } });
	const ratio = total > 0 ? Math.min(1, Math.max(0, spent / total)) : 0;
	const fill = svg.createSvg('path', { cls: `tane-gauge-fill${left < 0 ? ' is-over' : ''}`, attr: { d: SVG_ARC, pathLength: '100' } });
	fill.setAttribute('stroke-dasharray', `${ratio * 100} 100`);
	const mid = g.createDiv({ cls: 'tane-gauge-center' });
	mid.createDiv({ cls: 'tane-card-label', text: t.budget.canSpend });
	mid.createDiv({ cls: `tane-big${left < 0 ? ' is-out' : ''}`, text: money(ctx, left) });
}

/** "🍜 Eating out" or "All categories", plus the wallets when filtered. */
export function budgetLabel(ctx: WidgetCtx, l: BudgetLine): string {
	const c = l.budget.category ? ctx.snap.categories[l.budget.category] : undefined;
	const name = c ? `${c.icon ?? ''} ${c.name}`.trim() : t.budget.allCategories;
	return l.budget.wallets.length ? `${name} · ${l.budget.wallets.join(', ')}` : name;
}

/** Budget rows with a stitched bar and pace marker; tapping one opens its note. */
export function budgetList(el: HTMLElement, ctx: WidgetCtx, items: BudgetLine[], showRange = false): void {
	for (const l of items) {
		const item = el.createDiv({ cls: 'tane-budget tane-clickable' });
		item.addEventListener('click', () => openPath(ctx, l.budget.path));
		row(item, budgetLabel(ctx, l), t.budgetLine(money(ctx, l.spent), money(ctx, l.limit)));
		bar(item, l.limit > 0 ? l.spent / l.limit : 1, l.status, l.limit > 0 ? l.expected / l.limit : undefined);
		if (showRange) muted(item, `${l.range.start} → ${l.range.end}${l.budget.repeat ? ` · ${t.budget.repeats}` : ''}`);
	}
}

export function renderBudgets(el: HTMLElement, ctx: WidgetCtx, tab: BudgetPeriod, setTab: (p: BudgetPeriod) => void): void {
	const tabs = el.createDiv({ cls: 'tane-tabs tane-budget-tabs' });
	for (const p of BUDGET_PERIODS) {
		const b = button(tabs, t.budget.tabs[p], () => setTab(p), p === tab);
		b.setAttr('aria-pressed', String(p === tab));
	}
	const s = ctx.snap;
	const r = budgetTab(Object.values(s.budgets), s.transactions, s.categories, tab, ctx.today, ctx.plugin.settings.budgetWarnPct);
	gauge(el, ctx, r.total, r.spent, r.left);
	const stats = el.createDiv({ cls: 'tane-stats' });
	const stat = (label: string, value: string) => {
		const d = stats.createDiv({ cls: 'tane-stat' });
		d.createDiv({ cls: 'tane-stat-value', text: value });
		d.createDiv({ cls: 'tane-stat-label', text: label });
	};
	stat(t.budget.total, money(ctx, r.total));
	stat(t.budget.spent, money(ctx, r.spent));
	stat(t.budget.daysLeft, String(r.daysLeft));
	button(el, t.budget.create, () => openBudgetForm(ctx.plugin, tab), true).addClass('tane-add-button');
	if (r.items.length === 0) muted(el, t.noBudgets);
	else budgetList(el, ctx, r.items, true);
}

/** Create a budget: category (empty = all), amount, period, repeat or custom range, wallets. */
export function openBudgetForm(plugin: TanePlugin, period: BudgetPeriod = 'month'): void {
	const s = plugin.index.snapshot;
	const settings = plugin.settings;
	new FormModal(plugin, t.budget.create, {
		label: t.budget.create,
		values: { period, start: todayLocal(), repeat: true },
		fields: (v) => [
			{ key: 'category', label: t.category, type: 'pick', choices: categoryChoices(s, undefined, 'expense'), placeholder: t.pickCategory, empty: t.noCategories },
			{ key: 'amount', label: t.amount, type: 'number', desc: `${settings.baseCurrency} · ${t.budget.emptyCategory}` },
			{ key: 'period', label: t.budget.period, type: 'select', options: t.budget.tabs },
			...(v.period === 'custom'
				? ([
						{ key: 'start', label: t.budget.from, type: 'date' },
						{ key: 'end', label: t.budget.to, type: 'date' },
					] as Field[])
				: ([
						{ key: 'start', label: t.budget.startsIn, type: 'date' },
						{ key: 'repeat', label: t.budget.repeat, type: 'toggle' },
					] as Field[])),
			{ key: 'wallets', label: t.wallets, type: 'checks', desc: t.budget.allWallets, groups: [{ label: '', choices: walletChoices(s, 'expense') }] },
		],
		submit: ({ category, amount, period: p, start, end, wallets, repeat }) => {
			const custom = p === 'custom';
			// Property order of docs/data-model.md § Budget.
			return plugin.writer.createBudget({ category, amount, period: p, start, end: custom ? end : undefined, wallets, repeat: custom ? undefined : repeat });
		},
		onDone: () => new Notice(t.budget.created),
	}).open();
}
