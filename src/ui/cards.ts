// Shared pieces of the panel's list screens (budgets, wallets, categories; docs/ui.md § Dashboard):
// tabs for what exists, half-circle gauges and tappable cards. Text only, never HTML.
import { setIcon } from 'obsidian';
import { t } from './i18n';
import { bar, button } from './widgets/kit';

const ARC = 'M 10 50 A 40 40 0 0 1 90 50';

/** The remembered tab if it still exists, else `preferred`, else the first. */
export function pickTab<T extends string>(kinds: readonly T[], wanted: T, preferred: T): T | undefined {
	return kinds.includes(wanted) ? wanted : kinds.includes(preferred) ? preferred : kinds[0];
}

/** One button per kind; no row at all when there is only one. */
export function tabRow<T extends string>(el: HTMLElement, kinds: readonly T[], labels: Record<T, string>, current: T, set: (k: T) => void): void {
	if (kinds.length < 2) return;
	const tabs = el.createDiv({ cls: 'tane-tabs tane-screen-tabs' });
	for (const k of kinds) button(tabs, labels[k], () => set(k), k === current).setAttr('aria-pressed', String(k === current));
}

function gaugeShell(el: HTMLElement, label: string, value: string, out: boolean): SVGSVGElement {
	const g = el.createDiv({ cls: 'tane-gauge' });
	const svg = g.createSvg('svg', { attr: { viewBox: '0 0 100 55', 'aria-hidden': 'true' } });
	svg.createSvg('path', { cls: 'tane-gauge-track', attr: { d: ARC, pathLength: '100' } });
	const mid = g.createDiv({ cls: 'tane-gauge-center' });
	mid.createDiv({ cls: 'tane-card-label', text: label });
	mid.createDiv({ cls: `tane-big${out ? ' is-out' : ''}`, text: value });
	return svg;
}

/** Half circle filled to `ratio` (0..1); red when `out`. */
export function gauge(el: HTMLElement, label: string, value: string, ratio: number, out = false): void {
	const svg = gaugeShell(el, label, value, out);
	const fill = svg.createSvg('path', { cls: `tane-gauge-fill${out ? ' is-over' : ''}`, attr: { d: ARC, pathLength: '100' } });
	fill.setAttribute('stroke-dasharray', `${Math.min(1, Math.max(0, ratio)) * 100} 100`);
}

/** Half circle split into one coloured arc per share (largest first); the legend lists them. */
export function segmentGauge(el: HTMLElement, label: string, value: string, parts: { name: string; amount: number; text: string }[]): void {
	const svg = gaugeShell(el, label, value, false);
	const total = parts.reduce((a, p) => a + Math.max(0, p.amount), 0);
	if (total <= 0) return;
	let at = 0;
	parts.forEach((p, i) => {
		const len = (Math.max(0, p.amount) / total) * 100;
		const seg = svg.createSvg('path', { cls: `tane-gauge-seg tane-seg-${i % 8}`, attr: { d: ARC, pathLength: '100' } });
		seg.setAttribute('stroke-dasharray', `${len} 100`);
		seg.setAttribute('stroke-dashoffset', String(-at));
		at += len;
	});
	const legend = el.createDiv({ cls: 'tane-legend' });
	parts.forEach((p, i) => {
		const item = legend.createDiv({ cls: 'tane-legend-item' });
		item.createSpan({ cls: `tane-legend-dot tane-seg-${i % 8}` });
		item.createSpan({ text: `${p.name} ${p.text}` });
	});
}

/** Round badge: an emoji, else a Lucide icon. */
export function badge(el: HTMLElement, emoji: string | undefined, icon: string): void {
	const b = el.createDiv({ cls: 'tane-badge' });
	if (emoji) b.setText(emoji);
	else setIcon(b, icon);
}

export interface CardSpec {
	emoji?: string;
	icon: string;
	name: string;
	sub: string;
	value: string;
	valueSub?: string;
	/** Value shown in red (over budget, money owed). */
	out?: boolean;
	state?: 'normal' | 'warning' | 'over';
	bar?: { ratio: number; marker?: number };
	/** A child category, drawn indented under its parent. */
	child?: boolean;
	/** Small buttons under the card (collect, repay); they do not open the edit modal. */
	actions?: { label: string; run: () => unknown }[];
	onClick: () => unknown;
}

export function cardList(el: HTMLElement): HTMLElement {
	return el.createDiv({ cls: 'tane-item-list' });
}

/** A tappable card: badge | name and subtitle | value, with an optional stitched bar below. */
export function itemCard(list: HTMLElement, c: CardSpec): void {
	const cls = ['tane-item', `is-${c.state ?? 'normal'}`, ...(c.child ? ['is-child'] : [])].join(' ');
	// A div acting as a button: a real <button> cannot hold the action buttons.
	const card = list.createDiv({ cls, attr: { role: 'button', tabindex: '0', 'aria-label': `${c.name}: ${t.form.editTab}` } });
	card.addEventListener('click', () => void c.onClick());
	card.addEventListener('keydown', (e) => {
		if (e.target !== card || (e.key !== 'Enter' && e.key !== ' ')) return;
		e.preventDefault();
		void c.onClick();
	});
	badge(card, c.emoji, c.icon);
	const text = card.createDiv({ cls: 'tane-item-text' });
	text.createDiv({ cls: 'tane-item-name', text: c.name });
	text.createDiv({ cls: 'tane-item-sub', text: c.sub });
	const value = card.createDiv({ cls: 'tane-item-value' });
	value.createDiv({ cls: `tane-item-main${c.out ? ' is-out' : ''}`, text: c.value });
	if (c.valueSub) value.createDiv({ cls: 'tane-item-sub', text: c.valueSub });
	if (c.bar) bar(card, c.bar.ratio, c.state ?? 'normal', c.bar.marker);
	if (c.actions?.length) {
		const row = card.createDiv({ cls: 'tane-item-actions' });
		for (const a of c.actions) button(row, a.label, a.run);
	}
}
