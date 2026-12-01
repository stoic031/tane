// Budget screen of the Tane panel (docs/ui.md § Budgets, D-021): one tab per period, a half-circle
// gauge of what is left, three figures, a create button and the period's budgets.
import { Notice, setIcon } from 'obsidian';
import { budgetKinds, budgetTab, type BudgetLine } from '../core/calc/budget';
import type { EntityFields } from '../core/entities';
import { categoryChoices, walletChoices } from '../core/choices';
import type { Budget, BudgetPeriod } from '../core/types';
import type TanePlugin from '../main';
import { ConfirmModal } from './confirm';
import { type Field, FormModal } from './form-modal';
import { t } from './i18n';
import { todayLocal } from './time';
import { bar, button, money, muted, type WidgetCtx } from './widgets/kit';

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

/** Round badge: the category's emoji, else a Lucide icon. */
function badge(el: HTMLElement, emoji: string | undefined, icon: string): void {
	const b = el.createDiv({ cls: 'tane-badge' });
	if (emoji) b.setText(emoji);
	else setIcon(b, icon);
}

/** "Month · PayPay · repeats", or the dates of a custom range. */
function budgetSubtitle(l: BudgetLine): string {
	const b = l.budget;
	const when = b.period === 'custom' ? `${l.range.start} → ${l.range.end}` : t.budget.tabs[b.period];
	return [when, ...(b.wallets.length ? [b.wallets.join(', ')] : []), ...(b.repeat ? [t.budget.repeats] : [])].join(' · ');
}

/** Budget cards: badge, name, period, amount left, stitched bar with pace marker. Tap edits. */
export function budgetList(el: HTMLElement, ctx: WidgetCtx, items: BudgetLine[]): void {
	const list = el.createDiv({ cls: 'tane-budget-list' });
	for (const l of items) {
		const c = l.budget.category ? ctx.snap.categories[l.budget.category] : undefined;
		const name = c?.name ?? t.budget.allCategories;
		const left = l.limit - l.spent;
		const card = list.createEl('button', { cls: `tane-budget-card is-${l.status}`, attr: { 'aria-label': `${name}: ${t.budget.edit}` } });
		card.addEventListener('click', () => openBudgetForm(ctx.plugin, l.budget.period, l.budget));
		badge(card, c?.icon, c ? 'tag' : 'layers');
		const text = card.createDiv({ cls: 'tane-budget-text' });
		text.createDiv({ cls: 'tane-budget-name', text: name });
		text.createDiv({ cls: 'tane-budget-sub', text: budgetSubtitle(l) });
		const amount = card.createDiv({ cls: 'tane-budget-amount' });
		amount.createDiv({ cls: `tane-budget-left${left < 0 ? ' is-out' : ''}`, text: left < 0 ? t.budget.overBy(money(ctx, -left)) : money(ctx, left) });
		amount.createDiv({ cls: 'tane-budget-sub', text: t.budget.leftOf(money(ctx, l.limit)) });
		bar(card, l.limit > 0 ? l.spent / l.limit : 1, l.status, l.limit > 0 ? l.expected / l.limit : undefined);
	}
}

export function renderBudgets(el: HTMLElement, ctx: WidgetCtx, wanted: BudgetPeriod, setTab: (p: BudgetPeriod) => void): void {
	const s = ctx.snap;
	const kinds = budgetKinds(Object.values(s.budgets), ctx.today);
	// Only periods that have a budget get a tab; fall back to Month, then the first one.
	const tab = kinds.includes(wanted) ? wanted : kinds.includes('month') ? 'month' : kinds[0];
	const create = () => button(el, t.budget.create, () => openBudgetForm(ctx.plugin, tab ?? 'month'), true).addClass('tane-add-button');
	if (tab === undefined) {
		muted(el, t.noBudgets);
		create();
		return;
	}
	if (kinds.length > 1) {
		const tabs = el.createDiv({ cls: 'tane-tabs tane-budget-tabs' });
		for (const p of kinds) button(tabs, t.budget.tabs[p], () => setTab(p), p === tab).setAttr('aria-pressed', String(p === tab));
	}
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
