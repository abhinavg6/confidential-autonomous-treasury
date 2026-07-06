// The four vetted venues (PRD §4), split by the real technical line: who can
// accept a *confidential* deposit.
//
//  Confidential (custodial, account-based) — amount stays hidden:
//    1. Tokenized money-market / T-bill fund — higher yield, lower liquidity.
//    2. Custodial interest-bearing account   — higher liquidity, lower yield.
//  Public (permissionless DeFi) — deposit amount visible at the crossing:
//    3. On-chain lending market.
//    4. On-chain yield vault.
//
// The agent gets a truthful privacy-vs-yield tradeoff: confidential custodial
// yield (hidden) vs. public DeFi yield (visible).

import type { VenueConfig, VenueKind } from './storage';

export interface VenueTemplate {
	id: number;
	key: string;
	label: string;
	short: string;
	kind: VenueKind;
	aprBps: number;
	liquidity: 'high' | 'medium' | 'low';
	capDisplay: string; // default cap, human units (millions)
	description: string;
}

export const VENUE_TEMPLATES: VenueTemplate[] = [
	{
		id: 1,
		key: 'mmf',
		label: 'Tokenized money-market fund',
		short: 'MMF',
		kind: 'confidential',
		aprBps: 490,
		liquidity: 'low',
		capDisplay: '2,000,000',
		description:
			'A regulated issuer’s tokenized cash / T-bill product. Custodial and account-based, so it can accept a confidential transfer; the yield-bearing position is tracked off-chain. Higher yield, lower liquidity.',
	},
	{
		id: 2,
		key: 'custodial',
		label: 'Custodial interest account',
		short: 'Custodial',
		kind: 'confidential',
		aprBps: 410,
		liquidity: 'high',
		capDisplay: '1,500,000',
		description:
			'A partner custodian’s interest-bearing account that accepts the confidential stablecoin and pays interest. Higher liquidity, lower yield than the MMF.',
	},
	{
		id: 3,
		key: 'lending',
		label: 'On-chain lending market',
		short: 'Lending',
		kind: 'public',
		aprBps: 560,
		liquidity: 'high',
		capDisplay: '1,000,000',
		description:
			'A permissionless DeFi lending market. Supplying stablecoins earns a rate, but the deposit is public — the amount surfaces at the crossing. Higher rate, at the cost of revealing the size.',
	},
	{
		id: 4,
		key: 'vault',
		label: 'On-chain yield vault',
		short: 'Vault',
		kind: 'public',
		aprBps: 520,
		liquidity: 'medium',
		capDisplay: '1,000,000',
		description:
			'A permissionless DeFi yield vault. Public deposit, so the amount shows. There is no confidential DeFi today — the design is honest about that.',
	},
];

export function venueByKey(venues: VenueConfig[], key: string): VenueConfig | undefined {
	return venues.find((v) => v.key === key);
}
export function venueById(venues: VenueConfig[], id: number): VenueConfig | undefined {
	return venues.find((v) => v.id === id);
}
export function isPublicVenue(v: VenueConfig): boolean {
	return v.kind === 'public';
}
export function aprLabel(bps: number): string {
	return `${(bps / 100).toFixed(2)}%`;
}
