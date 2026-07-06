import { useParams } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { EmptyState, Pill, SectionTitle, StatCard } from '../components/Bits';
import { CipherReveal } from '../components/CipherReveal';
import { ActionRow } from '../components/Treasury';
import { useTreasury } from '../hooks/useTreasury';

export default function PublicExplorer() {
	const { configId } = useParams();
	const t = useTreasury(configId);
	const d = t.ctx.deployment;
	const symbol = d?.symbol ?? '';
	// Only public-venue deposits surface an amount; everything else is ▦▦▦.
	const publicActions = t.actions.filter((a) => a.isPublicVenue).length;

	return (
		<AppShell configId={configId}>
			<SectionTitle
				eyebrow="Public explorer · what an outsider sees"
				title="Moves happened — the amounts don’t"
				hint="Competitors and on-chain watchers see that the treasury acted, and when. They cannot see the total, the runway, the positions, or the payouts — except deposits into the public DeFi venues, which show a real amount at the crossing."
			/>

			<div className="grid gap-3 sm:grid-cols-3">
				<StatCard label="Treasury total" hint="unknowable to outsiders">
					<CipherReveal revealed={false} blocks={6} size="xl" live />
				</StatCard>
				<StatCard label="Buffer / runway" hint="hidden">
					<CipherReveal revealed={false} blocks={5} size="xl" />
				</StatCard>
				<StatCard label="Public-venue deposits" hint="the one thing that shows">
					<span className="tnum text-xl font-semibold text-warn">{publicActions}</span>
				</StatCard>
			</div>

			<div className="mt-6">
				<SectionTitle title="On-chain activity" hint="Same events as the agent sees — amounts blanked, public-venue crossings resolved." />
				{!d || t.actions.length === 0 ? (
					<EmptyState title="No activity yet">Run the agent to populate the public ledger view.</EmptyState>
				) : (
					<div className="space-y-2">
						{t.actions.slice(0, 14).map((a) => (
							<ActionRow key={a.id} a={a} revealed={false} symbol={symbol} />
						))}
					</div>
				)}
			</div>

			<div className="mt-4 flex items-center gap-2 text-xs text-ink-muted">
				<Pill tone="cipher">▦▦▦ confidential</Pill>
				<Pill tone="warn">public venue reveals</Pill>
				<span>Hides how much the treasury holds, moves, and pays — not that it’s active.</span>
			</div>
		</AppShell>
	);
}
