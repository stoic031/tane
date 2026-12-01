import { ItemView, setIcon, type WorkspaceLeaf } from 'obsidian';
import type TanePlugin from '../main';
import { Dashboard } from './dashboard';
import { t } from './i18n';
import { todayLocal } from './time';
import { PANEL } from './widgets';
import type { WidgetCtx } from './widgets/kit';

export const VIEW_TYPE_OVERVIEW = 'tane-overview';

/**
 * Tane panel in the right sidebar (docs/ui.md § Surfaces): the dashboard first, the summary one tap away.
 * Re-rendered on every index snapshot, keeping the current screen.
 */
export class OverviewView extends ItemView {
	private mode: 'dashboard' | 'summary' = 'dashboard';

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
		if (this.mode === 'dashboard') {
			new Dashboard(this.plugin, () => this.show('summary')).render(el);
			return;
		}
		const header = el.createDiv({ cls: 'tane-panel-header' });
		const back = header.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': t.back } });
		setIcon(back, 'arrow-left');
		back.addEventListener('click', () => this.show('dashboard'));
		header.createEl('h4', { text: t.summary });
		const ctx: WidgetCtx = { plugin: this.plugin, snap: this.plugin.index.snapshot, today: todayLocal() };
		for (const widget of PANEL) {
			try {
				widget(el, ctx);
			} catch (e) {
				void this.plugin.log(`panel widget ${widget.name}`, e);
			}
		}
	}

	private show(mode: 'dashboard' | 'summary'): void {
		this.mode = mode;
		this.render();
	}
}
