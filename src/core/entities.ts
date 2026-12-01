// New wallet, category, person and recurring notes from the dashboard forms (docs/ui.md § Dashboard).
// Forms hand over properties by their snake_case names, with note names in link fields.
// Validation reuses the parsers plus the cross-note rules of docs/data-model.md § Rules checked before writing.
import { type FolderKind, LINK_FIELDS, parseBudget, parseCategory, parsePerson, parseRecurring, parseWallet, type Parsed, type RawNote } from './parse';
import type { Props } from './serialize';
import { type Snapshot, WALLET_ACCEPTS, type WalletKind } from './types';

export type EntityFolder = 'wallets' | 'categories' | 'people' | 'recurring' | 'budgets';
export type EntityFields = Record<string, string | number | boolean | string[] | undefined>;

const PARSERS: Record<EntityFolder, (n: RawNote) => Parsed<unknown>> = {
	wallets: parseWallet,
	categories: parseCategory,
	people: parsePerson,
	recurring: parseRecurring,
	budgets: parseBudget,
};

// Characters Obsidian refuses in file names or that break wikilinks.
const BAD_NAME = /[\\/:*?"<>|#^[\]]/;

const isEmpty = (v: unknown) => v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/** D-002: a wallet lists categories that exist; a goal wallet only income ones. */
export function walletCategoryProblems(wallet: string, names: readonly string[], s: Snapshot, kind = s.wallets[wallet]?.kind): string[] {
	const problems: string[] = [];
	for (const name of names) {
		const c = s.categories[name];
		if (!c) problems.push(`category "${name}" is missing or needs review`);
		else if (kind === 'goal' && c.kind !== 'income') problems.push(`a goal wallet can only use income categories, not "${name}"`);
	}
	return problems;
}

/** `self`: the note's current name when editing, so keeping it is not a duplicate. */
export function newEntityProblems(folder: EntityFolder, name: string, fields: EntityFields, s: Snapshot, currencies: readonly string[], self?: string): string[] {
	const n = name.trim();
	if (!n) return ['Enter a name'];
	const problems: string[] = [];
	if (BAD_NAME.test(n) || n.startsWith('.')) problems.push(`The name cannot contain the character ${n.match(BAD_NAME)?.[0] ?? '.'}`);
	const taken = Object.keys(s[folder]);
	if (taken.some((x) => x !== self && x.toLowerCase() === n.toLowerCase())) problems.push(`"${n}" already exists`);

	// Resolve link fields the way the data layer does, against the current snapshot.
	const where = (x: string) => (s.wallets[x] ? 'wallets' : s.categories[x] ? 'categories' : s.people[x] ? 'people' : undefined);
	const fm: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(fields)) {
		if (isEmpty(v)) continue;
		const resolve = (x: string) => {
			const f = where(x);
			return f ? { name: x, folder: f } : { broken: x };
		};
		fm[k] = !LINK_FIELDS[k] ? v : Array.isArray(v) ? v.map(resolve) : resolve(String(v));
	}
	const parsed = PARSERS[folder]({ path: '', name: n, folder, fm });
	if (!parsed.ok) return [...problems, ...parsed.problems];

	if (folder === 'wallets') {
		const currency = String(fields.currency);
		if (!currencies.includes(currency)) problems.push(`${currency} is not in your currencies; add it in Tane's settings`);
		if (Array.isArray(fields.categories)) problems.push(...walletCategoryProblems(n, fields.categories, s, String(fields.kind) as WalletKind));
		if (fields.pay_from && s.wallets[String(fields.pay_from)]?.kind !== 'basic') problems.push(`pay_from "${String(fields.pay_from)}" must be a basic wallet`);
	}
	if (folder === 'categories' && fields.parent) {
		const p = s.categories[String(fields.parent)];
		if (p && p.kind !== fields.kind) problems.push(`parent "${p.name}" is ${p.kind}, this category is ${String(fields.kind)}`);
		if (p?.parent !== undefined) problems.push(`parent "${p.name}" is itself a child; two levels at most`);
	}
	if (folder === 'budgets') {
		const c = fields.category ? s.categories[String(fields.category)] : undefined;
		if (c && c.kind !== 'expense') problems.push(`category "${c.name}" is income; budgets are for spending`);
	}
	if (folder === 'recurring') {
		const type = String(fields.type);
		for (const key of ['wallet', 'to_wallet']) {
			const w = fields[key] ? s.wallets[String(fields[key])] : undefined;
			if (w && !(WALLET_ACCEPTS[w.kind] as readonly string[]).includes(type)) problems.push(`${w.name} (${w.kind}) does not take ${type}`);
		}
		const c = fields.category ? s.categories[String(fields.category)] : undefined;
		if (c && c.kind !== type) problems.push(`category "${c.name}" is ${c.kind}, not ${type}`);
	}
	return problems;
}

/** docs/data-model.md § Category: a parent is another category, and a category with children stays top level. */
export function categoryEditProblems(name: string, parent: string | undefined, s: Snapshot): string[] {
	if (parent === undefined) return [];
	if (parent === name) return ['A category cannot be a parent of itself'];
	if (Object.values(s.categories).some((c) => c.parent === name)) return [`"${name}" has a child category, so it cannot have a parent; two levels at most`];
	return [];
}

/** docs/data-model.md § Wallet: kind and currency are fixed once the wallet has transactions. */
export function walletEditProblems(wallet: string, fields: EntityFields, s: Snapshot): string[] {
	const w = s.wallets[wallet];
	if (!w) return [`Wallet "${wallet}" is missing or needs review`];
	if (!s.transactions.some((t) => t.wallet === wallet || t.toWallet === wallet)) return [];
	const problems: string[] = [];
	if (fields.kind !== w.kind) problems.push('The kind cannot change once the wallet has transactions');
	if (fields.currency !== w.currency) problems.push('The currency cannot change once the wallet has transactions');
	return problems;
}

/** Fields → frontmatter properties, in form order; empty values left out, link fields wrapped. */
export function entityProperties(fields: EntityFields, toLink: (name: string, folder: FolderKind) => string): Props {
	return Object.entries(fields)
		.filter(([, v]) => !isEmpty(v))
		.map(([k, v]) => {
			const folder = LINK_FIELDS[k];
			if (folder && Array.isArray(v)) return [k, v.map((x) => `[[${toLink(x, folder)}]]`)];
			const link: { link: string } | undefined = folder ? { link: toLink(String(v), folder) } : undefined;
			return [k, link ?? v];
		});
}
