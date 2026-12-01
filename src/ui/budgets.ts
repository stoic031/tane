// Budget screen of the Tane panel (docs/ui.md § Budgets, D-021): one tab per period, a half-circle
// gauge of what is left, three figures, a create button and the period's budgets.
import { Notice } from 'obsidian';
import { budgetKinds, budgetTab, type BudgetLine } from '../core/calc/budget';
import type { EntityFields } from '../core/entities';
import { categoryChoices, walletChoices } from '../core/choices';
import type { Budget, BudgetPeriod } from '../core/types';
import type TanePlugin from '../main';
import { cardList, gauge, itemCard, pickTab, tabRow } from './cards';
import { ConfirmModal } from './confirm';
import { type Field, FormModal } from './form-modal';
import { t } from './i18n';
import { todayLocal } from './time';
import { button, money, muted, type WidgetCtx } from './widgets/kit';

/** "Month · PayPay · repeats", or the dates of a custom range. */
function budgetSubtitle(l: BudgetLine): string {
	const b = l.budget;
	const when = b.period === 'custom' ? `${l.range.start} → ${l.range.end}` : t.budget.tabs[b.period];
	return [when, ...(b.wallets.length ? [b.wallets.join(', ')] : []), ...(b.repeat ? [t.budget.repeats] : [])].join(' · ');
}

/** Budget cards: badge, name, period, amount left, stitched bar with pace marker. Tap edits. */
export function budgetList(el: HTMLElement, ctx: WidgetCtx, items: BudgetLine[]): void {
	const list = cardList(el);
	for (const l of items) {
		const c = l.budget.category ? ctx.snap.categories[l.budget.category] : undefined;
		const left = l.limit - l.spent;
		itemCard(list, {
			emoji: c?.icon,
			icon: c ? 'tag' : 'layers',
			name: c?.name ?? t.budget.allCategories,
			sub: budgetSubtitle(l),
			value: left < 0 ? t.budget.overBy(money(ctx, -left)) : money(ctx, left),
			valueSub: t.budget.leftOf(money(ctx, l.limit)),
			out: left < 0,
			state: l.status,
			bar: { ratio: l.limit > 0 ? l.spent / l.limit : 1, marker: l.limit > 0 ? l.expected / l.limit : undefined },
			onClick: () => openBudgetForm(ctx.plugin, l.budget.period, l.budget),
		});
	}
}

export function renderBudgets(el: HTMLElement, ctx: WidgetCtx, wanted: BudgetPeriod, setTab: (p: BudgetPeriod) => void): void {
	const s = ctx.snap;
	const kinds = budgetKinds(Object.values(s.budgets), ctx.today);
	// Only periods that have a budget get a tab; fall back to Month, then the first one.
	const tab = pickTab(kinds, wanted, 'month');
	const create = () => button(el, t.budget.create, () => openBudgetForm(ctx.plugin, tab ?? 'month'), true).addClass('tane-add-button');
	if (tab === undefined) {
		muted(el, t.noBudgets);
		create();
		return;
	}
	tabRow(el, kinds, t.budget.tabs, tab, setTab);
	const r = budgetTab(Object.values(s.budgets), s.transactions, s.categories, tab, ctx.today, ctx.plugin.settings.budgetWarnPct);
	gauge(el, t.budget.canSpend, money(ctx, r.left), r.total > 0 ? r.spent / r.total : 0, r.left < 0);
	const stats = el.createDiv({ cls: 'tane-stats' });
	const stat = (label: string, value: string) => {
		const d = stats.createDiv({ cls: 'tane-stat' });
		d.createDiv({ cls: 'tane-stat-value', text: value });
		d.createDiv({ cls: 'tane-stat-label', text: label });
	};
	stat(t.budget.total, money(ctx, r.total));
	stat(t.budget.spent, money(ctx, r.spent));
	stat(t.budget.daysLeft, String(r.daysLeft));
	create();
	budgetList(el, ctx, r.items);
}

/**
 * Create a budget, or edit `existing`: category (empty = all), amount, period, repeat or custom
 * range, wallets. Editing adds Delete (asks first, then moves the note to the trash).
 */
export function openBudgetForm(plugin: TanePlugin, period: BudgetPeriod = 'month', existing?: Budget): void {
	const s = plugin.index.snapshot;
	const settings = plugin.settings;
	const title = existing ? t.budget.edit : t.budget.create;
	const values: EntityFields = existing
		? { category: existing.category, amount: existing.amount, period: existing.period, start: existing.start, end: existing.end, wallets: [...existing.wallets], repeat: existing.repeat }
		: { period, start: todayLocal(), repeat: true };
	new FormModal(plugin, title, {
		label: title,
		values,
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
			const fields = { category, amount, period: p, start, end: custom ? end : undefined, wallets, repeat: custom ? undefined : repeat };
			return existing ? plugin.writer.updateBudget(existing.name, fields) : plugin.writer.createBudget(fields);
		},
		onDone: () => new Notice(existing ? t.saved(existing.name, t.budget.edit) : t.budget.created),
		actions: existing
			? [
					{
						label: t.budget.delete,
						run: () =>
							new ConfirmModal(plugin.app, t.budget.delete, t.budget.deleteQuestion(existing.name), t.budget.delete, () => plugin.writer.trash(existing.path)).open(),
					},
				]
			: undefined,
	}).open();
}
