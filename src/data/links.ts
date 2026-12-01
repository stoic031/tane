import type { App, TFile } from 'obsidian';
import { type FolderKind, LINK_FIELDS } from '../core/parse';
import type { TanePaths } from './paths';

const FOLDERS: FolderKind[] = ['transactions', 'wallets', 'categories', 'people', 'recurring', 'budgets', 'inbox'];

/** Which Tane folder a path is in ('other' outside them). transactions/ includes its year/month subfolders. */
export function folderOf(paths: TanePaths, path: string): FolderKind | 'other' {
	for (const f of FOLDERS) {
		const dir = paths[f];
		if (path.startsWith(dir + '/')) {
			// Only direct children count, except transactions/YYYY/MM/.
			if (f === 'transactions' || !path.slice(dir.length + 1).includes('/')) return f;
		}
	}
	return 'other';
}

/** "[[PayPay]]", "[[wallets/PayPay|Pay]]" → "wallets/PayPay"; anything else → undefined. */
export function linkText(value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined;
	const m = /^\s*\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]\s*$/.exec(value);
	return m?.[1]?.trim();
}

/**
 * Replace every link property with { name, folder } of the note it resolves to, or { broken },
 * so the pure parsers can check the target folder (docs/data-model.md § Conventions).
 */
export function resolveLinks(app: App, paths: TanePaths, fm: Record<string, unknown>, sourcePath: string): Record<string, unknown> {
	const out: Record<string, unknown> = { ...fm };
	const resolve = (v: unknown, expected: FolderKind): unknown => {
		const text = linkText(v);
		if (text === undefined) return v;
		// A bare name like [[Salary]] may match a category and a recurring item; prefer the folder the field points into.
		const dest =
			(!text.includes('/') && app.metadataCache.getFirstLinkpathDest(`${paths[expected]}/${text}`, sourcePath)) ||
			app.metadataCache.getFirstLinkpathDest(text, sourcePath);
		return dest ? { name: dest.basename, folder: folderOf(paths, dest.path) } : { broken: text };
	};
	for (const [key, expected] of Object.entries(LINK_FIELDS)) {
		const v = out[key];
		if (v === undefined || v === null) continue;
		out[key] = Array.isArray(v) ? v.map((x) => resolve(x, expected)) : resolve(v, expected);
	}
	return out;
}

/** Shortest unambiguous link text from `sourcePath` to `target`. */
export function linkTo(app: App, target: TFile, sourcePath: string): string {
	return app.metadataCache.fileToLinktext(target, sourcePath, true);
}

/** `[[Old]]`, `[[path/Old]]`, `[[Old|alias]]` → `[[newLink]]` (alias kept); lists item by item; anything else unchanged. */
export function relinked(value: unknown, oldName: string, newLink: string): unknown {
	if (Array.isArray(value)) return value.map((v) => relinked(v, oldName, newLink));
	const text = linkText(value);
	if (text === undefined || text.split('/').pop() !== oldName) return value;
	const alias = /\|([^\]]*)\]\]\s*$/.exec(String(value))?.[1];
	return alias === undefined ? `[[${newLink}]]` : `[[${newLink}|${alias}]]`;
}
