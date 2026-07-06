import { Link } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { CipherReveal } from '../components/CipherReveal';
import { Pill } from '../components/Bits';
import { useDeployments } from '../hooks/useDeployments';

function Point({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<div className="card p-5">
			<div className="text-sm font-bold text-ink">{title}</div>
			<div className="mt-1.5 text-sm text-ink-muted">{children}</div>
		</div>
	);
}

export default function Landing() {
	const { deployments } = useDeployments();
	const latest = deployments[0];
	return (
		<AppShell>
			<div className="mx-auto max-w-4xl">
				<div className="mb-3 flex items-center gap-2">
					<Pill tone="accent">Sui · Confidential Transfers + Seal MPC</Pill>
					<Pill tone="dark">devnet / testnet showcase</Pill>
				</div>
				<h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">
					An AI agent that <span className="text-accent">runs your treasury</span> — under limits it
					cannot break, with the numbers kept private.
				</h1>
				<p className="mt-4 max-w-2xl text-base text-ink-muted">
					Helm’s agent sweeps idle stablecoins, allocates across vetted venues, replenishes a liquidity
					buffer, and pays vendors — autonomously. Every action is authorized <em>outside the agent</em> by
					Seal MPC + on-chain policy, and balances and amounts are encrypted with Confidential Transfers, so
					the treasury’s size, structure, and payouts stay private.
				</p>

				<div className="mt-6 flex flex-wrap items-center gap-3">
					<Link to="/setup" className="btn-primary">
						Stand up a treasury
					</Link>
					{latest ? (
						<Link to={`/d/${latest.id}`} className="btn-ghost">
							Open “{latest.name}” →
						</Link>
					) : null}
					<Link to="/configs" className="btn-ghost">
						All treasuries
					</Link>
				</div>

				<div className="mt-8 grid gap-3 sm:grid-cols-2">
					<Point title="Agent-autonomy first">
						The agent is the product: it runs the treasury as an operation under an owner’s mandate it can’t
						override. It holds no keys — Seal + on-chain policy authorize every move.
					</Point>
					<Point title="Confidentiality as the amplifier">
						Running a treasury on a public ledger means anyone can read your total, runway, and who you pay.
						Hiding the numbers is what makes autonomous treasury management safe to actually use.
					</Point>
					<Point title="Hard limits, enforced outside the agent">
						Allowlisted venues, per-venue caps, a max single move, a minimum buffer, rate bounds, no new
						counterparties. A non-conforming proposal is rejected on-chain and never executes.
					</Point>
					<Point title="An honest privacy boundary">
						Two custodial venues accept confidential deposits (amounts stay{' '}
						<CipherReveal revealed={false} blocks={3} size="sm" />). Two public DeFi venues reveal the amount
						at the crossing — a real privacy-vs-yield tradeoff, shown, not papered over.
					</Point>
				</div>
			</div>
		</AppShell>
	);
}
