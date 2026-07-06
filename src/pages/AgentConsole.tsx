import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { EmptyState, Pill, SectionTitle, Spinner, StatCard } from '../components/Bits';
import { CipherReveal } from '../components/CipherReveal';
import { LogPanel } from '../components/LogPanel';
import { ActionRow, VenueCard, WhyText } from '../components/Treasury';
import { useActionLog } from '../hooks/useActionLog';
import { useTreasury } from '../hooks/useTreasury';
import { compactMoney } from '../lib/format';

export default function AgentConsole() {
	const { configId } = useParams();
	const t = useTreasury(configId);
	const { lines, run: runWrapped, log } = useActionLog();
	const [busy, setBusy] = useState(false);
	const [auto, setAuto] = useState(false);
	const d = t.ctx.deployment;

	const symbol = d?.symbol ?? '';
	const floorRaw = d?.mandate ? BigInt(d.mandate.bufferFloorRaw) : 0n;
	const belowFloor = t.snapshot.bufferRaw < floorRaw;
	const latest = t.actions[0];

	const nextPreview = useMemo(() => t.nextProposal(), [t]);

	async function runNext(duePayout = false) {
		if (busy) return;
		setBusy(true);
		await runWrapped(async () => {
			const vendor = duePayout ? d?.vendors[0] : undefined;
			const proposal = t.nextProposal(vendor ? [{ vendor }] : []);
			if (!proposal) {
				log('Agent is idle — nothing to do within the mandate right now.', 'info');
				return;
			}
			log(`Agent proposes: ${proposal.kind} ${compactMoney(BigInt(proposal.amountRaw))} → ${proposal.venueLabel ?? proposal.counterpartyLabel}`);
			const res = await t.run(proposal, log);
			if (res?.result.decision === 'executed') log('Action executed and recorded.', 'ok');
		});
		setBusy(false);
	}

	if (!t.ctx.deployment && !t.loading) {
		return (
			<AppShell configId={configId}>
				<EmptyState title="Treasury not found">
					<Link to="/setup" className="text-accent">Stand up a treasury →</Link>
				</EmptyState>
			</AppShell>
		);
	}

	return (
		<AppShell configId={configId}>
			{!d ? (
				<Spinner label="Loading treasury…" />
			) : !d.mandate ? (
				<EmptyState title="Mandate not set yet">
					The agent can’t act until the owner sets its mandate.{' '}
					<Link to={`/d/${configId}/owner`} className="text-accent">Open owner controls →</Link>
				</EmptyState>
			) : (
				<>
					<div className="mb-5 flex flex-wrap items-end justify-between gap-3">
						<div>
							<div className="eyebrow">Agent operations console · decrypted view</div>
							<h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">{d.name}</h1>
							<p className="mt-1 text-sm text-ink-muted">
								The agent’s-eye view — real numbers, live. The agent proposes; Seal + the on-chain mandate
								authorize.
							</p>
						</div>
						<div className="flex items-center gap-2">
							<Pill tone="mandate">agent holds no keys</Pill>
							{t.loading ? <Spinner /> : null}
						</div>
					</div>

					<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
						<StatCard label="Treasury total">
							<CipherReveal revealed value={compactMoney(t.snapshot.totalRaw)} symbol={symbol} size="xl" />
						</StatCard>
						<StatCard label="Liquid buffer" hint={`floor ${compactMoney(floorRaw)}`}>
							<div className="flex items-center gap-2">
								<CipherReveal revealed value={compactMoney(t.snapshot.bufferRaw)} symbol={symbol} size="xl" />
								{belowFloor ? <Pill tone="danger">below floor</Pill> : <Pill tone="positive">healthy</Pill>}
							</div>
						</StatCard>
						<StatCard label="Deployed to venues">
							<CipherReveal revealed value={compactMoney(t.snapshot.deployedRaw)} symbol={symbol} size="xl" />
						</StatCard>
						<StatCard label="Max single move" hint={`rate ${d.mandate.maxMovesPerWindow}/window`}>
							<span className="tnum text-xl font-semibold text-ink">{compactMoney(BigInt(d.mandate.maxSingleMoveRaw), symbol)}</span>
						</StatCard>
					</div>

					<div className="mt-5 flex flex-wrap items-center gap-2">
						<button className="btn-primary" disabled={busy} onClick={() => runNext(false)}>
							{busy ? 'Working…' : 'Run next action'}
						</button>
						<button className="btn-ghost" disabled={busy} onClick={() => runNext(true)}>
							Trigger scheduled payout
						</button>
						<button className="btn-ghost" disabled={busy} onClick={() => void t.refresh()}>
							Refresh
						</button>
						<label className="ml-2 flex items-center gap-2 text-sm text-ink-muted">
							<input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
							auto-run
						</label>
						{nextPreview ? (
							<span className="text-xs text-ink-faint">
								next: {nextPreview.kind} → {nextPreview.venueLabel ?? nextPreview.counterpartyLabel}
							</span>
						) : (
							<span className="text-xs text-ink-faint">agent idle</span>
						)}
					</div>
					{auto ? <AutoRunner busy={busy} run={() => runNext(false)} /> : null}

					<LogPanel lines={lines} />

					<div className="mt-6 grid gap-5 lg:grid-cols-5">
						<div className="lg:col-span-3">
							<SectionTitle title="Venues" hint="Position vs cap. Confidential venues hide the amount; public venues reveal it." />
							<div className="grid gap-3 sm:grid-cols-2">
								{d.venues.map((v) => (
									<VenueCard key={v.id} venue={v} positionRaw={t.snapshot.positions[v.id] ?? 0n} revealed symbol={symbol} />
								))}
							</div>
						</div>
						<div className="lg:col-span-2">
							<SectionTitle title="Action feed" hint="propose → authorize → execute" />
							{latest?.why ? <div className="mb-3"><WhyText>{latest.why}</WhyText></div> : null}
							{t.actions.length === 0 ? (
								<EmptyState title="No actions yet">Run the agent to see it operate.</EmptyState>
							) : (
								<div className="space-y-2">
									{t.actions.slice(0, 12).map((a) => (
										<ActionRow key={a.id} a={a} revealed symbol={symbol} defaultOpen={a.id === latest?.id} />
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

// Fires one action shortly after each completes, while enabled.
function AutoRunner({ busy, run }: { busy: boolean; run: () => void }) {
	useEffect(() => {
		if (busy) return;
		const id = setTimeout(() => run(), 2500);
		return () => clearTimeout(id);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [busy]);
	return null;
}
