import { Notice, setIcon } from 'obsidian';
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
					...(v.kind === 'credit'
						? [num('statement_day', t.form.statementDay), num('payment_day', t.form.paymentDay), pick('pay_from', t.form.payFrom, wallets('expense', 'basic'), true)]
						: []),
					...(v.kind === 'goal' ? [num('goal_amount', t.form.goalAmount), date('goal_date', t.form.goalDate)] : []),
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
			label: t.form.newWalletTab,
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
		const tabs = folder === 'wallets' ? this.walletCategoriesPage() : undefined;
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

	/** Second tab of the wallet modal: choose a wallet, then switch its categories on or off (D-002). */
	private walletCategoriesPage(): Page | undefined {
		const s = this.snap;
		const wallets = walletChoices(s, 'income');
		if (!wallets.length) return undefined;
		const defaults = (name: string) => {
			const w = s.wallets[name];
			if (!w) return [];
			if (w.categories.length) return [...w.categories];
			return Object.values(s.categories).filter((c) => !c.archived && (w.kind !== 'goal' || c.kind === 'income')).map((c) => c.name);
		};
		let loaded = '';
		return {
			label: t.tiles.walletCategories,
			values: { wallet: wallets[0]?.name },
			fields: (v) => {
				const name = String(v.wallet);
				// A newly selected wallet starts from its own list.
				if (name !== loaded) {
					v.categories = defaults(name);
					loaded = name;
				}
				return [
					{ key: 'wallet', label: t.wallet, type: 'select', options: Object.fromEntries(wallets.map((c) => [c.name, c.label])) },
					this.categoryChecks(s.wallets[name]?.kind === 'goal', t.form.noneMeansAll),
				];
			},
			submit: ({ wallet, categories }) => this.plugin.writer.setWalletCategories(String(wallet), Array.isArray(categories) ? categories : []),
			onDone: () => new Notice(t.saved(loaded, t.tiles.walletCategories)),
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
