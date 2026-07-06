import { type ReactNode } from 'react';

import { addrExplorerUrl } from '../network';
import { copyText, shortAddr } from '../lib/format';
import { useTheme } from '../hooks/useTheme';

export type Tone = 'neutral' | 'accent' | 'positive' | 'warn' | 'danger' | 'cipher' | 'mandate' | 'dark';

export function Pill({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
	const map: Record<Tone, string> = {
		neutral: 'border-line bg-surface text-ink-soft',
		accent: 'border-accent-line bg-accent-soft text-accent-ink',
		positive: 'border-transparent bg-positive-soft text-positive',
		warn: 'border-transparent bg-warn-soft text-warn',
		danger: 'border-transparent bg-danger-soft text-danger',
		cipher: 'border-transparent bg-cipher-soft text-ink-muted',
		mandate: 'border-transparent bg-mandate-active-soft text-mandate-active',
		dark: 'border-transparent bg-mandate-dark-soft text-ink-muted',
	};
	return <span className={`pill ${map[tone]}`}>{children}</span>;
}

export function SectionTitle({ eyebrow, title, hint }: { eyebrow?: string; title: string; hint?: ReactNode }) {
	return (
		<div className="mb-4">
			{eyebrow ? <div className="eyebrow mb-1">{eyebrow}</div> : null}
			<h2 className="text-lg font-bold tracking-tight text-ink">{title}</h2>
			{hint ? <p className="mt-1 text-sm text-ink-muted">{hint}</p> : null}
		</div>
	);
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div>
			<span className="label">{label}</span>
			{children}
		</div>
	);
}

export function AddressChip({ address }: { address: string }) {
	const url = addrExplorerUrl(address);
	return (
		<button
			onClick={() => copyText(address)}
			className="tnum inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-0.5 text-xs text-ink-soft hover:bg-canvas"
			title={url ? `${address} (click to copy)` : address}
		>
			{shortAddr(address)}
		</button>
	);
}

/** A headroom / progress meter — used for per-venue caps and buffer floor. */
export function Meter({ value, cap, tone = 'accent' }: { value: number; cap: number; tone?: 'accent' | 'positive' | 'warn' | 'danger' }) {
	const pct = cap > 0 ? Math.min(100, Math.max(0, (value / cap) * 100)) : 0;
	const near = pct >= 90;
	const barTone = near ? 'bg-warn' : tone === 'positive' ? 'bg-positive' : tone === 'danger' ? 'bg-danger' : 'bg-accent';
	return (
		<div className="h-2 w-full overflow-hidden rounded-full bg-surface">
			<div className={`h-full rounded-full ${barTone} transition-all`} style={{ width: `${pct}%` }} />
		</div>
	);
}

export function StatCard({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
	return (
		<div className="card p-4">
			<div className="eyebrow">{label}</div>
			<div className="mt-1.5">{children}</div>
			{hint ? <div className="mt-1 text-xs text-ink-muted">{hint}</div> : null}
		</div>
	);
}

export function ThemeToggle() {
	const { theme, toggle } = useTheme();
	return (
		<button
			onClick={toggle}
			className="btn-ghost px-2.5 py-2"
			title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
			aria-label="Toggle theme"
		>
			{theme === 'dark' ? (
				<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
					<circle cx="12" cy="12" r="4" />
					<path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19" strokeLinecap="round" />
				</svg>
			) : (
				<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
					<path d="M21 12.8A9 9 0 1111.2 3a7 7 0 109.8 9.8z" strokeLinejoin="round" />
				</svg>
			)}
		</button>
	);
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
	return (
		<div className="card flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
			<div className="text-sm font-semibold text-ink">{title}</div>
			{children ? <div className="max-w-md text-sm text-ink-muted">{children}</div> : null}
		</div>
	);
}

export function Spinner({ label }: { label?: string }) {
	return (
		<div className="flex items-center gap-2 text-sm text-ink-muted">
			<span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-line border-t-accent" />
			{label}
		</div>
	);
}
