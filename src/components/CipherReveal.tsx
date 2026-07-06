// The hero motif (PRD §8): encrypted ▦▦▦ blocks that pop into a real figure.
// Consistent across member / competitor / regulator views — the same component
// renders ciphertext or cleartext depending on the viewer.

const SIZES = {
	sm: 'text-sm',
	md: 'text-base',
	lg: 'text-xl',
	xl: 'text-3xl',
} as const;

export function CipherReveal({
	revealed,
	value,
	symbol,
	blocks = 5,
	live = false,
	size = 'md',
	className = '',
}: {
	revealed: boolean;
	value?: string;
	symbol?: string;
	blocks?: number;
	live?: boolean;
	size?: keyof typeof SIZES;
	className?: string;
}) {
	const sz = SIZES[size];
	if (revealed && value !== undefined) {
		return (
			<span className={`tnum reveal-pop font-semibold text-reveal ${sz} ${className}`}>
				{value}
				{symbol ? <span className="ml-1 text-ink-muted">{symbol}</span> : null}
			</span>
		);
	}
	return (
		<span
			className={`cipher-blocks ${live ? 'cipher-live' : ''} ${sz} ${className}`}
			title="Encrypted on-chain"
			aria-label="encrypted"
		>
			{'▦'.repeat(blocks)}
		</span>
	);
}
