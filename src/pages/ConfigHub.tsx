import { useState } from 'react';
import { Link } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { EmptyState, Pill, SectionTitle } from '../components/Bits';
import { compactMoney, relativeTime } from '../lib/format';
import { removeDeployment } from '../lib/storage';
import { useDeployments } from '../hooks/useDeployments';

export default function ConfigHub() {
	const { deployments, reload } = useDeployments();
	const [confirmId, setConfirmId] = useState<string | null>(null);

	function remove(id: string) {
		removeDeployment(id);
		setConfirmId(null);
		reload();
	}

	return (
		<AppShell>
			<div className="mx-auto max-w-4xl">
				<div className="mb-4 flex items-center justify-between">
					<SectionTitle title="Treasuries" hint="Each is a confidential treasury with its own agent mandate." />
					<Link to="/setup" className="btn-primary">
						New treasury
					</Link>
				</div>
				{deployments.length === 0 ? (
					<EmptyState title="No treasuries yet">
						Stand one up to deploy a confidential stablecoin, fund the treasury, and put the agent under a
						Seal-governed mandate.
					</EmptyState>
				) : (
					<div className="space-y-2">
						{deployments.map((d) => (
							<div key={d.id} className="card flex items-center justify-between p-4">
								<Link to={`/d/${d.id}`} className="min-w-0 flex-1 hover:opacity-80">
									<div className="flex items-center gap-2">
										<span className="text-sm font-bold text-ink">{d.name}</span>
										<Pill tone="accent">{d.symbol}</Pill>
										{d.mandate ? <Pill tone="mandate">mandate live</Pill> : <Pill tone="dark">no mandate</Pill>}
									</div>
									<div className="mt-1 text-xs text-ink-muted">
										{d.venues.length} venues · floor {d.mandate ? compactMoney(BigInt(d.mandate.bufferFloorRaw)) : '—'} ·{' '}
										{relativeTime(d.createdAt)}
									</div>
									<div className="mt-0.5 tnum text-[10px] text-ink-faint">token {d.confidentialTokenId.slice(0, 16)}…</div>
								</Link>
								<div className="ml-3 flex shrink-0 items-center gap-2">
									{confirmId === d.id ? (
										<>
											<button className="btn-danger px-3 py-1.5 text-xs" onClick={() => remove(d.id)}>
												Delete
											</button>
											<button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setConfirmId(null)}>
												Cancel
											</button>
										</>
									) : (
										<button
											className="btn-ghost px-2.5 py-1.5 text-xs text-danger hover:bg-danger-soft"
											title="Remove this treasury from the app"
											onClick={() => setConfirmId(d.id)}
										>
											Remove
										</button>
									)}
								</div>
							</div>
						))}
					</div>
				)}
				<p className="mt-3 text-xs text-ink-muted">
					Remove only clears the treasury from this app (localStorage) — it doesn’t delete on-chain objects.
				</p>
			</div>
		</AppShell>
	);
}
