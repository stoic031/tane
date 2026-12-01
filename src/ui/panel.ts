import { ItemView, setIcon, type WorkspaceLeaf } from 'obsidian';
import type TanePlugin from '../main';
import type { BudgetPeriod, CategoryKind, WalletKind } from '../core/types';
import { type PeopleTab, renderCategories, renderPeople, renderWallets } from './screens';
import { renderBudgets } from './budgets';
import { Dashboard } from './dashboard';
import { t } from './i18n';
import { todayLocal } from './time';
import { PANEL } from './widgets';
import type { WidgetCtx } from './widgets/kit';

export const VIEW_TYPE_OVERVIEW = 'tane-overview';

type Mode = 'dashboard' | 'summary' | 'budgets' | 'wallets' | 'categories' | 'people';

/**
 * Tane panel in the right sidebar (docs/ui.md § Surfaces): the dashboard first, the summary one tap away.
 * Re-rendered on every index snapshot, keeping the current screen.
 */
export class OverviewView extends ItemView {
	private mode: Mode = 'dashboard';
	private budgetTab: BudgetPeriod = 'month';
	private walletTab: WalletKind = 'basic';
	private categoryTab: CategoryKind = 'expense';
	private peopleTab: PeopleTab = 'oweMe';

	constructor(
		leaf: WorkspaceLeaf,
		private readonly plugin: TanePlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE_OVERVIEW;
	}

	getDisplayText(): string {
		return t.tane;
	}

	getIcon(): string {
		return 'wallet';
	}

	async onOpen(): Promise<void> {
		this.render();
	}

	render(): void {
		const el = this.contentEl;
		el.empty();
		el.addClass('tane-panel');
		const dash = new Dashboard(this.plugin, (m) => this.show(m));
		if (this.mode === 'dashboard') {
			dash.render(el);
			return;
		}
		const header = el.createDiv({ cls: 'tane-panel-header' });
		const back = header.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': t.back } });
		setIcon(back, 'arrow-left');
		back.addEventListener('click', () => this.show('dashboard'));
		const titles: Record<Exclude<Mode, 'dashboard'>, string> = { summary: t.summary, budgets: t.budgets, wallets: t.wallets, categories: t.screens.categories, people: t.screens.people };
		header.createEl('h4', { text: titles[this.mode] });
		const ctx: WidgetCtx = { plugin: this.plugin, snap: this.plugin.index.snapshot, today: todayLocal() };
		if (this.mode === 'wallets') {
			renderWallets(el, ctx, dash, this.walletTab, (k) => {
				this.walletTab = k;
				this.render();
			});
			return;
		}
		if (this.mode === 'people') {
			renderPeople(el, ctx, dash, this.peopleTab, (k) => {
				this.peopleTab = k;
				this.render();
			});
			return;
		}
		if (this.mode === 'categories') {
			renderCategories(el, ctx, dash, this.categoryTab, (k) => {
				this.categoryTab = k;
				this.render();
			});
			return;
		}
		if (this.mode === 'budgets') {
			renderBudgets(el, ctx, this.budgetTab, (p) => {
				this.budgetTab = p;
				this.render();
			});
			return;
		}
		for (const widget of PANEL) {
			try {
				widget(el, ctx);
			} catch (e) {
				void this.plugin.log(`panel widget ${widget.name}`, e);
			}
		}
	}

	private show(mode: Mode): void {
		this.mode = mode;
		this.render();
	}
}
