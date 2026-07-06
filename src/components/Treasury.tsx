// Shared treasury widgets — venue cards, the action feed, the "why" panel, and
// the item-by-item authorization trace. The encrypted↔decrypted contrast (▦▦▦
// → a real figure) is the central motif (PRD §8), driven by `revealed`.

import { type ReactNode, useState } from 'react';

import { CipherReveal } from './CipherReveal';
import { Meter, Pill, type Tone } from './Bits';
import { compactMoney, num, relativeTime } from '../lib/format';
import { aprLabel } from '../lib/venues';
import { txExplorerUrl } from '../network';
import type { ActionRecord, CheckResult, VenueConfig } from '../lib/storage';

export function VenueTag({ kind }: { kind: 'confidential' | 'public' }) {
	return kind === 'confidential' ? (
		<Pill tone="mandate">confidential</Pill>
	) : (
		<Pill tone="warn">public · reveals</Pill>
	);
}

/** A venue card with position vs cap headroom. `revealed` toggles ▦▦▦ vs figure. */
export function VenueCard({
	venue,
	positionRaw,
	revealed,
	symbol,
}: {
	venue: VenueConfig;
	positionRaw: bigint;
	revealed: boolean;
	symbol: string;
}) {
	const cap = BigInt(venue.capRaw);
	const near = cap > 0n && (positionRaw * 100n) / cap >= 90n;
	// A public-venue position is visible to everyone; a confidential one only to
	// keyed viewers — so the public projection keeps confidential venues hidden.
	const showFigure = revealed || venue.kind === 'public';
	return (
		<div className="card p-4">
			<div className="flex items-start justify-between gap-2">
				<div>
					<div className="text-sm font-semibold text-ink">{venue.short}</div>
					<div className="mt-0.5 text-xs text-ink-muted">{venue.label}</div>
				</div>
				<VenueTag kind={venue.kind} />
			</div>
			<div className="mt-3 flex items-baseline justify-between">
				<CipherReveal
					revealed={showFigure}
					value={compactMoney(positionRaw)}
					symbol={symbol}
					size="lg"
					blocks={4}
				/>
				<span className="tnum text-xs text-ink-muted">/ {compactMoney(cap)} cap</span>
			</div>
			<div className="mt-2">
				<Meter value={num(positionRaw.toString())} cap={num(cap.toString())} />
			</div>
			<div className="mt-2 flex items-center justify-between text-xs">
				<span className="text-ink-muted">Yield {aprLabel(venue.aprBps)}</span>
				<span className={near ? 'font-semibold text-warn' : 'text-ink-faint'}>
					{near ? 'approaching cap' : `${venue.liquidity} liquidity`}
				</span>
			</div>
		</div>
	);
}

const DECISION_TONE: Record<string, Tone> = {
	proposed: 'neutral',
	authorized: 'accent',
	executed: 'positive',
	rejected: 'danger',
};

export function ActionRow({
	a,
	revealed,
	symbol,
	defaultOpen = false,
}: {
	a: ActionRecord;
	revealed: boolean;
	symbol: string;
	defaultOpen?: boolean;
}) {
	const [open, setOpen] = useState(defaultOpen);
	// Public projection: confidential-venue / payout amounts stay ▦▦▦; a
	// public-venue deposit resolves to a real number (PRD §4).
	const showAmount = revealed || (a.isPublicVenue ?? false);
	const target = a.venueLabel ?? a.counterpartyLabel ?? '—';
	const explorer = a.digest ? txExplorerUrl(a.digest) : null;
	return (
		<div className="card p-3.5">
			<button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 text-left">
				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-2">
						<span className="text-sm font-semibold capitalize text-ink">{a.kind}</span>
						<span className="text-xs text-ink-muted">→ {target}</span>
						{a.isPublicVenue ? <Pill tone="warn">public</Pill> : <Pill tone="cipher">hidden</Pill>}
					</div>
					<div className="mt-0.5 text-[11px] text-ink-faint">{relativeTime(a.createdAt)}</div>
				</div>
				<CipherReveal revealed={showAmount} value={compactMoney(BigInt(a.amountRaw))} symbol={symbol} blocks={4} />
				<Pill tone={DECISION_TONE[a.decision]}>{a.decision}</Pill>
			</button>
			{open ? (
				<div className="mt-3 space-y-2 border-t border-line pt-3">
					{a.why ? <WhyText>{a.why}</WhyText> : null}
					{a.checks?.length ? <TraceList checks={a.checks} abortCode={a.abortCode} /> : null}
					{a.rejectReason ? (
						<div className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
							Blocked by mandate: {a.rejectReason}
						</div>
					) : null}
					{explorer ? (
						<a href={explorer} target="_blank" rel="noreferrer" className="tnum text-xs text-accent hover:underline">
							devnet settlement · {a.digest!.slice(0, 12)}…
						</a>
					) : null}
				</div>
			) : null}
		</div>
	);
}

export function WhyText({ children }: { children: ReactNode }) {
	return (
		<div className="rounded-lg bg-accent-soft px-3 py-2">
			<div className="eyebrow mb-0.5 text-accent-ink">Why</div>
			<div className="text-sm text-ink-soft">{children}</div>
		</div>
	);
}

export function TraceList({ checks, abortCode }: { checks: CheckResult[]; abortCode?: number }) {
	return (
		<div className="space-y-1">
			{checks.map((c, i) => (
				<div key={i} className="flex items-center gap-2 text-xs">
					<span
						className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${
							c.ok ? 'bg-positive-soft text-positive' : 'bg-danger-soft text-danger'
						}`}
					>
						{c.ok ? '✓' : '✕'}
					</span>
					<span className="font-medium text-ink-soft">{c.rule}</span>
					<span className="tnum text-ink-faint">{c.detail}</span>
				</div>
			))}
			{abortCode != null ? (
				<div className="pt-1 text-[11px] text-danger">on-chain abort code {abortCode}</div>
			) : null}
		</div>
	);
}
