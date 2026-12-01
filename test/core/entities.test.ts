import { describe, expect, it } from 'vitest';
import { categoryEditProblems, entityProperties, newEntityProblems, walletCategoryProblems, walletEditProblems } from '../../src/core/entities';
import { buildSnapshot } from '../../src/core/snapshot';
import { category, L, person, tx, wallet } from './fake';

const snap = buildSnapshot(
	[
		wallet('Yucho'),
		wallet('Rakuten Card', { kind: 'credit', statement_day: 31, payment_day: 27, pay_from: { name: 'Yucho', folder: 'wallets' } }),
		wallet('Travel fund', { kind: 'goal', goal_amount: 600000, goal_date: '2027-12-31' }),
		category('Food'),
		category('Eating out', { parent: { name: 'Food', folder: 'categories' } }),
		category('Salary', { kind: 'income' }),
		person('Minh'),
	],
	[],
);
const currencies = ['JPY', 'VND'];
const problems = (folder: Parameters<typeof newEntityProblems>[0], name: string, fm: Parameters<typeof newEntityProblems>[2]) =>
	newEntityProblems(folder, name, fm, snap, currencies).join(' · ');

describe('newEntityProblems', () => {
	it('a basic JPY wallet with opening balance 152,000 is fine', () => {
		expect(problems('wallets', 'PayPay', { kind: 'basic', currency: 'JPY', opening_balance: 152000, opening_date: '2026-11-01' })).toBe('');
	});

	it('names must be new (case-insensitive) and usable as file names', () => {
		expect(problems('people', 'minh', {})).toMatch(/already/);
		expect(problems('people', 'A/B', {})).toMatch(/character/);
		expect(problems('people', '  ', {})).toMatch(/name/i);
	});

	it('a currency not in settings is refused', () => {
		expect(problems('wallets', 'Cash USD', { kind: 'basic', currency: 'USD', opening_balance: 0, opening_date: '2026-11-01' })).toMatch(/USD/);
	});

	it('a credit card needs statement and payment days and a basic pay_from', () => {
		const card = { kind: 'credit', currency: 'JPY', opening_balance: 0, opening_date: '2026-11-01' };
		expect(problems('wallets', 'Aeon', card)).toMatch(/statement_day/);
		expect(problems('wallets', 'Aeon', { ...card, statement_day: 10, payment_day: 2, pay_from: 'Yucho' })).toBe('');
		expect(problems('wallets', 'Aeon', { ...card, statement_day: 10, payment_day: 2, pay_from: 'Rakuten Card' })).toMatch(/basic/);
		expect(problems('wallets', 'Aeon', { ...card, statement_day: 10, payment_day: 2, pay_from: 'Nowhere' })).toMatch(/Nowhere/);
	});

	it('a wallet may list its categories; a goal wallet only income ones', () => {
		const basic = { kind: 'basic', currency: 'JPY', opening_balance: 0, opening_date: '2026-11-01' };
		expect(problems('wallets', 'PayPay', { ...basic, categories: ['Eating out', 'Salary'] })).toBe('');
		expect(problems('wallets', 'PayPay', { ...basic, categories: ['Nowhere'] })).toMatch(/Nowhere/);
		const goal = { ...basic, kind: 'goal', goal_amount: 100000, goal_date: '2027-12-31' };
		expect(problems('wallets', 'Fund', { ...goal, categories: ['Eating out'] })).toMatch(/income/);
	});

	it('a category parent must be top level and of the same kind', () => {
		expect(problems('categories', 'Groceries', { kind: 'expense', parent: 'Food', budget: 30000 })).toBe('');
		expect(problems('categories', 'Snacks', { kind: 'expense', parent: 'Eating out' })).toMatch(/two levels/);
		expect(problems('categories', 'Bonus', { kind: 'income', parent: 'Food' })).toMatch(/kind|expense/);
	});

	it('a recurring item must fit its wallet and category', () => {
		const rent = { mode: 'auto', type: 'expense', wallet: 'Yucho', amount: 85000, category: 'Food', every: 'month', interval: 1, start: '2026-12-27', next: '2026-12-27', id: 'RC-a1b2c3d4e5' };
		expect(problems('recurring', 'Rent', rent)).toBe('');
		expect(problems('recurring', 'Rent', { ...rent, category: 'Salary' })).toMatch(/income/);
		expect(problems('recurring', 'Rent', { ...rent, wallet: 'Travel fund' })).toMatch(/Travel fund/);
	});
});

describe('newEntityProblems when renaming', () => {
	it('the wallet keeps its own name or takes a new free one', () => {
		const yucho = { kind: 'basic', currency: 'JPY', opening_balance: 0, opening_date: '2026-11-01' };
		expect(newEntityProblems('wallets', 'Yucho', yucho, snap, currencies, 'Yucho')).toEqual([]);
		expect(newEntityProblems('wallets', 'Japan Post', yucho, snap, currencies, 'Yucho')).toEqual([]);
		expect(newEntityProblems('wallets', 'Travel fund', yucho, snap, currencies, 'Yucho').join()).toMatch(/already/);
	});
});

describe('categoryEditProblems', () => {
	it('Eating out may move under another top-level category but not under itself', () => {
		expect(categoryEditProblems('Eating out', 'Food', snap)).toEqual([]);
		expect(categoryEditProblems('Eating out', undefined, snap)).toEqual([]);
		expect(categoryEditProblems('Eating out', 'Eating out', snap).join()).toMatch(/itself/);
	});

	it('Food has a child, so it cannot get a parent', () => {
		expect(categoryEditProblems('Food', 'Salary', snap).join()).toMatch(/child/);
	});
});

describe('walletEditProblems', () => {
	const used = buildSnapshot([wallet('PayPay'), category('Eating out'), tx({ wallet: L('PayPay'), amount: 1280, category: L('Eating out', 'categories') })], []);

	it('currency and kind are fixed once the wallet has transactions (lunch 1,280 JPY)', () => {
		expect(walletEditProblems('PayPay', { kind: 'basic', currency: 'JPY' }, used)).toEqual([]);
		expect(walletEditProblems('PayPay', { kind: 'basic', currency: 'VND' }, used).join()).toMatch(/currency/);
		expect(walletEditProblems('PayPay', { kind: 'goal', currency: 'JPY' }, used).join()).toMatch(/kind/);
	});

	it('a wallet with no transactions may still change both', () => {
		expect(walletEditProblems('Yucho', { kind: 'goal', currency: 'VND' }, snap)).toEqual([]);
	});
});

describe('walletCategoryProblems', () => {
	it('PayPay may use Eating out and Salary; a missing category is refused', () => {
		expect(walletCategoryProblems('Yucho', ['Eating out', 'Salary'], snap)).toEqual([]);
		expect(walletCategoryProblems('Yucho', ['Nowhere'], snap).join()).toMatch(/Nowhere/);
	});

	it('a goal wallet only takes income categories', () => {
		expect(walletCategoryProblems('Travel fund', ['Salary'], snap)).toEqual([]);
		expect(walletCategoryProblems('Travel fund', ['Food'], snap).join()).toMatch(/income/);
	});
});

describe('entityProperties', () => {
	it('a list of categories becomes a list of links', () => {
		expect(entityProperties({ categories: ['Food', 'Salary'], icon: '💳' }, (n) => `x/${n}`)).toEqual([
			['categories', ['[[x/Food]]', '[[x/Salary]]']],
			['icon', '💳'],
		]);
	});

	it('wraps link fields, drops empty values, keeps order', () => {
		expect(entityProperties({ kind: 'expense', parent: 'Food', budget: undefined, icon: '' }, (n) => n)).toEqual([
			['kind', 'expense'],
			['parent', { link: 'Food' }],
		]);
	});
});
