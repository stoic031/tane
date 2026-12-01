// docs/calculations.md § Budgets and § Left to spend today (D-015, D-021).
import { calendarRange, daysElapsedIncludingToday, daysLeftIncludingToday, diffDays, type Period, type Ymd } from '../period';
import { sumMoney } from '../money';
import { type Budget, BUDGET_PERIODS, type BudgetPeriod, type Category, type Transaction } from '../types';

export type BudgetState = 'normal' | 'warning' | 'over';

export function budgetStatus(spent: number, limit: number, warnPct: number): BudgetState {
	if (spent > limit) return 'over';
	return spent >= (limit * warnPct) / 100 ? 'warning' : 'normal';
}

/** Pace: where spending "should" be today. Ahead of pace when spent > expected. */
export function expectedSpend(limit: number, p: Period, today: Ymd): number {
	return (limit * daysElapsedIncludingToday(p, today)) / p.days;
}

/** max(0, (limit − spent before today) ÷ days left including today − spent today). */
export function leftToSpendToday(limit: number, spentBeforeToday: number, spentToday: number, daysLeft: number): number {
	if (daysLeft <= 0) return 0;
	return Math.max(0, (limit - spentBeforeToday) / daysLeft - spentToday);
}

/**
 * Budgets of one tab that apply today, each with its range. Repeating: every period from `start` on;
 * one-off: only the period holding `start`; custom: `start`..`end`.
 */
export function activeBudgets(all: Iterable<Budget>, kind: BudgetPeriod, today: Ymd): { budget: Budget; range: Period }[] {
	const out: { budget: Budget; range: Period }[] = [];
	for (const b of all) {
		if (b.archived || b.period !== kind) continue;
		if (b.period === 'custom') {
			const end = b.end ?? b.start;
			if (b.start <= today && today <= end) out.push({ budget: b, range: { key: b.start, start: b.start, end, days: diffDays(b.start, end) + 1 } });
			continue;
		}
		const range = calendarRange(b.period, today);
		const first = calendarRange(b.period, b.start);
		if (b.repeat ? first.start <= range.start : first.start === range.start) out.push({ budget: b, range });
	}
	return out.sort((a, b) => (a.budget.category ?? '').localeCompare(b.budget.category ?? '') || a.budget.name.localeCompare(b.budget.name));
}

/** Periods that have at least one budget active today, in tab order (only these get a tab). */
export function budgetKinds(all: Iterable<Budget>, today: Ymd): BudgetPeriod[] {
	const list = [...all];
	return BUDGET_PERIODS.filter((k) => activeBudgets(list, k, today).length > 0);
}

/** Expense in the range (base currency) for the budget's category (children included) and wallets; refunds subtract. */
export function budgetSpent(b: Budget, range: Pick<Period, 'start' | 'end'>, txs: readonly Transaction[], cats: Readonly<Record<string, Category>>): number {
	return sumMoney(
		txs
			.filter(
				(t) =>
					t.type === 'expense' &&
					t.date >= range.start &&
					t.date <= range.end &&
					(b.wallets.length === 0 || b.wallets.includes(t.wallet)) &&
					(b.category === undefined || (t.category !== undefined && (t.category === b.category || cats[t.category]?.parent === b.category))),
			)
			.map((t) => t.amountBase),
		2,
	);
}

export interface BudgetLine {
	name: string;
	budget: Budget;
	range: Period;
	limit: number;
	spent: number;
	status: BudgetState;
	expected: number;
}

export interface BudgetTab {
	total: number;
	spent: number;
	left: number;
	daysLeft: number;
	items: BudgetLine[];
}

/**
 * One tab of the budget screen. Headline: the "All" budgets if any apply, else the sum of category
 * budgets, so one expense is never counted twice.
 */
export function budgetTab(
	all: Iterable<Budget>,
	txs: readonly Transaction[],
	cats: Readonly<Record<string, Category>>,
	kind: BudgetPeriod,
	today: Ymd,
	warnPct: number,
): BudgetTab {
	const items = activeBudgets(all, kind, today).map(({ budget, range }): BudgetLine => {
		const spent = budgetSpent(budget, range, txs, cats);
		return { name: budget.name, budget, range, limit: budget.amount, spent, status: budgetStatus(spent, budget.amount, warnPct), expected: expectedSpend(budget.amount, range, today) };
	});
	const overall = items.filter((i) => i.budget.category === undefined);
	const headline = overall.length ? overall : items;
	const total = sumMoney(headline.map((i) => i.limit), 2);
	const spent = sumMoney(headline.map((i) => i.spent), 2);
	const daysLeft = Math.max(0, ...items.map((i) => daysLeftIncludingToday(i.range, today)));
	return { total, spent, left: sumMoney([total, -spent], 2), daysLeft, items };
}

/** Left to spend today from this calendar month's budgets (D-015); undefined without one. */
export function monthToday(all: Iterable<Budget>, txs: readonly Transaction[], cats: Readonly<Record<string, Category>>, today: Ymd): { amount: number; daysLeft: number } | undefined {
	const list = [...all];
	const tab = budgetTab(list, txs, cats, 'month', today, 100);
	if (tab.items.length === 0) return undefined;
	const todays = budgetTab(list, txs.filter((t) => t.date === today), cats, 'month', today, 100).spent;
	const daysLeft = daysLeftIncludingToday(calendarRange('month', today), today);
	return { amount: leftToSpendToday(tab.total, tab.spent - todays, todays, daysLeft), daysLeft };
}
