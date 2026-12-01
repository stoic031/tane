import { Modal, Setting } from 'obsidian';
import type { Choice } from '../core/choices';
import type { EntityFields } from '../core/entities';
import type TanePlugin from '../main';
import type { WriteResult } from '../data/writer';
import { t } from './i18n';
import { ChoicePicker } from './pickers';

export type Field =
	| { key: string; label: string; type: 'text' | 'number' | 'date'; desc?: string }
	| { key: string; label: string; type: 'select'; options: Record<string, string> }
	| { key: string; label: string; type: 'pick'; choices: Choice[]; placeholder: string; empty: string }
	| { key: string; label: string; type: 'toggle' }
	| { key: string; label: string; type: 'checks'; desc?: string; groups: { label: string; choices: Choice[] }[] };

/** "152,000" → 152000; empty → undefined; anything else stays text so the parser names the problem. */
function numberValue(v: string): number | string | undefined {
	const s = v.trim().replace(/[,\s]/g, '');
	if (s === '') return undefined;
	return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : v;
}

/** One form; several pages show as tabs. */
export interface Page {
	label: string;
	values: EntityFields;
	fields: (v: EntityFields) => Field[];
	submit: (v: EntityFields) => Promise<WriteResult>;
	onDone: (path: string) => unknown;
	/** Extra buttons beside Save; each closes the form, then runs. */
	actions?: { label: string; run: (v: EntityFields) => unknown }[];
}

/**
 * A small form built from `Setting` rows (docs/ui.md § Dashboard). `fields` is called on every
 * render so a choice (wallet kind, type) can change which rows show. Saving goes through `submit`,
 * which calls the writer; a refused write keeps the form open with the reason.
 */
export class FormModal extends Modal {
	private errorEl: HTMLElement | undefined;
	private saving = false;
	private readonly pages: Page[];
	private active = 0;

	constructor(
		private readonly plugin: TanePlugin,
		private readonly title: string,
		...pages: Page[]
	) {
		super(plugin.app);
		this.pages = pages;
	}

	private get page(): Page {
		return this.pages[this.active] ?? this.pages[0]!;
	}

	private get values(): EntityFields {
		return this.page.values;
	}

	onOpen(): void {
		this.setTitle(this.title);
		this.modalEl.addClass('tane-form');
		this.scope.register([], 'Enter', () => {
			void this.save();
			return false;
		});
		this.render(true);
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private render(focus = false): void {
		const el = this.contentEl;
		const v = this.values;
		el.empty();
		if (this.pages.length > 1) {
			const tabs = new Setting(el).setClass('tane-tabs');
			this.pages.forEach((p, i) =>
				tabs.addButton((b) => {
					b.setButtonText(p.label).onClick(() => {
						this.active = i;
						this.render(true);
					});
					if (i === this.active) b.setCta();
				}),
			);
		}
		let first: HTMLInputElement | undefined;
		for (const f of this.page.fields(v)) {
			if (f.type === 'checks') {
				this.checks(el, f);
				continue;
			}
			const row = new Setting(el).setName(f.label);
			const current = v[f.key] === undefined ? '' : String(v[f.key]);
			if (f.type === 'toggle') {
				row.addToggle((tg) => tg.setValue(v[f.key] === true).onChange((x) => (v[f.key] = x)));
			} else if (f.type === 'select') {
				row.addDropdown((dd) =>
					dd
						.addOptions(f.options)
						.setValue(current)
						.onChange((x) => {
							v[f.key] = x || undefined;
							this.render();
						}),
				);
			} else if (f.type === 'pick') {
				const shown = f.choices.find((c) => c.name === current)?.label ?? (current || t.choose);
				row.addButton((b) =>
					b.setButtonText(shown).onClick(() =>
						new ChoicePicker(this.app, f.choices, f.placeholder, f.empty, (x) => {
							v[f.key] = x;
							this.render();
						}).open(),
					),
				);
				if (current) row.addExtraButton((b) => b.setIcon('x').setTooltip(t.clear).onClick(() => {
					v[f.key] = undefined;
					this.render();
				}));
			} else {
				if (f.desc) row.setDesc(f.desc);
				row.addText((text) => {
					first ??= text.inputEl;
					if (f.type === 'date') text.inputEl.type = 'date';
					if (f.type === 'number') text.inputEl.inputMode = 'decimal';
					text.setValue(current).onChange((x) => (v[f.key] = f.type === 'number' ? numberValue(x) : x.trim() || undefined));
				});
			}
		}
		this.errorEl = el.createDiv({ cls: 'tane-error' });
		const buttons = new Setting(el);
		for (const a of this.page.actions ?? []) {
			buttons.addButton((b) =>
				b.setButtonText(a.label).onClick(() => {
					this.close();
					void a.run(v);
				}),
			);
		}
		buttons.addButton((b) => b.setButtonText(t.save).setCta().onClick(() => void this.save()));
		if (focus) first?.focus();
	}

	/** A heading and one toggle per choice; the value is the list of names switched on. */
	private checks(el: HTMLElement, f: Extract<Field, { type: 'checks' }>): void {
		const heading = new Setting(el).setName(f.label).setHeading();
		if (f.desc) heading.setDesc(f.desc);
		const on = new Set(Array.isArray(this.values[f.key]) ? (this.values[f.key] as string[]) : []);
		for (const g of f.groups) {
			if (g.choices.length === 0) continue;
			if (f.groups.length > 1) el.createDiv({ cls: 'tane-checks-group', text: g.label });
			for (const c of g.choices) {
				new Setting(el).setName(c.label).addToggle((tg) =>
					tg.setValue(on.has(c.name)).onChange((x) => {
						if (x) on.add(c.name);
						else on.delete(c.name);
						this.values[f.key] = [...on];
					}),
				);
			}
		}
	}

	private async save(): Promise<void> {
		if (this.saving) return;
		this.saving = true;
		try {
			const page = this.page;
			const r = await page.submit({ ...page.values });
			if (!r.ok) {
				this.errorEl?.setText(r.problems.join(' · '));
				return;
			}
			this.close();
			await page.onDone(r.path);
		} catch (e) {
			await this.plugin.log(`save ${this.title}`, e);
		} finally {
			this.saving = false;
		}
	}
}
