import { type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { Brand } from './Brand';
import { Pill, ThemeToggle } from './Bits';
import { MANDATE_NETWORK, NETWORK, sealConfigured } from '../network';

function NavTab({ to, label, active }: { to: string; label: string; active: boolean }) {
	return (
		<Link
			to={to}
			className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
				active ? 'bg-accent-soft text-accent-ink' : 'text-ink-muted hover:bg-surface hover:text-ink'
			}`}
		>
			{label}
		</Link>
	);
}

export function AppShell({ configId, children }: { configId?: string; children: ReactNode }) {
	const { pathname } = useLocation();
	const base = configId ? `/d/${configId}` : '';
	const tabs = configId
		? [
				{ to: base, label: 'Agent console' },
				{ to: `${base}/authorization`, label: 'Authorization' },
				{ to: `${base}/public`, label: 'Public explorer' },
				{ to: `${base}/auditor`, label: 'Risk committee' },
				{ to: `${base}/owner`, label: 'Owner' },
			]
		: [];

	return (
		<div className="min-h-screen bg-canvas">
			<header className="sticky top-0 z-20 border-b border-line bg-card/85 backdrop-blur">
				<div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
					<div className="flex items-center gap-5">
						<Link to="/">
							<Brand />
						</Link>
						{tabs.length > 0 ? (
							<nav className="hidden items-center gap-1 lg:flex">
								{tabs.map((t) => (
									<NavTab
										key={t.to}
										to={t.to}
										label={t.label}
										active={t.to === base ? pathname === base : pathname.startsWith(t.to)}
									/>
								))}
							</nav>
						) : null}
					</div>
					<div className="flex items-center gap-2">
						<Pill tone="accent">contra · {NETWORK}</Pill>
						<Pill tone={sealConfigured() ? 'mandate' : 'dark'}>
							seal · {sealConfigured() ? MANDATE_NETWORK : 'off'}
						</Pill>
						<Link to="/configs" className="btn-ghost px-2.5 py-2 text-xs">
							Treasuries
						</Link>
						<ThemeToggle />
					</div>
				</div>
				{tabs.length > 0 ? (
					<nav className="flex items-center gap-1 overflow-x-auto px-4 pb-2 lg:hidden">
						{tabs.map((t) => (
							<NavTab
								key={t.to}
								to={t.to}
								label={t.label}
								active={t.to === base ? pathname === base : pathname.startsWith(t.to)}
							/>
						))}
					</nav>
				) : null}
			</header>
			<main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
		</div>
	);
}
