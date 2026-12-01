import { type App, normalizePath, TFile } from 'obsidian';
import { walletBalance } from '../core/calc/balance';
import { occurrenceAfter } from '../core/calc/recurring';
import { rateOn } from '../core/fx';
import { categoryEditProblems, type EntityFields, type EntityFolder, entityProperties, newEntityProblems, walletCategoryProblems, walletEditProblems } from '../core/entities';
import { newId } from '../core/ids';
import type { FolderKind } from '../core/parse';
import { roundTo } from '../core/money';
import type { Ymd } from '../core/period';
import { type LinkField, propertyValue, toFrontmatter, transactionProperties } from '../core/serialize';
import { currencyOf, type TaneSettings } from '../core/settings';
import { newTransactionProblems } from '../core/snapshot';
import { LOAN_TYPES, type Recurring, type Snapshot, type Transaction, type TxType } from '../core/types';
import { nowLocal } from './clock';
import { linkTo, relinked } from './links';
import { tanePaths, transactionPath } from './paths';

/** What a surface hands the writer: plain values, names instead of links. */
export interface NewTransaction {
	type: TxType;
	date: Ymd;
	wallet: string;
	amount: number;
	category?: string;
	toWallet?: string;
	toAmount?: number;
	person?: string;
	dueDate?: Ymd;
	merchant?: string;
	note?: string;
	tags?: string[];
	review?: boolean;
	recurring?: string;
	group?: string;
	/** Deterministic ids for recurring occurrences and inbox items; random otherwise. */
	id?: string;
}

export type WriteResult = { ok: true; path: string; existed?: boolean } | { ok: false; problems: string[] };

/**
 * Every write to Tane's notes (docs/architecture.md § Writing). Validates with src/core first and
 * writes nothing if a rule fails. Does not touch the index: vault events do.
 */
export class Writer {
	constructor(
		private readonly app: App,
		private readonly settings: () => TaneSettings,
		private readonly snapshot: () => Snapshot,
		private readonly now: () => string = nowLocal,
	) {}

	private get paths() {
		return tanePaths(this.settings().rootFolder);
	}

	/** Full record with frozen fx_rate and amount_base, or the problems that stop it. */
	build(input: NewTransaction, existing?: Pick<Transaction, 'id' | 'created'>): { ok: true; tx: Transaction } | { ok: false; problems: string[] } {
		const s = this.snapshot();
		const settings = this.settings();
		const wallet = s.wallets[input.wallet];
		const problems: string[] = [];
		if (!wallet) return { ok: false, problems: [`Wallet "${input.wallet}" is missing or needs review`] };
		if (!Number.isFinite(input.amount) || input.amount === 0) problems.push('Amount must be a number other than 0');
		if (input.amount < 0 && input.type !== 'expense' && input.type !== 'adjust') problems.push(`Amount must be positive for ${input.type}`);
		const fxRate = rateOn(s.fx, wallet.currency, settings.baseCurrency, input.date);
		if (fxRate === undefined) problems.push(`No exchange rate from ${wallet.currency} to ${settings.baseCurrency}; add one in Tane's settings`);
		const isLoan = LOAN_TYPES.includes(input.type);
		const toWallet = input.type === 'transfer' ? input.toWallet : undefined;
		const toCurrency = toWallet ? s.wallets[toWallet]?.currency : undefined;
		const toAmount = toWallet ? (toCurrency === wallet.currency ? (input.toAmount ?? input.amount) : input.toAmount) : undefined;
		if (toWallet && toAmount === undefined) problems.push('Enter the amount received');
		const now = this.now();
		const tx: Transaction = {
			id: existing?.id ?? input.id ?? newId('TX'),
			path: '',
			date: input.date,
			type: input.type,
			wallet: wallet.name,
			amount: input.amount,
			currency: wallet.currency,
			category: input.type === 'expense' || input.type === 'income' ? input.category : undefined,
			toWallet,
			toAmount,
			person: isLoan ? input.person : undefined,
			dueDate: input.type === 'lend' || input.type === 'borrow' ? input.dueDate : undefined,
			merchant: input.merchant?.trim() || undefined,
			note: input.note?.trim() || undefined,
			tags: input.tags ?? [],
			fxRate: fxRate ?? 1,
			amountBase: roundTo(input.amount * (fxRate ?? 1), currencyOf(settings, settings.baseCurrency).decimals),
			group: input.group,
			recurring: input.recurring,
			review: input.review ?? false,
			created: existing?.created ?? now,
			updated: now,
		};
		if ((tx.type === 'expense' || tx.type === 'income') && !tx.category) problems.push('Choose a category');
		if (isLoan && !tx.person) problems.push('Choose a person');
		problems.push(...newTransactionProblems(tx, s));
		return problems.length ? { ok: false, problems } : { ok: true, tx };
	}

	private link(name: string, folder: string, sourcePath: string): string {
		const file = this.app.vault.getFileByPath(normalizePath(`${folder}/${name}.md`));
		return file ? linkTo(this.app, file, sourcePath) : name;
	}

	private props(tx: Transaction, sourcePath: string) {
		const p = this.paths;
		const dirs: Record<LinkField, string> = { wallet: p.wallets, category: p.categories, person: p.people, recurring: p.recurring };
		return transactionProperties(tx, (name, field) => this.link(name, dirs[field], sourcePath));
	}

	private async ensureFolder(dir: string): Promise<void> {
		const parts = normalizePath(dir).split('/');
		for (let i = 1; i <= parts.length; i++) {
			const p = parts.slice(0, i).join('/');
			if (!this.app.vault.getAbstractFileByPath(p)) await this.app.vault.createFolder(p);
		}
	}

	private async create(tx: Transaction, body = ''): Promise<WriteResult> {
		const path = transactionPath(this.paths, tx.date, tx.id);
		if (this.app.vault.getAbstractFileByPath(path)) return { ok: true, path, existed: true };
		await this.ensureFolder(path.split('/').slice(0, -1).join('/'));
		await this.app.vault.create(path, toFrontmatter(this.props(tx, path)) + body);
		return { ok: true, path };
	}

	async createTransaction(input: NewTransaction, body = ''): Promise<WriteResult> {
		const r = this.build(input);
		return r.ok ? this.create(r.tx, body) : r;
	}

	/** A transfer and its optional fee (an expense in the fee category), linked by one group id. */
	async createTransfer(input: NewTransaction, fee?: number): Promise<WriteResult> {
		const group = fee ? newId('G') : undefined;
		const t = this.build({ ...input, type: 'transfer', group });
		const feeCategory = this.settings().feeCategory;
		const noFeeCategory: WriteResult = { ok: false, problems: ['Set a fee category in Tane settings first'] };
		const f = fee
			? feeCategory
				? this.build({ type: 'expense', date: input.date, wallet: input.wallet, amount: fee, category: feeCategory, group, note: input.note })
				: noFeeCategory
			: undefined;
		if (!t.ok) return t;
		if (f && !f.ok) return f;
		const result = await this.create(t.tx);
		if (f?.ok) await this.create(f.tx);
		return result;
	}

	/** Edit in place; moves the file when the date changes month. */
	async updateTransaction(path: string, input: NewTransaction): Promise<WriteResult> {
		const file = this.app.vault.getFileByPath(path);
		const old = this.snapshot().transactions.find((t) => t.path === path);
		if (!file) return { ok: false, problems: ['The transaction note no longer exists'] };
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
		const id = old?.id ?? (typeof fm.id === 'string' ? fm.id : undefined);
		const r = this.build(input, { id: id ?? newId('TX'), created: old?.created ?? (typeof fm.created === 'string' ? fm.created : undefined) });
		if (!r.ok) return r;
		const props = this.props(r.tx, path);
		await this.app.fileManager.processFrontMatter(file, (front: Record<string, unknown>) => {
			for (const [k, v] of props) {
				if (v === undefined) delete front[k];
				else front[k] = propertyValue(v);
			}
		});
		const target = transactionPath(this.paths, r.tx.date, r.tx.id);
		if (target !== path) {
			await this.ensureFolder(target.split('/').slice(0, -1).join('/'));
			await this.app.fileManager.renameFile(file, target);
		}
		return { ok: true, path: target };
	}

	/** New wallet, category, person or recurring note (docs/ui.md § Dashboard). Recurring items get an id and `next = start`. */
	async createEntity(folder: EntityFolder, name: string, fields: EntityFields): Promise<WriteResult> {
		const all = folder === 'recurring' ? { id: newId('RC'), ...fields, next: fields.start } : fields;
		const problems = newEntityProblems(folder, name, all, this.snapshot(), this.settings().currencies.map((c) => c.code));
		const path = normalizePath(`${this.paths[folder]}/${name.trim()}.md`);
		if (this.app.vault.getAbstractFileByPath(path)) problems.push(`${path} already exists`);
		if (problems.length) return { ok: false, problems };
		const link = (n: string, f: FolderKind) => this.link(n, this.paths[f as EntityFolder], path);
		await this.ensureFolder(this.paths[folder]);
		await this.app.vault.create(path, toFrontmatter(entityProperties(all, link)));
		return { ok: true, path };
	}

	/**
	 * Edit a wallet (docs/ui.md § Dashboard): balance first (as `opening_balance` while unused, else an
	 * `adjust` of the difference today), then properties, then rename with links fixed in Tane notes.
	 */
	async updateWallet(name: string, edit: { newName?: string; fields: EntityFields; balance?: number }): Promise<WriteResult> {
		const s = this.snapshot();
		const w = s.wallets[name];
		if (!w) return { ok: false, problems: [`Wallet "${name}" is missing or needs review`] };
		const newName = edit.newName?.trim() || name;
		const fields = { ...edit.fields };
		const problems = [
			...walletEditProblems(name, fields, s),
			...newEntityProblems('wallets', newName, fields, s, this.settings().currencies.map((c) => c.code), name),
		];
		const target = normalizePath(`${this.paths.wallets}/${newName}.md`);
		if (target !== w.path && this.app.vault.getAbstractFileByPath(target)) problems.push(`${target} already exists`);
		if (problems.length) return { ok: false, problems };

		const used = s.transactions.some((t) => t.wallet === name || t.toWallet === name);
		const diff = edit.balance === undefined ? 0 : roundTo(edit.balance - walletBalance(w, s.transactions), 2);
		if (diff !== 0 && !used) fields.opening_balance = roundTo(w.openingBalance + diff, 2);
		if (diff !== 0 && used) {
			const r = await this.createTransaction({ type: 'adjust', date: this.now().slice(0, 10), wallet: name, amount: diff });
			if (!r.ok) return r;
		}

		const patch: Record<string, unknown> = {};
		for (const [k, v] of entityProperties(fields, (n, f) => this.link(n, this.paths[f as EntityFolder], w.path))) patch[k] = v === undefined ? undefined : propertyValue(v);
		for (const k of ['icon', 'categories', 'statement_day', 'payment_day', 'pay_from', 'credit_limit', 'goal_amount', 'goal_date']) if (!(k in patch)) patch[k] = undefined;
		await this.setProperties(w.path, patch);

		if (target === w.path) return { ok: true, path: w.path };
		const linking = [
			...s.transactions.filter((t) => t.wallet === name || t.toWallet === name).map((t) => t.path),
			...Object.values(s.recurring).filter((r) => r.wallet === name || r.toWallet === name).map((r) => r.path),
			...Object.values(s.wallets).filter((x) => x.payFrom === name).map((x) => x.path),
			...Object.values(s.budgets).filter((b) => b.wallets.includes(name)).map((b) => b.path),
		];
		await this.renameAndRelink(w.path, target, name, linking, ['wallet', 'to_wallet', 'pay_from', 'wallets']);
		return { ok: true, path: target };
	}

	/** New budget note named "<category or All> · <period>", numbered on a clash (D-021). */
	async createBudget(fields: EntityFields): Promise<WriteResult> {
		const base = `${typeof fields.category === 'string' && fields.category ? fields.category : 'All'} · ${String(fields.period)}`;
		const taken = (n: string) => this.snapshot().budgets[n] !== undefined || this.app.vault.getAbstractFileByPath(normalizePath(`${this.paths.budgets}/${n}.md`)) !== null;
		let name = base;
		for (let i = 2; taken(name); i++) name = `${base} ${i}`;
		return this.createEntity('budgets', name, fields);
	}

	/** Replace a budget's properties; the note keeps its name (nothing links to budgets). */
	async updateBudget(name: string, fields: EntityFields): Promise<WriteResult> {
		const b = this.snapshot().budgets[name];
		if (!b) return { ok: false, problems: [`Budget "${name}" is missing or needs review`] };
		const problems = newEntityProblems('budgets', name, fields, this.snapshot(), [], name);
		if (problems.length) return { ok: false, problems };
		const patch: Record<string, unknown> = { category: undefined, end: undefined, wallets: undefined, repeat: undefined };
		for (const [k, v] of entityProperties(fields, (n, f) => this.link(n, this.paths[f as EntityFolder], b.path))) patch[k] = v === undefined ? undefined : propertyValue(v);
		await this.setProperties(b.path, patch);
		return { ok: true, path: b.path };
	}

	/** Rename a person (links in transactions and recurring items follow) or archive them. */
	async updatePerson(name: string, edit: { newName?: string; archived?: boolean }): Promise<WriteResult> {
		const s = this.snapshot();
		const p = s.people[name];
		if (!p) return { ok: false, problems: [`Person "${name}" is missing`] };
		const newName = edit.newName?.trim() || name;
		const problems = newEntityProblems('people', newName, {}, s, [], name);
		const target = normalizePath(`${this.paths.people}/${newName}.md`);
		if (target !== p.path && this.app.vault.getAbstractFileByPath(target)) problems.push(`${target} already exists`);
		if (problems.length) return { ok: false, problems };
		await this.setProperties(p.path, { archived: edit.archived ? true : undefined });
		if (target === p.path) return { ok: true, path: p.path };
		const linking = [
			...s.transactions.filter((t) => t.person === name).map((t) => t.path),
			...Object.values(s.recurring).filter((r) => r.person === name).map((r) => r.path),
		];
		await this.renameAndRelink(p.path, target, name, linking, ['person']);
		return { ok: true, path: target };
	}

	/** Edit a category: name, parent and icon only; the kind never changes (docs/ui.md § Dashboard). */
	async updateCategory(name: string, edit: { newName?: string; parent?: string; icon?: string }): Promise<WriteResult> {
		const s = this.snapshot();
		const c = s.categories[name];
		if (!c) return { ok: false, problems: [`Category "${name}" is missing or needs review`] };
		const newName = edit.newName?.trim() || name;
		const fields: EntityFields = { kind: c.kind, parent: edit.parent, icon: edit.icon };
		const problems = [
			...categoryEditProblems(name, edit.parent, s),
			...newEntityProblems('categories', newName, fields, s, [], name),
		];
		const target = normalizePath(`${this.paths.categories}/${newName}.md`);
		if (target !== c.path && this.app.vault.getAbstractFileByPath(target)) problems.push(`${target} already exists`);
		if (problems.length) return { ok: false, problems };

		await this.setProperties(c.path, {
			parent: edit.parent ? `[[${this.link(edit.parent, this.paths.categories, c.path)}]]` : undefined,
			icon: edit.icon?.trim() || undefined,
		});
		if (target === c.path) return { ok: true, path: c.path };
		const linking = [
			...s.transactions.filter((t) => t.category === name).map((t) => t.path),
			...Object.values(s.recurring).filter((r) => r.category === name).map((r) => r.path),
			...Object.values(s.categories).filter((x) => x.parent === name).map((x) => x.path),
			...Object.values(s.wallets).filter((w) => w.categories.includes(name)).map((w) => w.path),
			...Object.values(s.budgets).filter((b) => b.category === name).map((b) => b.path),
		];
		await this.renameAndRelink(c.path, target, name, linking, ['category', 'parent', 'categories']);
		return { ok: true, path: target };
	}

	/**
	 * Rename a note, then rewrite links to it in `linking` notes that still use the old name
	 * (Obsidian does this only when "Automatically update internal links" is on).
	 */
	private async renameAndRelink(path: string, target: string, oldName: string, linking: string[], keys: string[]): Promise<void> {
		const file = this.app.vault.getFileByPath(path);
		if (file) await this.app.fileManager.renameFile(file, target);
		const renamed = this.app.vault.getFileByPath(target);
		if (!renamed) return;
		for (const p of linking) {
			const f = this.app.vault.getFileByPath(p);
			if (!f) continue;
			const link = linkTo(this.app, renamed, p);
			await this.app.fileManager.processFrontMatter(f, (front: Record<string, unknown>) => {
				for (const key of keys) if (front[key] !== undefined) front[key] = relinked(front[key], oldName, link);
			});
		}
	}

	/** Replace a wallet's `categories` list (D-002); an empty list means every category. */
	async setWalletCategories(wallet: string, names: string[]): Promise<WriteResult> {
		const w = this.snapshot().wallets[wallet];
		if (!w) return { ok: false, problems: [`Wallet "${wallet}" is missing or needs review`] };
		const problems = walletCategoryProblems(wallet, names, this.snapshot());
		if (problems.length) return { ok: false, problems };
		const links = names.map((n) => `[[${this.link(n, this.paths.categories, w.path)}]]`);
		await this.setProperties(w.path, { categories: links.length ? links : undefined });
		return { ok: true, path: w.path };
	}

	async setProperties(path: string, patch: Record<string, unknown>): Promise<void> {
		const file = this.app.vault.getFileByPath(path);
		if (!file) return;
		const stamp = path.startsWith(this.paths.transactions + '/');
		await this.app.fileManager.processFrontMatter(file, (front: Record<string, unknown>) => {
			for (const [k, v] of Object.entries(patch)) {
				if (v === undefined) delete front[k];
				else front[k] = v;
			}
			if (stamp) front.updated = this.now();
		});
	}

	/** Move a recurring item past `done` (paid, skipped or auto-logged); archive it past its end. */
	advanceRecurring(rc: Recurring, done: Ymd): Promise<void> {
		const next = occurrenceAfter(rc, done);
		return this.setProperties(rc.path, { next, archived: rc.end !== undefined && next > rc.end ? true : undefined });
	}

	/** Confirm a captured transaction: it leaves the to-review box. */
	confirmReview(path: string): Promise<void> {
		return this.setProperties(path, { review: undefined });
	}

	async trash(path: string): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file) await this.app.fileManager.trashFile(file);
	}

	/** Append text to a plain file (fx-rates.csv), creating it with `header` if missing. */
	async appendFile(path: string, header: string, text: string): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) await this.app.vault.append(file, text);
		else {
			await this.ensureFolder(path.split('/').slice(0, -1).join('/'));
			await this.app.vault.create(path, header + '\n' + text);
		}
	}

	/** Create a plain note only if nothing exists at the path (generated .base files, exports). */
	async createIfMissing(path: string, content: string): Promise<boolean> {
		if (this.app.vault.getAbstractFileByPath(path)) return false;
		await this.ensureFolder(path.split('/').slice(0, -1).join('/'));
		await this.app.vault.create(path, content);
		return true;
	}
}
