import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { EmptyState, Pill, SectionTitle, Spinner, StatCard } from '../components/Bits';
import { TraceList, WhyText } from '../components/Treasury';
import { useActionLog } from '../hooks/useActionLog';
import { useTreasury } from '../hooks/useTreasury';
import { buildTrace } from '../lib/orchestrator';
import { compactMoney } from '../lib/format';
import type { Proposal } from '../lib/agent';

export default function Authorization() {
	const { configId } = useParams();
	const t = useTreasury(configId);
	const { lines, log } = useActionLog();
	const [busy, setBusy] = useState(false);
	const [proposal, setProposal] = useState<Proposal | null>(null);
	const [result, setResult] = useState<'authorized' | 'rejected' | null>(null);
	const d = t.ctx.deployment;
	const symbol = d?.symbol ?? '';

	async function propose(kind: 'normal' | 'overcap') {
		if (!d) return;
		setResult(null);
		if (kind === 'overcap') {
			// Pick the venue closest to its cap for the cleanest visual breach.
			const venue = [...d.venues].sort(
				(a, b) => Number(t.snapshot.positions[b.id] ?? 0n) / Number(b.capRaw) - Number(t.snapshot.positions[a.id] ?? 0n) / Number(a.capRaw),
			)[0];
			setProposal(t.overCapProposal(venue.id));
		} else {
			setProposal(t.nextProposal());
		}
	}

	async function submit() {
		if (!proposal || busy) return;
		setBusy(true);
		const res = await t.run(proposal, log);
		setResult(res?.result.decision === 'executed' ? 'authorized' : 'rejected');
		setBusy(false);
	}

	const trace = proposal && d ? buildTrace(d, proposal) : [];

	return (
		<AppShell configId={configId}>
			{!d?.mandate ? (
				<EmptyState title="Mandate not set">
					<Link to={`/d/${configId}/owner`} className="text-accent">Set the mandate →</Link>
				</EmptyState>
			) : (
				<>
					<SectionTitle
						eyebrow="Authorization trace"
						title="One action, checked against the mandate — item by item"
						hint="The agent proposes; the Seal MPC committee dry-runs the on-chain policy. Only a conforming action is authorized; a non-conforming one is rejected and never executes."
					/>
					<div className="mb-4 flex flex-wrap gap-2">
						<button className="btn-primary" onClick={() => propose('normal')} disabled={busy}>
							Propose the agent’s next move
						</button>
						<button className="btn-ghost" onClick={() => propose('overcap')} disabled={busy}>
							Propose an over-cap move (guardrail beat)
						</button>
					</div>

					{!proposal ? (
						<EmptyState title="No proposal staged">Propose a move to watch it checked against the mandate.</EmptyState>
					) : (
						<div className="grid gap-4 lg:grid-cols-2">
							<div className="card p-5">
								<div className="eyebrow mb-2">Proposed action</div>
								<div className="flex items-center justify-between">
									<span className="text-lg font-bold capitalize text-ink">{proposal.kind}</span>
									<Pill tone={proposal.isPublicVenue ? 'warn' : 'mandate'}>
										{proposal.isPublicVenue ? 'public · reveals' : 'confidential'}
									</Pill>
								</div>
								<div className="mt-1 text-sm text-ink-muted">
									{compactMoney(BigInt(proposal.amountRaw), symbol)} → {proposal.venueLabel ?? proposal.counterpartyLabel}
								</div>
								<div className="mt-4"><WhyText>{proposal.rationale}{proposal.privacyNote ? ` ${proposal.privacyNote}` : ''}</WhyText></div>
								<button className="btn-primary mt-4 w-full" onClick={submit} disabled={busy}>
									{busy ? 'Asking the committee…' : 'Request authorization'}
								</button>
							</div>
							<div className="card p-5">
								<div className="eyebrow mb-3">Mandate check</div>
								<TraceList checks={trace} />
								{result ? (
									<div className={`mt-4 rounded-xl px-3 py-2.5 text-sm font-semibold ${result === 'authorized' ? 'bg-positive-soft text-positive' : 'bg-danger-soft text-danger'}`}>
										{result === 'authorized'
											? '✓ Authorized — sealed spend key released; settled confidentially on devnet.'
											: '✕ Rejected by the mandate — the spend key was never released. Nothing executed; logged to the exception log.'}
									</div>
								) : null}
							</div>
						</div>
					)}

					<div className="mt-4 grid gap-3 sm:grid-cols-3">
						<StatCard label="Buffer floor"><span className="tnum text-lg font-semibold text-ink">{compactMoney(BigInt(d.mandate.bufferFloorRaw), symbol)}</span></StatCard>
						<StatCard label="Max single move"><span className="tnum text-lg font-semibold text-ink">{compactMoney(BigInt(d.mandate.maxSingleMoveRaw), symbol)}</span></StatCard>
						<StatCard label="Agent" hint="requests auth; holds no spend key"><span className="tnum text-xs text-ink-soft">{d.agent.address.slice(0, 14)}…</span></StatCard>
					</div>
					{lines.length ? <div className="mt-3"><Spinner /></div> : null}
				</>
			)}
		</AppShell>
	);
}
