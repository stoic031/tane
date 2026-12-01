import { describe, expect, it } from 'vitest';
import { activeBudgets, budgetKinds, budgetSpent, budgetStatus, budgetTab, expectedSpend, leftToSpendToday, monthToday } from '../../../src/core/calc/budget';
import { calendarRange } from '../../../src/core/period';
import type { Budget } from '../../../src/core/types';
import { c, t } from './helpers';

const b = (name: string, fields: Partial<Budget> = {}): Budget => ({ name, path: '', amount: 40000, period: 'month', start: '2026-11-01', wallets: [], repeat: true, archived: false, ...fields });
const cats = { Food: c('Food'), 'Eating out': c('Eating out', { parent: 'Food' }), Rent: c('Rent') };
const lunch = t('expense', 'PayPay', 1280, { category: 'Eating out', date: '2026-12-02' });

describe('budgetStatus', () => {
	it('normal below the threshold, warning from it to 100%, over above', () => {
		expect(budgetStatus(79, 100, 80)).toBe('normal');
		expect(budgetStatus(80, 100, 80)).toBe('warning');
		expect(budgetStatus(100, 100, 80)).toBe('warning');
		expect(budgetStatus(101, 100, 80)).toBe('over');
	});
});

describe('expectedSpend (pace)', () => {
	it('limit × days elapsed including today ÷ days in the range', () => {
		const r = calendarRange('month', '2026-12-01'); // 31 days
		expect(expectedSpend(31000, r, '2026-12-01')).toBe(1000);
		expect(expectedSpend(31000, r, '2026-12-16')).toBe(16000);
	});
});

describe('leftToSpendToday', () => {
	it('worked example: 150,000 limit, 90,000 spent before today, 10 days left → 6,000; after lunch 1,280 → 4,720', () => {
		expect(leftToSpendToday(150000, 90000, 0, 10)).toBe(6000);
		expect(leftToSpendToday(150000, 90000, 1280, 10)).toBe(4720);
	});

	it('never below 0', () => {
		expect(leftToSpendToday(100, 200, 0, 5)).toBe(0);
	});
});

describe('activeBudgets', () => {
	const today = '2026-12-02';

	it('a repeating monthly budget applies to December with December as its range', () => {
		const [a] = activeBudgets([b('Eating out · month', { category: 'Eating out' })], 'month', today);
		expect(a?.range).toMatchObject({ start: '2026-12-01', end: '2026-12-31' });
	});

	it('a one-off November budget is over in December; one not started yet is not shown', () => {
		expect(activeBudgets([b('Nov', { repeat: false })], 'month', today)).toEqual([]);
		expect(activeBudgets([b('Jan', { start: '2027-01-01' })], 'month', today)).toEqual([]);
	});

	it('custom ranges apply between start and end; other tabs are separate', () => {
		const trip = b('Trip', { period: 'custom', start: '2026-11-28', end: '2026-12-05' });
		expect(activeBudgets([trip], 'custom', today)[0]?.range).toMatchObject({ start: '2026-11-28', end: '2026-12-05', days: 8 });
		expect(activeBudgets([trip], 'month', today)).toEqual([]);
	});

	it('archived budgets are left out', () => {
		expect(activeBudgets([b('Old', { archived: true })], 'month', today)).toEqual([]);
	});
});

describe('budgetKinds', () => {
	it('monthly and weekly budgets plus an expired one-off → week, month', () => {
		const list = [b('M'), b('W', { period: 'week' }), b('Old', { period: 'year', start: '2025-01-01', repeat: false })];
		expect(budgetKinds(list, '2026-12-02')).toEqual(['week', 'month']);
		expect(budgetKinds([], '2026-12-02')).toEqual([]);
	});
});

describe('budgetSpent', () => {
	const r = calendarRange('month', '2026-12-02');

	it('Eating out 40,000 with lunch 1,280 → spent 1,280 (children count for Food too)', () => {
		expect(budgetSpent(b('x', { category: 'Eating out' }), r, [lunch], cats)).toBe(1280);
		expect(budgetSpent(b('x', { category: 'Food' }), r, [lunch], cats)).toBe(1280);
		expect(budgetSpent(b('x', { category: 'Rent' }), r, [lunch], cats)).toBe(0);
	});

	it('a wallet filter leaves other wallets out; refunds subtract', () => {
		const refund = t('expense', 'Card', -500, { category: 'Eating out', date: '2026-12-03' });
		expect(budgetSpent(b('x', { wallets: ['Card'] }), r, [lunch, refund], cats)).toBe(-500);
		expect(budgetSpent(b('x'), r, [lunch, refund], cats)).toBe(780);
	});
});

describe('budgetTab', () => {
	const today = '2026-12-02';

	it('category budgets add up: 40,000 + 85,000, spent 1,280, left 123,720, 30 days left', () => {
		const tab = budgetTab([b('Eating out', { category: 'Eating out' }), b('Rent', { category: 'Rent', amount: 85000 })], [lunch], cats, 'month', today, 80);
		expect(tab).toMatchObject({ total: 125000, spent: 1280, left: 123720, daysLeft: 30 });
		expect(tab.items.map((i) => [i.name, i.spent])).toEqual([
			['Eating out', 1280],
			['Rent', 0],
		]);
	});

	it('an "All" budget wins over the sum of category budgets', () => {
		const tab = budgetTab([b('All', { amount: 150000 }), b('Eating out', { category: 'Eating out' })], [lunch], cats, 'month', today, 80);
		expect(tab).toMatchObject({ total: 150000, spent: 1280 });
	});

	it('no budgets in the tab → zeros and no items', () => {
		expect(budgetTab([], [lunch], cats, 'week', today, 80)).toMatchObject({ total: 0, spent: 0, items: [] });
	});
});

describe('monthToday', () => {
	it('150,000 for December, 90,000 spent before today, lunch today: (150,000 − 90,000) ÷ 30 − 1,280 = 720', () => {
		const before = t('expense', 'PayPay', 90000, { category: 'Rent', date: '2026-12-01' });
		const r = monthToday([b('All', { amount: 150000 })], [before, lunch], cats, '2026-12-02');
		expect(r).toEqual({ amount: 720, daysLeft: 30 });
	});

	it('no monthly budget → undefined', () => {
		expect(monthToday([], [lunch], cats, '2026-12-02')).toBeUndefined();
	});
});
