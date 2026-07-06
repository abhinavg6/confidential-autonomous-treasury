import { useParams } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { EmptyState, Meter, Pill, SectionTitle, Spinner, StatCard } from '../components/Bits';
import { CipherReveal } from '../components/CipherReveal';
import { useTreasury } from '../hooks/useTreasury';
import { compactMoney, num } from '../lib/format';
import { aprLabel } from '../lib/venues';

export default function AuditorView() {
	const { configId } = useParams();
	const t = useTreasury(configId);
	const d = t.ctx.deployment;
	const symbol = d?.symbol ?? '';

	// Read-only oversight. The risk committee holds viewing access to the
	// treasury and its venues; here we surface the already-decrypted figures
	// (Contra's per-account auditor key is the production mechanism — modelled
	// via the committee's escrowed viewing keys so the view is instant, not a
	// multi-second per-account key recovery).
	const positionOf = (venueId: number): bigint => t.snapshot.positions[venueId] ?? 0n;
	const confTotal = d
		? d.venues.filter((v) => v.kind === 'confidential').reduce((s, v) => s + positionOf(v.id), 0n)
		: 0n;
	const pubTotal = d
		? d.venues.filter((v) => v.kind === 'public').reduce((s, v) => s + positionOf(v.id), 0n)
		: 0n;
	const deployed = confTotal + pubTotal;
	const rejected = t.actions.filter((a) => a.decision === 'rejected');

	return (
		<AppShell configId={configId}>
			<div className="mb-4 flex items-center justify-between">
				<SectionTitle
					eyebrow="Risk-committee auditor · fully decrypted"
					title="Read-only oversight via the viewing key"
					hint="Contra’s per-account auditor key decrypts balances and history for oversight. It never signs."
				/>
				<Pill tone="dark">read-only · no signing</Pill>
			</div>

			{!d ? (
				<Spinner label="Loading…" />
			) : (
				<>
					<div className="grid gap-3 sm:grid-cols-4">
						<StatCard label="Treasury total" hint="decrypted">
							<CipherReveal revealed value={compactMoney(t.snapshot.totalRaw)} symbol={symbol} size="xl" />
						</StatCard>
						<StatCard label="Liquid buffer">
							<CipherReveal revealed value={compactMoney(t.snapshot.bufferRaw)} symbol={symbol} size="xl" />
						</StatCard>
						<StatCard label="Confidential venues" hint="hidden from public">
							<CipherReveal revealed value={compactMoney(confTotal)} symbol={symbol} size="lg" />
						</StatCard>
						<StatCard label="Public venues" hint="visible on-chain">
							<CipherReveal revealed value={compactMoney(pubTotal)} symbol={symbol} size="lg" />
						</StatCard>
					</div>

					<div className="mt-6 grid gap-5 lg:grid-cols-2">
						<div>
							<SectionTitle title="Allocation split" hint="confidential vs public" />
							<div className="card p-4">
								<div className="mb-1 flex justify-between text-xs text-ink-muted">
									<span>Confidential {compactMoney(confTotal, symbol)}</span>
									<span>Public {compactMoney(pubTotal, symbol)}</span>
								</div>
								<Meter value={num(confTotal.toString())} cap={Math.max(1, num(deployed.toString()))} tone="positive" />
								<div className="mt-4 space-y-2">
									{d.venues.map((v) => (
										<div key={v.id} className="flex items-center justify-between text-sm">
											<span className="flex items-center gap-2 text-ink-soft">
												{v.short}
												<span className={`text-[10px] ${v.kind === 'public' ? 'text-warn' : 'text-mandate-active'}`}>{v.kind}</span>
											</span>
											<span className="tnum text-ink">
												{compactMoney(positionOf(v.id), symbol)} <span className="text-ink-faint">· {aprLabel(v.aprBps)}</span>
											</span>
										</div>
									))}
								</div>
							</div>
						</div>
						<div>
							<SectionTitle title="Exception log" hint="Actions the mandate rejected" />
							{rejected.length === 0 ? (
								<EmptyState title="No exceptions">Every action so far stayed within the mandate.</EmptyState>
							) : (
								<div className="space-y-2">
									{rejected.map((a) => (
										<div key={a.id} className="card border-danger p-3">
											<div className="flex items-center justify-between">
												<span className="text-sm font-semibold capitalize text-ink">
													{a.kind} → {a.venueLabel ?? a.counterpartyLabel}
												</span>
												<Pill tone="danger">rejected</Pill>
											</div>
											<div className="mt-1 text-xs text-danger">{a.rejectReason ?? 'blocked by mandate'}</div>
											<div className="mt-1 tnum text-xs text-ink-faint">attempted {compactMoney(BigInt(a.amountRaw), symbol)}</div>
										</div>
									))}
								</div>
							)}
						</div>
					</div>
				</>
			)}
		</AppShell>
	);
}
