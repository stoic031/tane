import { Notice, setIcon } from 'obsidian';
import { walletBalance } from '../core/calc/balance';
import { categoryChoices, walletChoices } from '../core/choices';
import type { EntityFields, EntityFolder } from '../core/entities';
import { FX_HEADER, fxCsvLine } from '../core/fx';
import { formatMoney } from '../core/money';
import { currencyOf } from '../core/settings';
import type { TxType } from '../core/types';
import type TanePlugin from '../main';
import { type Field, FormModal, type Page } from './form-modal';
import { t } from './i18n';
import { ChoicePicker } from './pickers';
import { todayLocal } from './time';

interface Tile {
	icon: string;
	label: string;
	run: () => unknown;
}

/** Every "add" action and a few tools, the first screen of the Tane panel (docs/ui.md § Dashboard). */
export class Dashboard {
	private el!: HTMLElement;

	constructor(
		private readonly plugin: TanePlugin,
		private readonly showSummary: () => void,
	) {}

	private get app() {
		return this.plugin.app;
	}

	render(el: HTMLElement): void {
		this.el = el;
		const p = this.plugin;
		const tx = (type: TxType) => () => p.openAddModal({ type, date: todayLocal() });
		this.section(t.addSection, [
			{ icon: 'layout-dashboard', label: t.tiles.summary, run: this.showSummary },
			{ icon: 'receipt', label: t.tiles.transaction, run: tx('expense') },
			{ icon: 'arrow-left-right', label: t.tiles.transfer, run: tx('transfer') },
			{ icon: 'wallet', label: t.tiles.wallet, run: () => this.entity('wallets') },
			{ icon: 'tag', label: t.tiles.category, run: () => this.entity('categories') },
			{ icon: 'gauge', label: t.tiles.budget, run: () => this.budget() },
			{ icon: 'user', label: t.tiles.person, run: () => this.entity('people') },
			{ icon: 'repeat', label: t.tiles.recurring, run: () => this.entity('recurring') },
		]);
		this.section(t.toolsSection, [
			{ icon: 'banknote', label: t.tiles.rate, run: () => this.rate() },
			{ icon: 'refresh-cw', label: t.tiles.fetchRates, run: () => p.runFxJob(true) },
			{ icon: 'download', label: t.tiles.exportCsv, run: () => p.exportCsv() },
			{ icon: 'settings', label: t.tiles.settings, run: () => this.openSettings() },
		]);
	}

	private section(title: string, tiles: Tile[]): void {
		this.el.createEl('h6', { cls: 'tane-dashboard-heading', text: title });
		const grid = this.el.createDiv({ cls: 'tane-dashboard' });
		for (const tile of tiles) {
			const b = grid.createEl('button', { cls: 'tane-tile', attr: { 'aria-label': tile.label } });
			setIcon(b.createDiv({ cls: 'tane-tile-icon' }), tile.icon);
			b.createDiv({ cls: 'tane-tile-label', text: tile.label });
			b.addEventListener('click', () => void tile.run());
		}
	}

	private get snap() {
		return this.plugin.index.snapshot;
	}

	/** New wallet, category, person or recurring note; required fields only, then the note opens. */
	private entity(folder: EntityFolder): void {
		const s = this.snap;
		const settings = this.plugin.settings;
		const name: Field = { key: 'name', label: t.form.name, type: 'text' };
		const date = (key: string, label: string): Field => ({ key, label, type: 'date' });
		const num = (key: string, label: string, desc?: string): Field => ({ key, label, type: 'number', desc });
		const options = (list: readonly string[], labels: Record<string, string>) => Object.fromEntries(list.map((x) => [x, labels[x] ?? x]));
		const wallets = (type: TxType, kind?: string) => walletChoices(s, type).filter((c) => !kind || s.wallets[c.name]?.kind === kind);
		const pick = (key: string, label: string, choices: ReturnType<typeof walletChoices>, wallet: boolean): Field => ({
			key,
			label,
			type: 'pick',
			choices,
			placeholder: wallet ? t.pickWallet : t.pickCategory,
			empty: wallet ? t.noWallets : t.noCategories,
		});

		const icon: Field = { key: 'icon', label: t.form.icon, type: 'text' };
		const usedBy = (kind: unknown) =>
			Object.values(s.wallets)
				.filter((w) => !w.archived && w.categories.length > 0 && (kind === 'income' || w.kind !== 'goal'))
				.map((w) => ({ name: w.name, label: w.icon ? `${w.icon} ${w.name}` : w.name }));

		const forms: Record<EntityFolder, { values: EntityFields; fields: (v: EntityFields) => Field[] }> = {
			wallets: {
				values: { kind: 'basic', currency: settings.baseCurrency, opening_balance: 0, opening_date: todayLocal() },
				fields: (v) => [
					name,
					{ key: 'kind', label: t.form.kind, type: 'select', options: t.form.walletKinds },
					{ key: 'currency', label: t.form.currency, type: 'select', options: options(settings.currencies.map((c) => c.code), {}) },
					num('opening_balance', t.form.openingBalance, v.kind === 'credit' ? t.form.owedIsNegative : undefined),
					date('opening_date', t.form.openingDate),
					...this.kindFields(v),
					icon,
					this.categoryChecks(v.kind === 'goal', t.form.noneMeansAll),
				],
			},
			categories: {
				values: { kind: 'expense', used_by: usedBy('expense').map((c) => c.name) },
				fields: (v) => [
					name,
					{ key: 'kind', label: t.form.kind, type: 'select', options: { expense: t.types.expense, income: t.types.income } },
					pick('parent', t.form.parent, categoryChoices(s, undefined, v.kind === 'income' ? 'income' : 'expense').filter((c) => !s.categories[c.name]?.parent), false),
					...(v.kind === 'expense' ? [num('budget', t.form.budget, settings.baseCurrency)] : []),
					icon,
					{ key: 'used_by', label: t.form.usedBy, type: 'checks', desc: t.form.usedByDesc, groups: [{ label: '', choices: usedBy(v.kind) }] },
				],
			},
			people: { values: {}, fields: () => [name] },
			recurring: {
				values: { mode: 'auto', type: 'expense', every: 'month', interval: 1, start: todayLocal() },
				fields: (v) => {
					const type = (v.type ?? 'expense') as TxType;
					return [
						name,
						{ key: 'mode', label: t.form.mode, type: 'select', options: t.form.modes },
						{ key: 'type', label: t.form.type, type: 'select', options: options(['expense', 'income', 'transfer'], t.types) },
						pick('wallet', t.wallet, wallets(type), true),
						num('amount', t.amount),
						...(type === 'transfer'
							? [pick('to_wallet', t.toWallet, wallets('transfer').filter((c) => c.name !== v.wallet), true), num('to_amount', t.toAmount, t.form.sameIfEmpty)]
							: [pick('category', t.category, categoryChoices(s, v.wallet as string | undefined, type === 'income' ? 'income' : 'expense'), false)]),
						{ key: 'every', label: t.form.every, type: 'select', options: t.form.everyUnits },
						num('interval', t.form.interval),
						date('start', t.form.start),
					];
				},
			},
		};

		const f = forms[folder];
		const create: Page = {
			label: t.form.newTab,
			values: f.values,
			fields: f.fields,
			submit: async ({ name: n, used_by, ...rest }) => {
				if (folder === 'recurring' && rest.type === 'transfer') rest.to_amount ??= rest.amount;
				if (folder === 'recurring' && rest.type !== 'transfer') delete rest.to_wallet;
				if (folder === 'wallets' && rest.kind === 'goal' && Array.isArray(rest.categories)) {
					rest.categories = rest.categories.filter((c) => s.categories[c]?.kind === 'income');
				}
				const name = String(n ?? '').trim();
				const r = await this.plugin.writer.createEntity(folder, name, rest);
				if (r.ok && folder === 'categories' && Array.isArray(used_by)) await this.addToWallets(name, used_by, usedBy(rest.kind).map((c) => c.name));
				return r;
			},
			onDone: async (path) => {
				new Notice(t.created(path.split('/').pop()?.replace(/\.md$/, '') ?? path));
				const file = this.app.vault.getFileByPath(path);
				if (file) await this.app.workspace.getLeaf(false).openFile(file);
			},
		};
		const tabs = folder === 'wallets' ? this.editWalletPage() : folder === 'categories' ? this.editCategoryPage() : undefined;
		new FormModal(this.plugin, t.form.titles[folder], create, ...(tabs ? [tabs] : [])).open();
	}

	/** Expense and income toggles; a goal wallet only gets income. */
	private categoryChecks(goal: boolean, desc: string): Field {
		const s = this.snap;
		return {
			key: 'categories',
			label: t.form.categories,
			type: 'checks',
			desc,
			groups: [
				...(goal ? [] : [{ label: t.types.expense, choices: categoryChoices(s, undefined, 'expense') }]),
				{ label: t.types.income, choices: categoryChoices(s, undefined, 'income') },
			],
		};
	}

	/** A new category joins the lists of the chosen wallets (wallets without a list use every category already). */
	private async addToWallets(category: string, chosen: string[], allowed: string[]): Promise<void> {
		await this.plugin.index.rebuild();
		const s = this.snap;
		for (const name of chosen.filter((w) => allowed.includes(w))) {
			const w = s.wallets[name];
			if (!w) continue;
			const r = await this.plugin.writer.setWalletCategories(name, [...w.categories, category]);
			if (!r.ok) new Notice(`${name}: ${r.problems.join(' · ')}`);
		}
	}

	/** Second tab of the category modal: name, parent and icon; the kind never changes. */
	private editCategoryPage(): Page | undefined {
		const s = this.snap;
		const all = [...categoryChoices(s, undefined, 'expense'), ...categoryChoices(s, undefined, 'income')];
		if (!all.length) return undefined;
		const load = (v: EntityFields, name: string) => {
			const c = s.categories[name];
			if (!c) return;
			for (const k of Object.keys(v)) delete v[k];
			Object.assign(v, { __self: name, category: name, name, parent: c.parent, icon: c.icon });
		};
		const values: EntityFields = {};
		load(values, all[0]!.name);
		return {
			label: t.form.editTab,
			values,
			fields: (v) => {
				if (v.category !== undefined && v.category !== v.__self) load(v, String(v.category));
				const self = String(v.__self);
				const c = s.categories[self];
				const hasChildren = Object.values(s.categories).some((x) => x.parent === self);
				const parents = c ? categoryChoices(s, undefined, c.kind).filter((x) => x.name !== self && !s.categories[x.name]?.parent) : [];
				return [
					{ key: 'category', label: t.category, type: 'select', options: Object.fromEntries(all.map((x) => [x.name, x.label])) },
					{ key: 'name', label: t.form.name, type: 'text' },
					...(hasChildren ? [] : [{ key: 'parent', label: t.form.parent, type: 'pick', choices: parents, placeholder: t.pickCategory, empty: t.noCategories } as Field]),
					{ key: 'icon', label: t.form.icon, type: 'text' },
				];
			},
			submit: ({ __self, name, parent, icon }) =>
				this.plugin.writer.updateCategory(String(__self), {
					newName: typeof name === 'string' ? name : undefined,
					parent: typeof parent === 'string' ? parent : undefined,
					icon: typeof icon === 'string' ? icon : undefined,
				}),
			onDone: (path) => new Notice(t.saved(path.split('/').pop()?.replace(/\.md$/, '') ?? path, t.form.editTab)),
		};
	}

	/** Rows only a credit card or a savings goal has (shared by both wallet tabs). */
	private kindFields(v: EntityFields): Field[] {
		const s = this.snap;
		const num = (key: string, label: string): Field => ({ key, label, type: 'number' });
		if (v.kind === 'credit') {
			const basic = walletChoices(s, 'expense').filter((c) => s.wallets[c.name]?.kind === 'basic' && c.name !== v.__self);
			return [
				num('statement_day', t.form.statementDay),
				num('payment_day', t.form.paymentDay),
				{ key: 'pay_from', label: t.form.payFrom, type: 'pick', choices: basic, placeholder: t.pickWallet, empty: t.noWallets },
				num('credit_limit', t.form.creditLimit),
			];
		}
		if (v.kind === 'goal') return [num('goal_amount', t.form.goalAmount), { key: 'goal_date', label: t.form.goalDate, type: 'date' }];
		return [];
	}

	/** Second tab of the wallet modal: edit an existing wallet, or move money out of it. */
	private editWalletPage(): Page | undefined {
		const s = this.snap;
		const settings = this.plugin.settings;
		const wallets = Object.values(s.wallets)
			.filter((w) => !w.archived)
			.map((w) => [w.name, w.icon ? `${w.icon} ${w.name}` : w.name] as const);
		if (!wallets.length) return undefined;
		const used = (name: string) => s.transactions.some((x) => x.wallet === name || x.toWallet === name);
		const load = (v: EntityFields, name: string) => {
			const w = s.wallets[name];
			if (!w) return;
			for (const k of Object.keys(v)) delete v[k];
			Object.assign(v, {
				__self: name,
				wallet: name,
				name,
				kind: w.kind,
				currency: w.currency,
				opening_balance: w.openingBalance,
				opening_date: w.openingDate,
				balance: walletBalance(w, s.transactions),
				icon: w.icon,
				statement_day: w.statementDay,
				payment_day: w.paymentDay,
				pay_from: w.payFrom,
				credit_limit: w.creditLimit,
				goal_amount: w.goalAmount,
				goal_date: w.goalDate,
				categories: w.categories.length
					? [...w.categories]
					: Object.values(s.categories)
							.filter((c) => !c.archived && (w.kind !== 'goal' || c.kind === 'income'))
							.map((c) => c.name),
			});
		};
		const values: EntityFields = {};
		load(values, wallets[0]![0]);
		return {
			label: t.form.editTab,
			values,
			fields: (v) => {
				if (v.wallet !== undefined && v.wallet !== v.__self) load(v, String(v.wallet));
				const self = String(v.__self);
				const fixed = used(self);
				const w = s.wallets[self];
				return [
					{ key: 'wallet', label: t.wallet, type: 'select', options: Object.fromEntries(wallets) },
					{ key: 'name', label: t.form.name, type: 'text' },
					...(fixed
						? []
						: ([
								{ key: 'kind', label: t.form.kind, type: 'select', options: t.form.walletKinds },
								{ key: 'currency', label: t.form.currency, type: 'select', options: Object.fromEntries(settings.currencies.map((c) => [c.code, c.code])) },
							] as Field[])),
					{ key: 'balance', label: t.form.currentBalance, type: 'number', desc: fixed && w ? `${w.currency} · ${t.form.fixedOnceUsed(t.form.walletKinds[w.kind] ?? w.kind)}` : String(v.currency) },
					{ key: 'icon', label: t.form.icon, type: 'text' },
					...this.kindFields(v),
					this.categoryChecks(v.kind === 'goal', t.form.noneMeansAll),
				];
			},
			submit: ({ __self, wallet: _w, name, balance, ...fields }) => {
				if (fields.kind === 'goal' && Array.isArray(fields.categories)) fields.categories = fields.categories.filter((c) => s.categories[c]?.kind === 'income');
				return this.plugin.writer.updateWallet(String(__self), {
					newName: typeof name === 'string' ? name : undefined,
					fields,
					balance: typeof balance === 'number' ? balance : undefined,
				});
			},
			onDone: (path) => new Notice(t.saved(path.split('/').pop()?.replace(/\.md$/, '') ?? path, t.form.editTab)),
			actions: [
				{
					label: t.tiles.transferOut,
					run: (v) => this.plugin.openAddModal({ type: 'transfer', wallet: String(v.__self), date: todayLocal() }),
				},
			],
		};
	}

	/** Pick an expense category, then set its budget per period. */
	private budget(): void {
		const s = this.snap;
		const base = currencyOf(this.plugin.settings, this.plugin.settings.baseCurrency);
		new ChoicePicker(this.app, categoryChoices(s, undefined, 'expense'), t.pickCategory, t.noCategories, (name) => {
			const cat = s.categories[name];
			if (!cat) return;
			let set: number | undefined;
			new FormModal(this.plugin, `${t.tiles.budget} · ${name}`, {
				label: t.tiles.budget,
				values: { budget: cat.budget },
				fields: () => [{ key: 'budget', label: t.form.budget, type: 'number', desc: `${base.code} · ${t.form.emptyRemoves}` }],
				submit: async ({ budget }) => {
					if (budget !== undefined && (typeof budget !== 'number' || budget < 0)) return { ok: false, problems: [t.form.badNumber] };
					set = budget;
					await this.plugin.writer.setProperties(cat.path, { budget });
					return { ok: true, path: cat.path };
				},
				onDone: () => new Notice(t.budgetSet(name, set === undefined ? '—' : formatMoney(set, base))),
			}).open();
		}).open();
	}

	/** Add an exchange rate by hand (same as in settings; manual rates win over fetched ones). */
	private rate(): void {
		const codes = this.plugin.settings.currencies.map((c) => c.code);
		const base = this.plugin.settings.baseCurrency;
		const opts = Object.fromEntries(codes.map((c) => [c, c]));
		new FormModal(this.plugin, t.tiles.rate, {
			label: t.tiles.rate,
			values: { from: base, to: codes.find((c) => c !== base) ?? base, date: todayLocal() },
			fields: () => [
				{ key: 'from', label: t.form.from, type: 'select', options: opts },
				{ key: 'to', label: t.form.to, type: 'select', options: opts },
				{ key: 'rate', label: t.form.rate, type: 'number', desc: t.form.rateDesc },
				{ key: 'date', label: t.date, type: 'date' },
			],
			submit: async ({ from, to, rate, date }) => {
				if (typeof rate !== 'number' || rate <= 0 || from === to || !date) return { ok: false, problems: [t.form.badRate] };
				const path = this.plugin.index.paths.fxRates;
				await this.plugin.writer.appendFile(path, FX_HEADER, fxCsvLine({ date: String(date), pair: `${String(from)}${String(to)}`, rate, source: 'manual' }));
				return { ok: true, path };
			},
			onDone: () => new Notice(t.form.rateAdded),
		}).open();
	}

	private openSettings(): void {
		// ponytail: app.setting is not in the public API; the settings tab is still reachable by hand if it changes.
		const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
		setting?.open();
		setting?.openTabById(this.plugin.manifest.id);
	}
}
