import { describe, expect, it } from 'vitest';
import { setup } from './setup';

describe('Writer.createTransaction', () => {
	it('lunch 1,280 JPY: writes the note at transactions/YYYY/MM and it round-trips', async () => {
		const { app, index, writer } = await setup();
		const r = await writer.createTransaction({ type: 'expense', date: '2026-11-24', wallet: 'PayPay', amount: 1280, category: 'Eating out', merchant: 'Lawson', note: 'Lunch' });
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.path).toMatch(/^Tane\/transactions\/2026\/11\/2026-11-24 TX-[a-z0-9]{10}\.md$/);
		expect(app.fm(r.path)).toMatchObject({ type: 'expense', wallet: '[[PayPay]]', category: '[[Eating out]]', amount: 1280, currency: 'JPY', fx_rate: 1, amount_base: 1280 });
		const s = await index.rebuild();
		expect(s.problems).toEqual([]);
		expect(s.transactions).toHaveLength(1);
	});

	it('freezes amount_base from the rate on the date for a VND wallet', async () => {
		const { app, writer } = await setup();
		const r = await writer.createTransaction({ type: 'income', date: '2026-11-24', wallet: 'VN Bank', amount: 1_750_000, category: 'Salary' });
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(app.fm(r.path)).toMatchObject({ currency: 'VND', amount_base: 10000 });
	});

	it('refuses with a message and writes nothing when a rule fails', async () => {
		const { app, writer } = await setup();
		const before = app.contents.size;
		const r = await writer.createTransaction({ type: 'expense', date: '2026-11-24', wallet: 'PayPay', amount: 100, category: 'Salary' });
		expect(r.ok).toBe(false);
		expect(!r.ok && r.problems.join(' ')).toMatch(/Salary/);
		expect(app.contents.size).toBe(before);
	});

	it('the same deterministic id twice creates one note (two devices)', async () => {
		const { app, writer } = await setup();
		const input = { type: 'expense' as const, date: '2026-11-24', wallet: 'PayPay', amount: 1, category: 'Eating out', id: 'TX-samesame01' };
		await writer.createTransaction(input);
		const second = await writer.createTransaction(input);
		expect(second.ok && second.existed).toBe(true);
		expect([...app.contents.keys()].filter((p) => p.includes('TX-samesame01'))).toHaveLength(1);
	});
});

describe('Writer.createTransfer', () => {
	it('100,000 JPY → 17,500,000 VND with a 1,500 fee: two notes in one group', async () => {
		const { app, index, writer } = await setup({ feeCategory: 'Fees' });
		const r = await writer.createTransfer({ type: 'transfer', date: '2026-11-24', wallet: 'Yucho', amount: 100000, toWallet: 'VN Bank', toAmount: 17_500_000 }, 1500);
		expect(r.ok).toBe(true);
		const s = await index.rebuild();
		expect(s.problems).toEqual([]);
		expect(s.transactions.map((t) => t.type).sort()).toEqual(['expense', 'transfer']);
		const [a, b] = s.transactions;
		expect(a!.group).toBeDefined();
		expect(a!.group).toBe(b!.group);
		expect(app.fm(s.transactions.find((t) => t.type === 'transfer')!.path).to_amount).toBe(17_500_000);
	});

	it('cross-currency transfer without the amount received is refused', async () => {
		const { writer } = await setup();
		const r = await writer.createTransfer({ type: 'transfer', date: '2026-11-24', wallet: 'Yucho', amount: 100000, toWallet: 'VN Bank' });
		expect(r.ok).toBe(false);
	});
});

describe('Writer.updateTransaction', () => {
	it('moving the date to another month moves the file and keeps id and created', async () => {
		const { app, index, writer } = await setup();
		const r = await writer.createTransaction({ type: 'expense', date: '2026-11-24', wallet: 'PayPay', amount: 1280, category: 'Eating out' });
		await index.rebuild();
		if (!r.ok) throw new Error('create failed');
		const id = app.fm(r.path).id;
		const u = await writer.updateTransaction(r.path, { type: 'expense', date: '2026-12-02', wallet: 'PayPay', amount: 1300, category: 'Eating out' });
		expect(u.ok && u.path).toBe(`Tane/transactions/2026/12/2026-12-02 ${String(id)}.md`);
		if (!u.ok) return;
		expect(app.fm(u.path)).toMatchObject({ id, amount: 1300, created: '2026-11-24T12:32:05' });
		expect(app.contents.has(r.path)).toBe(false);
	});

	it('editing through the modal draft keeps tags, group and the note body', async () => {
		const { app, index, writer } = await setup();
		const r = await writer.createTransaction({ type: 'expense', date: '2026-11-24', wallet: 'PayPay', amount: 1280, category: 'Eating out', tags: ['okinawa-2027'], group: 'G-keepme0001' }, 'Receipt photo here\n');
		if (!r.ok) throw new Error('create failed');
		const s = await index.rebuild();
		const { draftFromTransaction } = await import('../../src/core/draft');
		const d = draftFromTransaction(s.transactions[0]!);
		const u = await writer.updateTransaction(r.path, { ...d, amount: 1500, wallet: d.wallet! });
		if (!u.ok) throw new Error('update failed');
		expect(app.fm(u.path)).toMatchObject({ amount: 1500, tags: ['okinawa-2027'], group: 'G-keepme0001' });
		expect(app.contents.get(u.path)).toContain('Receipt photo here');
	});
});

describe('Writer review and trash', () => {
	it('confirming removes review; trash goes to the Obsidian trash', async () => {
		const { app, writer } = await setup();
		const r = await writer.createTransaction({ type: 'expense', date: '2026-11-24', wallet: 'PayPay', amount: 1, category: 'Eating out', review: true });
		if (!r.ok) throw new Error('create failed');
		expect(app.fm(r.path).review).toBe(true);
		await writer.confirmReview(r.path);
		expect(app.fm(r.path).review).toBeUndefined();
		await writer.trash(r.path);
		expect(app.trashed).toEqual([r.path]);
	});
});

describe('Writer.createEntity', () => {
	it('a credit card note with a link to the wallet it is paid from', async () => {
		const { app, index, writer } = await setup();
		const r = await writer.createEntity('wallets', 'Rakuten Card', { kind: 'credit', currency: 'JPY', opening_balance: 0, opening_date: '2026-11-01', statement_day: 31, payment_day: 27, pay_from: 'Yucho' });
		expect(r).toEqual({ ok: true, path: 'Tane/wallets/Rakuten Card.md' });
		expect(app.fm('Tane/wallets/Rakuten Card.md')).toMatchObject({ kind: 'credit', statement_day: 31, pay_from: '[[Yucho]]' });
		const s = await index.rebuild();
		expect(s.problems).toEqual([]);
		expect(s.wallets['Rakuten Card']?.payFrom).toBe('Yucho');
	});

	it('a recurring item gets an RC id and next = start', async () => {
		const { app, index, writer } = await setup();
		const r = await writer.createEntity('recurring', 'Rent', { mode: 'auto', type: 'expense', wallet: 'Yucho', amount: 85000, category: 'Fees', every: 'month', interval: 1, start: '2026-12-27' });
		expect(r.ok).toBe(true);
		expect(app.fm('Tane/recurring/Rent.md')).toMatchObject({ id: expect.stringMatching(/^RC-[a-z0-9]{10}$/), next: '2026-12-27', wallet: '[[Yucho]]' });
		expect((await index.rebuild()).problems).toEqual([]);
	});

	it('a new wallet with its own categories', async () => {
		const { app, index, writer } = await setup();
		await writer.createEntity('wallets', 'Cash', { kind: 'basic', currency: 'JPY', opening_balance: 5000, opening_date: '2026-11-01', categories: ['Eating out', 'Salary'], icon: '💴' });
		expect(app.fm('Tane/wallets/Cash.md')).toMatchObject({ categories: ['[[Eating out]]', '[[Salary]]'], icon: '💴' });
		expect((await index.rebuild()).wallets.Cash?.categories).toEqual(['Eating out', 'Salary']);
	});

	it('a duplicate name writes nothing', async () => {
		const { app, writer } = await setup();
		const before = app.contents.size;
		const r = await writer.createEntity('people', 'Minh', {});
		expect(r.ok).toBe(false);
		expect(app.contents.size).toBe(before);
	});
});

describe('Writer.setWalletCategories', () => {
	it('PayPay: Eating out → Eating out and Fees; empty removes the list', async () => {
		const { app, index, writer } = await setup();
		expect((await writer.setWalletCategories('PayPay', ['Eating out', 'Fees'])).ok).toBe(true);
		expect(app.fm('Tane/wallets/PayPay.md').categories).toEqual(['[[Eating out]]', '[[Fees]]']);
		expect((await index.rebuild()).wallets.PayPay?.categories).toEqual(['Eating out', 'Fees']);
		await writer.setWalletCategories('PayPay', []);
		expect(app.fm('Tane/wallets/PayPay.md').categories).toBeUndefined();
	});

	it('a missing category writes nothing', async () => {
		const { app, writer } = await setup();
		expect((await writer.setWalletCategories('PayPay', ['Nowhere'])).ok).toBe(false);
		expect(app.fm('Tane/wallets/PayPay.md').categories).toEqual(['[[Eating out]]']);
	});
});

describe('Writer.updateWallet', () => {
	const lunch = { type: 'expense' as const, date: '2026-11-24', wallet: 'PayPay', amount: 1280, category: 'Eating out' };

	it('rename keeps every transaction link (even with Obsidian link updates off)', async () => {
		const { app, index, writer } = await setup();
		await writer.createTransaction(lunch);
		await index.rebuild();
		const r = await writer.updateWallet('PayPay', { newName: 'PayPay 2', fields: { kind: 'basic', currency: 'JPY', opening_balance: 10000, opening_date: '2026-11-01', categories: ['Eating out'] } });
		expect(r).toEqual({ ok: true, path: 'Tane/wallets/PayPay 2.md' });
		const s = await index.rebuild();
		expect(s.problems).toEqual([]);
		expect(s.transactions[0]?.wallet).toBe('PayPay 2');
		expect(app.contents.has('Tane/wallets/PayPay.md')).toBe(false);
	});

	it('a new balance on a used wallet writes an adjust of the difference', async () => {
		const { index, writer } = await setup();
		await writer.createTransaction(lunch);
		await index.rebuild();
		// 10,000 − 1,280 = 8,720 → 5,000: adjust −3,720
		const r = await writer.updateWallet('PayPay', { fields: { kind: 'basic', currency: 'JPY', opening_balance: 10000, opening_date: '2026-11-01' }, balance: 5000 });
		expect(r.ok).toBe(true);
		const s = await index.rebuild();
		expect(s.transactions.find((t) => t.type === 'adjust')?.amount).toBe(-3720);
	});

	it('an unused wallet gets a new opening balance instead', async () => {
		const { app, writer } = await setup();
		await writer.updateWallet('Yucho', { fields: { kind: 'basic', currency: 'JPY', opening_balance: 300000, opening_date: '2026-11-01' }, balance: 250000 });
		expect(app.fm('Tane/wallets/Yucho.md').opening_balance).toBe(250000);
	});

	it('changing the currency of a used wallet writes nothing', async () => {
		const { app, index, writer } = await setup();
		await writer.createTransaction(lunch);
		await index.rebuild();
		const r = await writer.updateWallet('PayPay', { newName: 'X', fields: { kind: 'basic', currency: 'VND', opening_balance: 10000, opening_date: '2026-11-01' } });
		expect(r.ok).toBe(false);
		expect(app.fm('Tane/wallets/PayPay.md').currency).toBe('JPY');
	});
});

describe('Writer.updateCategory', () => {
	it('Eating out → Dining keeps transaction, wallet list and child parent links', async () => {
		const { app, index, writer } = await setup();
		app.note('Tane/categories/Ramen.md', { kind: 'expense', parent: '[[Eating out]]' });
		await writer.createTransaction({ type: 'expense', date: '2026-11-24', wallet: 'PayPay', amount: 1280, category: 'Eating out' });
		await index.rebuild();
		const r = await writer.updateCategory('Eating out', { newName: 'Dining', icon: '🍽' });
		expect(r).toEqual({ ok: true, path: 'Tane/categories/Dining.md' });
		const s = await index.rebuild();
		expect(s.problems).toEqual([]);
		expect(s.transactions[0]?.category).toBe('Dining');
		expect(s.wallets.PayPay?.categories).toEqual(['Dining']);
		expect(s.categories.Ramen?.parent).toBe('Dining');
		expect(s.categories.Dining?.icon).toBe('🍽');
	});

	it('moves under a parent and clears the icon', async () => {
		const { app, index, writer } = await setup();
		await writer.updateCategory('Fees', { parent: 'Eating out', icon: '💸' });
		await writer.updateCategory('Fees', { parent: 'Eating out' });
		expect(app.fm('Tane/categories/Fees.md')).toEqual({ kind: 'expense', parent: '[[Eating out]]' });
		expect((await index.rebuild()).problems).toEqual([]);
	});

	it('a kind mismatch with the parent writes nothing', async () => {
		const { app, writer } = await setup();
		expect((await writer.updateCategory('Salary', { parent: 'Eating out' })).ok).toBe(false);
		expect(app.fm('Tane/categories/Salary.md').parent).toBeUndefined();
	});
});

describe('Writer.updateBudget', () => {
	it('Eating out 40,000 → 45,000 for PayPay only; the note keeps its name', async () => {
		const { app, index, writer } = await setup();
		const path = 'Tane/budgets/Eating out · month.md';
		const r = await writer.updateBudget('Eating out · month', { category: 'Eating out', amount: 45000, period: 'month', start: '2026-11-01', wallets: ['PayPay'], repeat: true });
		expect(r).toEqual({ ok: true, path });
		expect(app.fm(path)).toEqual({ category: '[[Eating out]]', amount: 45000, period: 'month', start: '2026-11-01', wallets: ['[[PayPay]]'], repeat: true });
		expect((await index.rebuild()).budgets['Eating out · month']?.wallets).toEqual(['PayPay']);
	});

	it('an income category writes nothing', async () => {
		const { app, writer } = await setup();
		const r = await writer.updateBudget('Eating out · month', { category: 'Salary', amount: 1, period: 'month', start: '2026-11-01' });
		expect(r.ok).toBe(false);
		expect(app.fm('Tane/budgets/Eating out · month.md').amount).toBe(40000);
	});
});

describe('Writer.updatePerson', () => {
	it('Minh → Minh Nguyen keeps the lend link; archived is set', async () => {
		const { app, index, writer } = await setup();
		await writer.createTransaction({ type: 'lend', date: '2026-11-24', wallet: 'Yucho', amount: 20000, person: 'Minh' });
		await index.rebuild();
		const r = await writer.updatePerson('Minh', { newName: 'Minh Nguyen', archived: true });
		expect(r).toEqual({ ok: true, path: 'Tane/people/Minh Nguyen.md' });
		const s = await index.rebuild();
		expect(s.problems).toEqual([]);
		expect(s.transactions[0]?.person).toBe('Minh Nguyen');
		expect(s.people['Minh Nguyen']?.archived).toBe(true);
	});

	it('a taken name writes nothing', async () => {
		const { app, writer } = await setup();
		app.note('Tane/people/Lan.md', {});
		await writer.updatePerson('Minh', {});
		expect((await writer.updatePerson('Minh', { newName: 'Lan' })).ok).toBe(false);
		expect(app.contents.has('Tane/people/Minh.md')).toBe(true);
	});
});
