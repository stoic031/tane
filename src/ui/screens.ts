// Wallets and Categories screens of the Tane panel (docs/ui.md § Dashboard): tabs for kinds that
// exist, a headline, a create button and cards; tapping a card opens its edit modal.
import { walletBalance } from '../core/calc/balance';
import { cardStatus } from '../core/calc/credit';
import { categorySpending, spendingByCategory } from '../core/calc/flow';
import { goalStatus } from '../core/calc/goal';
import { loansByPerson, settleDraft } from '../core/calc/loans';
import { netWorth } from '../core/calc/networth';
import { convert } from '../core/fx';
import { calendarRange } from '../core/period';
import { type CategoryKind, WALLET_KINDS, type WalletKind } from '../core/types';
import { cardList, itemCard, pickTab, segmentGauge, tabRow } from './cards';
import type { Dashboard } from './dashboard';
import { t } from './i18n';
import { button, money, muted, type WidgetCtx } from './widgets/kit';

const byOrder = <T extends { name: string; order?: number }>(a: T, b: T) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.name.localeCompare(b.name);

export function renderWallets(el: HTMLElement, ctx: WidgetCtx, dash: Dashboard, wanted: WalletKind, setTab: (k: WalletKind) => void): void {
	const s = ctx.snap;
	const settings = ctx.plugin.settings;
	const active = Object.values(s.wallets).filter((w) => !w.archived);
	const kinds = WALLET_KINDS.filter((k) => active.some((w) => w.kind === k));
	const tab = pickTab(kinds, wanted, 'basic');

	const head = el.createDiv({ cls: 'tane-headline' });
	head.createDiv({ cls: 'tane-card-label', text: t.netWorth });
	const n = netWorth(s, ctx.today, settings.baseCurrency, settings.secondCurrency);
	head.createDiv({ cls: 'tane-big', text: money(ctx, Math.round(n.base)) });
	if (n.second !== undefined) muted(head, money(ctx, Math.round(n.second), settings.secondCurrency));
	if (n.missingRates.length) muted(head, t.missingRates(n.missingRates.join(', ')));

	tabRow(el, kinds, t.form.walletKinds as Record<WalletKind, string>, tab ?? 'basic', setTab);
	button(el, t.screens.createWallet, () => dash.openCreate('wallets'), true).addClass('tane-add-button');
	if (tab === undefined) return muted(el, t.noWallets);

	const list = cardList(el);
	for (const w of active.filter((x) => x.kind === tab).sort(byOrder)) {
		const balance = walletBalance(w, s.transactions, ctx.today);
		const kind = `${t.form.walletKinds[w.kind] ?? w.kind} · ${w.currency}`;
		const base = { emoji: w.icon, icon: 'wallet', name: w.name, value: money(ctx, balance, w.currency), out: balance < 0, onClick: () => dash.openEditWallet(w.name) };
		if (w.kind === 'credit') {
			const c = cardStatus(w, s.transactions, ctx.today);
			itemCard(list, {
				...base,
				icon: 'credit-card',
				sub: kind,
				valueSub: `${t.stillToPay} ${money(ctx, c.stillToPay, w.currency)}`,
				bar: w.creditLimit ? { ratio: -balance / w.creditLimit } : undefined,
				state: w.creditLimit && -balance > w.creditLimit ? 'over' : 'normal',
			});
		} else if (w.kind === 'goal') {
			const g = goalStatus(w, balance, ctx.today);
			itemCard(list, { ...base, icon: 'target', sub: kind, valueSub: t.goalProgress(`${Math.round(g.progress * 100)}%`), bar: { ratio: g.progress } });
		} else itemCard(list, { ...base, sub: kind });
	}
}

export function renderCategories(el: HTMLElement, ctx: WidgetCtx, dash: Dashboard, wanted: CategoryKind, setTab: (k: CategoryKind) => void): void {
	const s = ctx.snap;
	const active = Object.values(s.categories).filter((c) => !c.archived);
	const kinds = (['expense', 'income'] as const).filter((k) => active.some((c) => c.kind === k));
	const tab = pickTab(kinds, wanted, 'expense');
	tabRow(el, kinds, { expense: t.types.expense, income: t.types.income }, tab ?? 'expense', setTab);

	// This calendar month, like budgets (D-021).
	const month = calendarRange('month', ctx.today);
	if (tab !== undefined) {
		const tops = spendingByCategory(s.transactions, month, s.categories, tab);
		const shown = tops.slice(0, 7);
		const rest = tops.slice(7).reduce((a, x) => a + x.amount, 0);
		const parts = [...shown, ...(rest ? [{ name: t.screens.other, amount: rest }] : [])].map((p) => ({ ...p, text: money(ctx, p.amount) }));
		segmentGauge(el, t.screens.thisMonth, money(ctx, tops.reduce((a, x) => a + x.amount, 0)), parts);
	}
	button(el, t.screens.createCategory, () => dash.openCreate('categories'), true).addClass('tane-add-button');
	if (tab === undefined) return muted(el, t.noCategories);

	const usedBy = (name: string) => Object.values(s.wallets).filter((w) => !w.archived && (w.categories.length === 0 || w.categories.includes(name))).length;
	const list = cardList(el);
	const ofKind = active.filter((c) => c.kind === tab);
	for (const top of ofKind.filter((c) => c.parent === undefined).sort(byOrder)) {
		for (const c of [top, ...ofKind.filter((x) => x.parent === top.name).sort(byOrder)]) {
			const amount = categorySpending(c.name, s.transactions, month, s.categories, tab);
			itemCard(list, {
				emoji: c.icon,
				icon: 'tag',
				name: c.name,
				sub: t.screens.usedBy(usedBy(c.name)),
				value: money(ctx, amount),
				valueSub: t.screens.thisMonth,
				child: c !== top,
				onClick: () => dash.openEditCategory(c.name),
			});
		}
	}
}

export type PeopleTab = 'oweMe' | 'iOwe' | 'settled';

/** People: who owes me, whom I owe, settled; totals in the base currency at today's rates. */
export function renderPeople(el: HTMLElement, ctx: WidgetCtx, dash: Dashboard, wanted: PeopleTab, setTab: (k: PeopleTab) => void): void {
	const s = ctx.snap;
	const base = ctx.plugin.settings.baseCurrency;
	const people = Object.values(s.people).filter((p) => !p.archived).sort((a, b) => a.name.localeCompare(b.name));
	const lines = loansByPerson(s.transactions, s.fx, ctx.today);
	const of = (name: string) => lines.filter((l) => l.person === name);
	const inTab: Record<PeopleTab, (name: string) => boolean> = {
		oweMe: (n) => of(n).some((l) => l.theyOwe > 0),
		iOwe: (n) => of(n).some((l) => l.iOwe > 0),
		settled: (n) => of(n).length === 0,
	};
	const kinds = (['oweMe', 'iOwe', 'settled'] as const).filter((k) => people.some((p) => inTab[k](p.name)));
	const tab = pickTab(kinds, wanted, 'oweMe');

	const toBase = (side: 'theyOwe' | 'iOwe') => lines.reduce((a, l) => a + (convert(l[side], l.currency, base, ctx.today, s.fx, base) ?? 0), 0);
	const stats = el.createDiv({ cls: 'tane-stats tane-stats-2' });
	for (const [label, value, out] of [
		[t.screens.oweMeTotal, toBase('theyOwe'), false],
		[t.screens.iOweTotal, toBase('iOwe'), true],
	] as const) {
		const d = stats.createDiv({ cls: 'tane-stat' });
		d.createDiv({ cls: `tane-stat-value${out && value > 0 ? ' is-out' : ''}`, text: money(ctx, Math.round(value)) });
		d.createDiv({ cls: 'tane-stat-label', text: label });
	}
	tabRow(el, kinds, t.screens.peopleTabs, tab ?? 'oweMe', setTab);
	button(el, t.screens.createPerson, () => dash.openCreate('people'), true).addClass('tane-add-button');
	if (tab === undefined) return muted(el, t.noPeople);

	const list = cardList(el);
	for (const p of people.filter((x) => inTab[tab](x.name))) {
		const side = tab === 'iOwe' ? 'iOwe' : 'theyOwe';
		const open = of(p.name).filter((l) => l[side] > 0);
		const overdue = tab === 'oweMe' && open.some((l) => l.overdue);
		const due = open.map((l) => l.dueDate).filter((d): d is string => d !== undefined).sort()[0];
		itemCard(list, {
			icon: 'user',
			name: p.name,
			sub: overdue ? t.overdue : due ? t.due(due) : tab === 'settled' ? t.screens.peopleTabs.settled : '',
			value: open.length ? open.map((l) => money(ctx, l[side], l.currency)).join(' + ') : '—',
			out: tab === 'iOwe' || overdue,
			state: overdue ? 'over' : 'normal',
			// Debt book: settle each open currency in one tap, pre-filled with the full amount.
			actions: tab === 'settled' ? [] : open.map((l) => ({
				label: (side === 'theyOwe' ? t.screens.collectAmount : t.screens.repayAmount)(money(ctx, l[side], l.currency)),
				run: () => ctx.plugin.openAddModal(settleDraft(l, side, s, ctx.today)),
			})),
			onClick: () => dash.openEditPerson(p.name),
		});
	}
}
