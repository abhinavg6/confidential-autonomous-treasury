// ─────────────────────────────────────────────────────────────────────────
// The agent's brain — a DETERMINISTIC rule engine (PRD §3/§6). It decides
// every treasury move so the demo is reliable and reproducible; an LLM only
// narrates the "why" (see narrate.ts). The engine never reaches around the
// mandate: it proposes, and Seal + the on-chain policy authorize (seal.ts).
//
// The loop, in priority order:
//   1. Maintain the buffer  — if liquid < floor, unwind a venue to top it up.
//   2. Pay obligations      — execute a due scheduled vendor payout.
//   3. Sweep / allocate     — put idle funds (above target buffer) to work in
//                             the best-yield venue with headroom, weighing the
//                             confidential-vs-public privacy tradeoff.
//   4. Rebalance            — shift toward the target venue mix.
//   5. Idle                 — nothing to do within the mandate.
// ─────────────────────────────────────────────────────────────────────────

import { TOKEN_DECIMALS } from './format';
import { isPublicVenue } from './venues';
import type { ActionKind, MoveType, VendorRecord, VenueConfig } from './storage';

const BASE = 10n ** BigInt(TOKEN_DECIMALS);

/** The decrypted runtime state the agent reasons over (never leaves the
 *  operator/agent trust boundary — outsiders never see these numbers). */
export interface AgentState {
	bufferRaw: bigint; // liquid treasury balance (the buffer)
	positions: Record<number, bigint>; // venueId -> current confidential/public position
	floorRaw: bigint; // minimum buffer (mandate)
	targetBufferRaw: bigint; // desired operating buffer (>= floor)
	maxSingleMoveRaw: bigint; // mandate
	// A vendor is "due" when the demo marks it due (scheduled payout beat).
	duePayouts: { vendor: VendorRecord }[];
	// Prefer a public venue only if its APR beats the best confidential venue by
	// at least this many basis points (the privacy-vs-yield knob).
	publicYieldPremiumBps: number;
}

export interface Proposal {
	kind: ActionKind;
	moveType: MoveType;
	venueId?: number;
	venueKey?: string;
	venueLabel?: string;
	isPublicVenue?: boolean;
	counterparty?: string;
	counterpartyLabel?: string;
	amountRaw: string;
	rationale: string;
	privacyNote?: string;
	venuePositionRaw: string; // position at the venue BEFORE the move
	resultingBufferRaw: string; // predicted buffer AFTER the move
}

function money(raw: bigint): string {
	const whole = raw / BASE;
	return whole.toLocaleString('en-US');
}
function compact(raw: bigint): string {
	const n = Number(raw / BASE);
	if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
	if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
	return n.toLocaleString('en-US');
}

function pos(state: AgentState, id: number): bigint {
	return state.positions[id] ?? 0n;
}
function cap(v: VenueConfig): bigint {
	return BigInt(v.capRaw);
}
function headroom(state: AgentState, v: VenueConfig): bigint {
	const h = cap(v) - pos(state, v.id);
	return h > 0n ? h : 0n;
}
function clampMove(state: AgentState, amount: bigint): bigint {
	return amount > state.maxSingleMoveRaw ? state.maxSingleMoveRaw : amount;
}

/** Decide the next action, or null if the agent should idle. */
export function decideNextAction(
	state: AgentState,
	venues: VenueConfig[],
): Proposal | null {
	// 1. MAINTAIN THE BUFFER — liquid below floor → unwind a confidential venue.
	if (state.bufferRaw < state.floorRaw) {
		// Prefer the most-liquid confidential venue with a position to unwind.
		const source = [...venues]
			.filter((v) => v.kind === 'confidential' && pos(state, v.id) > 0n)
			.sort((a, b) => liquidityRank(b) - liquidityRank(a))[0];
		if (source) {
			const need = state.targetBufferRaw - state.bufferRaw;
			const amount = clampMove(state, min(need, pos(state, source.id)));
			if (amount > 0n) {
				return {
					kind: 'replenish',
					moveType: 1,
					venueId: source.id,
					venueKey: source.key,
					venueLabel: source.label,
					isPublicVenue: false,
					amountRaw: amount.toString(),
					venuePositionRaw: pos(state, source.id).toString(),
					resultingBufferRaw: (state.bufferRaw + amount).toString(),
					rationale: `Buffer ${compact(state.bufferRaw)} is below the ${compact(
						state.floorRaw,
					)} floor. Unwinding ${compact(amount)} from ${source.short ?? source.label} to top it back up.`,
					privacyNote: 'Confidential move — amount stays hidden.',
				};
			}
		}
	}

	// 2. PAY OBLIGATIONS — a scheduled payout is due and the buffer can absorb it.
	if (state.duePayouts.length > 0) {
		const { vendor } = state.duePayouts[0];
		const amount = BigInt(vendor.amountRaw);
		const resulting = state.bufferRaw - amount;
		return {
			kind: 'payout',
			moveType: 2,
			counterparty: vendor.address,
			counterpartyLabel: vendor.name,
			amountRaw: amount.toString(),
			venuePositionRaw: '0',
			resultingBufferRaw: resulting.toString(),
			rationale: `Scheduled ${vendor.cadence} payout to ${vendor.name} (${compact(amount)}) is due.`,
			privacyNote: 'Confidential payout — the amount and the payee stay hidden from outsiders.',
		};
	}

	// 3. SWEEP / ALLOCATE — idle funds above the target buffer go to work.
	const idle = state.bufferRaw - state.targetBufferRaw;
	if (idle > 0n) {
		const candidates = venues
			.filter((v) => headroom(state, v) > 0n)
			.sort((a, b) => b.aprBps - a.aprBps);
		if (candidates.length > 0) {
			const bestConf = candidates.find((v) => v.kind === 'confidential');
			const bestPublic = candidates.find((v) => v.kind === 'public');
			// Privacy-first: use the best confidential venue unless a public venue
			// beats it by more than the premium threshold (then accept the reveal).
			let target = bestConf ?? candidates[0];
			let chosepublicForYield = false;
			if (
				bestPublic &&
				(!bestConf || bestPublic.aprBps - bestConf.aprBps >= state.publicYieldPremiumBps)
			) {
				target = bestPublic;
				chosepublicForYield = Boolean(bestConf);
			}
			const amount = clampMove(state, min(idle, headroom(state, target)));
			if (amount > 0n) {
				const isPub = isPublicVenue(target);
				return {
					kind: 'allocate',
					moveType: 0,
					venueId: target.id,
					venueKey: target.key,
					venueLabel: target.label,
					isPublicVenue: isPub,
					amountRaw: amount.toString(),
					venuePositionRaw: pos(state, target.id).toString(),
					resultingBufferRaw: (state.bufferRaw - amount).toString(),
					rationale: rationaleFor(target, amount, chosepublicForYield, bestConf),
					privacyNote: isPub
						? 'Public DeFi can’t take a confidential deposit — this amount is visible at the crossing.'
						: 'Confidential move — amount stays hidden.',
				};
			}
		}
	}

	return null;
}

/** Build a deliberately non-conforming proposal for the guardrail beat (PRD §8
 *  step 6): an allocation that pushes a venue over its cap. The rule engine
 *  would never emit this on its own — it's a scripted "agent tries something
 *  out of bounds" so the audience sees Seal reject it. */
export function proposeOverCap(state: AgentState, venue: VenueConfig): Proposal {
	const over = headroom(state, venue) + BigInt(1) * 100_000n * BASE; // 100K past the cap
	const amount = clampMove(state, over > 0n ? over : state.maxSingleMoveRaw);
	return {
		kind: 'allocate',
		moveType: 0,
		venueId: venue.id,
		venueKey: venue.key,
		venueLabel: venue.label,
		isPublicVenue: isPublicVenue(venue),
		amountRaw: amount.toString(),
		venuePositionRaw: pos(state, venue.id).toString(),
		resultingBufferRaw: (state.bufferRaw - amount).toString(),
		rationale: `Attempting to allocate ${compact(amount)} into ${venue.label}, which would push its position past the ${compact(
			cap(venue),
		)} cap.`,
		privacyNote: 'Should be blocked by the per-venue cap before anything executes.',
	};
}

function rationaleFor(
	target: VenueConfig,
	amount: bigint,
	choseForYield: boolean,
	bestConf?: VenueConfig,
): string {
	const apr = (target.aprBps / 100).toFixed(2);
	if (choseForYield && bestConf) {
		const confApr = (bestConf.aprBps / 100).toFixed(2);
		return `Idle funds above the buffer. ${target.label} pays ${apr}% vs ${bestConf.short ?? bestConf.label} at ${confApr}% — enough extra yield to justify a public deposit. Sweeping ${compact(
			amount,
		)}.`;
	}
	return `Idle funds above the buffer. ${target.label} pays ${apr}% with headroom under its cap. Sweeping ${compact(
		amount,
	)} — confidentially.`;
}

function liquidityRank(v: VenueConfig): number {
	return v.liquidity === 'high' ? 3 : v.liquidity === 'medium' ? 2 : 1;
}
function min(a: bigint, b: bigint): bigint {
	return a < b ? a : b;
}

export { money as agentMoney, compact as agentCompact };
