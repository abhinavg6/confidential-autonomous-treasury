// Helm mark — a ship's-helm ring (the treasury under command) with one spoke
// segment "encrypted" to nod at the confidential motif.
export function Mark({ size = 28 }: { size?: number }) {
	return (
		<svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
			<circle cx="16" cy="16" r="7.5" stroke="var(--accent)" strokeWidth="2.2" />
			<circle cx="16" cy="16" r="2.4" fill="var(--accent)" />
			<path d="M16 2.5v6M16 23.5v6M2.5 16h6M23.5 16h6" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" />
			<path d="M6.3 6.3l3.4 3.4M22.3 22.3l3.4 3.4M25.7 6.3l-3.4 3.4" stroke="var(--secondary)" strokeWidth="2.2" strokeLinecap="round" />
			<path d="M9.7 22.3l-3.4 3.4" stroke="var(--cipher)" strokeWidth="2.2" strokeLinecap="round" />
		</svg>
	);
}

export function Brand() {
	return (
		<div className="flex items-center gap-2.5">
			<Mark />
			<div className="leading-none">
				<div className="text-[15px] font-bold tracking-tight text-ink">Helm</div>
				<div className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.13em] text-ink-muted">
					Confidential Autonomous Treasury
				</div>
			</div>
		</div>
	);
}
