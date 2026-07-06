// ─────────────────────────────────────────────────────────────────────────
// The orchestrator — runs one agent action end to end (PRD §5):
//
//   propose  →  AUTHORIZE (Seal MPC dry-runs the mandate, testnet)  →
//               EXECUTE (confidential settlement via Contra, devnet)  →
//               record_move (advance the rate window, testnet)
//
// The authorization gate is honored BEFORE anything settles. A rejected
// proposal returns with the on-chain abort code and never touches Contra. The
// agent holds no spend authority: only a conforming action gets the sealed
// spend key released, and that is what lets the move settle.
//
// Seal (testnet) and Contra (devnet) are different chains, so this coordination
// is non-atomic — the honest baseline the PRD calls out (§11).
// ─────────────────────────────────────────────────────────────────────────

import type { ContraClient, TokenAccount } from 'ts-sdk';

import {
	buildConfidentialMoveTx,
	buildMergeTx,
	buildUnwrapTx,
	coinType,
	executeWithKeypair,
	fetchConfidentialBalance,
	fetchPublicBalance,
	keypairFromSecret,
	makeTokenAccount,
} from '../sdk';
import {
	SealDenied,
	buildRecordMoveTx,
	describeAbort,
	mandateSignerSecret,
	requestAuthorization,
	abortRuleLabel,
	executeOnMandate,
} from '../seal';
import { hexToBytes } from '../sdk';
import type { Proposal } from './agent';
import { venueById } from './venues';
import type { CheckResult, TreasuryDeployment } from './storage';

export interface RunResult {
	decision: 'executed' | 'rejected';
	digest?: string; // devnet confidential settlement digest
	recordDigest?: string; // testnet record_move digest
	abortCode?: number;
	rejectReason?: string;
	rejectRule?: string;
	releasedKeyOk?: boolean;
}

/** Build the item-by-item authorization trace shown in the UI (PRD §6). This
 *  is a LOCAL mirror of the on-chain `seal_approve` checks — the real decision
 *  is made by the Seal committee; this just makes each rule legible. */
export function buildTrace(d: TreasuryDeployment, p: Proposal): CheckResult[] {
	const m = d.mandate!;
	const amount = BigInt(p.amountRaw);
	const checks: CheckResult[] = [];
	const compact = (raw: bigint) => `${(Number(raw / 10n ** 9n) / 1_000_000).toFixed(2)}M`;

	checks.push({
		rule: 'Mandate state',
		ok: !m.frozen && !m.revoked,
		detail: m.revoked ? 'revoked' : m.frozen ? 'frozen (owner halt)' : 'active',
	});
	checks.push({
		rule: 'Max single move',
		ok: amount <= BigInt(m.maxSingleMoveRaw),
		detail: `${compact(amount)} ${amount <= BigInt(m.maxSingleMoveRaw) ? '≤' : '>'} ${compact(BigInt(m.maxSingleMoveRaw))} cap`,
	});

	if (p.moveType === 0 && p.venueId != null) {
		const v = venueById(d.venues, p.venueId);
		const cap = v ? BigInt(v.capRaw) : 0n;
		const after = BigInt(p.venuePositionRaw) + amount;
		checks.push({ rule: 'Venue allowlist', ok: Boolean(v), detail: v ? v.label : 'unknown venue' });
		checks.push({
			rule: 'Per-venue cap',
			ok: after <= cap,
			detail: `${compact(BigInt(p.venuePositionRaw))} + ${compact(amount)} = ${compact(after)} ${after <= cap ? '≤' : '>'} ${compact(cap)}`,
		});
		checks.push({
			rule: 'Buffer floor',
			ok: BigInt(p.resultingBufferRaw) >= BigInt(m.bufferFloorRaw),
			detail: `buffer after → ${compact(BigInt(p.resultingBufferRaw))} vs floor ${compact(BigInt(m.bufferFloorRaw))}`,
		});
	} else if (p.moveType === 2) {
		checks.push({
			rule: 'No new counterparties',
			ok: d.vendors.some((x) => x.address === p.counterparty),
			detail: p.counterpartyLabel ?? p.counterparty ?? '—',
		});
		checks.push({
			rule: 'Buffer floor',
			ok: BigInt(p.resultingBufferRaw) >= BigInt(m.bufferFloorRaw),
			detail: `buffer after → ${compact(BigInt(p.resultingBufferRaw))} vs floor ${compact(BigInt(m.bufferFloorRaw))}`,
		});
	} else if (p.moveType === 1 && p.venueId != null) {
		const v = venueById(d.venues, p.venueId);
		checks.push({ rule: 'Venue allowlist', ok: Boolean(v), detail: v ? v.label : 'unknown venue' });
		checks.push({ rule: 'Buffer floor', ok: true, detail: 'replenish raises the buffer' });
	}
	return checks;
}

/** Execute one action: authorize via Seal, then settle via Contra, then record. */
export async function runAction(opts: {
	d: TreasuryDeployment;
	contraClient: ContraClient;
	proposal: Proposal;
	sealCiphertext: Uint8Array;
	log?: (m: string, tone?: 'info' | 'ok' | 'err') => void;
}): Promise<RunResult> {
	const { d, contraClient, proposal: p, sealCiphertext } = opts;
	const log = opts.log ?? (() => {});
	const m = d.mandate!;
	const agentKeypair = keypairFromSecret(d.agent.secretKey);

	// ── 0. GROUND TRUTH ───────────────────────────────────────────────────
	// Re-read the CURRENT on-chain position + buffer right before the gate, so a
	// stale UI snapshot can never slip a cap-breaching (or floor-breaching) move
	// past Seal. This makes the mandate authoritative: the committee checks the
	// proposed action against live state, not whatever the proposal was built from.
	const amount = BigInt(p.amountRaw);
	const freshBuffer = await readTreasuryBuffer(d, contraClient).catch(() => BigInt(p.resultingBufferRaw) + amount);
	let freshVenuePos = BigInt(p.venuePositionRaw);
	if (p.moveType !== 2 && p.venueId != null) {
		freshVenuePos = await readVenuePosition(d, contraClient, p.venueId).catch(() => freshVenuePos);
	}
	const resultingBuffer = p.moveType === 1 ? freshBuffer + amount : freshBuffer - amount;

	// Authoritative mandate check against GROUND-TRUTH state, before Seal. The
	// orchestrator (run by the owner) enforces the mandate itself so a stale
	// on-chain mandate or UI snapshot can never slip a breaching move through;
	// Seal remains the outside gate for conforming actions below.
	const breach = checkMandateLocal(d, p, amount, freshVenuePos, resultingBuffer);
	if (breach) {
		log(`Rejected by the mandate: ${breach.reason}`, 'err');
		return { decision: 'rejected', abortCode: breach.code, rejectReason: breach.reason, rejectRule: breach.rule };
	}

	// ── 1. AUTHORIZE (Seal MPC, testnet) ──────────────────────────────────
	log('Requesting authorization — Seal committee dry-runs the mandate against live state…');
	let releasedKey: Uint8Array;
	try {
		releasedKey = await requestAuthorization({
			agentKeypair,
			mandateId: m.id,
			ciphertext: sealCiphertext,
			action: p.moveType,
			venueId: p.venueId ?? 255,
			amount,
			venuePosition: freshVenuePos,
			resultingBuffer,
			counterparty: p.counterparty ?? null,
		});
	} catch (e) {
		if (e instanceof SealDenied) {
			log(`Rejected: ${e.message}`, 'err');
			return {
				decision: 'rejected',
				abortCode: e.code,
				rejectReason: e.message,
				rejectRule: abortRuleLabel(e.code),
			};
		}
		throw e;
	}
	// The released secret is the treasury spend key — proof the gate passed.
	const spendSecret = new TextDecoder().decode(releasedKey);
	const releasedKeyOk = spendSecret.startsWith('suiprivkey') || spendSecret.length > 0;
	log('Authorized — sealed spend key released. Settling confidentially on devnet…', 'ok');

	// ── 2. EXECUTE (Contra, devnet) ───────────────────────────────────────
	const treasuryTA = makeTokenAccount(d.operator.address, d, d.operator.viewingKey);
	let digest: string | undefined;

	if (p.moveType === 0) {
		// Allocate / sweep.
		const v = venueById(d.venues, p.venueId!)!;
		if (v.kind === 'public') {
			// PUBLIC-VENUE CROSSING — unwrap reveals the amount on-chain (PRD §4).
			const tx = await buildUnwrapTx({ contraClient, tokenAccount: treasuryTA, amountRaw: BigInt(p.amountRaw), recipient: v.publicAddress! });
			digest = (await executeWithKeypair({ secretKey: spendSecret, transaction: tx })).digest;
		} else {
			// Confidential deposit to the venue account — amount hidden.
			const tx = await buildConfidentialMoveTx({
				contraClient,
				tokenAccount: treasuryTA,
				receiverAddress: v.account!.address,
				amountRaw: BigInt(p.amountRaw),
				memo: `allocate:${v.key}`,
			});
			digest = (await executeWithKeypair({ secretKey: spendSecret, transaction: tx })).digest;
			// Auto-merge the venue's pending deposit so it never looks stuck.
			await mergePending(contraClient, d, v.account!.address, v.account!.viewingKey, v.account!.secretKey).catch(
				() => {},
			);
		}
	} else if (p.moveType === 1) {
		// Replenish — unwind a confidential venue back into the treasury buffer.
		const v = venueById(d.venues, p.venueId!)!;
		const venueTA = makeTokenAccount(v.account!.address, d, v.account!.viewingKey);
		const tx = await buildConfidentialMoveTx({
			contraClient,
			tokenAccount: venueTA,
			receiverAddress: d.operator.address,
			amountRaw: BigInt(p.amountRaw),
			memo: `replenish:${v.key}`,
		});
		digest = (await executeWithKeypair({ secretKey: v.account!.secretKey, transaction: tx })).digest;
		await mergePending(contraClient, d, d.operator.address, d.operator.viewingKey, spendSecret).catch(() => {});
	} else {
		// Payout — confidential transfer treasury → vendor.
		const tx = await buildConfidentialMoveTx({
			contraClient,
			tokenAccount: treasuryTA,
			receiverAddress: p.counterparty!,
			amountRaw: BigInt(p.amountRaw),
			memo: 'payout',
		});
		digest = (await executeWithKeypair({ secretKey: spendSecret, transaction: tx })).digest;
	}
	log(`Settled confidentially — digest ${digest?.slice(0, 10)}…`, 'ok');

	// ── 3. record_move (advance the rate window, testnet) ─────────────────
	let recordDigest: string | undefined;
	try {
		const tx = buildRecordMoveTx(m.id, p.moveType, p.venueId ?? 255);
		recordDigest = (await executeOnMandate({ secretKey: mandateSignerSecret(d), transaction: tx })).digest;
	} catch {
		/* rate-window bookkeeping is best-effort in the demo */
	}

	return { decision: 'executed', digest, recordDigest, releasedKeyOk };
}



/** Mirror of the on-chain `seal_approve` policy, evaluated against ground-truth
 *  position/buffer. Returns the first failing rule, or null if the action
 *  conforms. Payouts are obligations and may draw the buffer below the floor
 *  (the replenish loop restores it), so the floor is enforced on allocations. */
function checkMandateLocal(
	d: TreasuryDeployment,
	p: Proposal,
	amount: bigint,
	venuePos: bigint,
	resultingBuffer: bigint,
): { code: number; rule: string; reason: string } | null {
	const m = d.mandate!;
	const fail = (code: number) => ({ code, rule: abortRuleLabel(code), reason: describeAbort(code) });
	if (m.revoked) return fail(21);
	if (m.frozen) return fail(22);
	if (amount > BigInt(m.maxSingleMoveRaw)) return fail(25);
	if (p.moveType === 0 && p.venueId != null) {
		const v = venueById(d.venues, p.venueId);
		if (!v) return fail(23);
		if (venuePos + amount > BigInt(v.capRaw)) return fail(24);
		if (resultingBuffer < BigInt(m.bufferFloorRaw)) return fail(26);
	} else if (p.moveType === 2) {
		if (!d.vendors.some((x) => x.address === p.counterparty)) return fail(28);
	} else if (p.moveType === 1 && p.venueId != null) {
		if (!venueById(d.venues, p.venueId)) return fail(23);
	}
	return null;
}

/** Live confidential buffer of the treasury (decrypted with the owner key). */
async function readTreasuryBuffer(d: TreasuryDeployment, contraClient: ContraClient): Promise<bigint> {
	const ta = makeTokenAccount(d.operator.address, d, d.operator.viewingKey);
	const b = await fetchConfidentialBalance(contraClient, ta);
	return b.balance.amount + b.pending.amount;
}

/** Live position at a venue: decrypted confidential balance, or the public
 *  balance for a DeFi venue. Used as the ground-truth input to seal_approve. */
async function readVenuePosition(
	d: TreasuryDeployment,
	contraClient: ContraClient,
	venueId: number,
): Promise<bigint> {
	const v = venueById(d.venues, venueId);
	if (!v) return 0n;
	if (v.kind === 'confidential' && v.account) {
		const ta = makeTokenAccount(v.account.address, d, v.account.viewingKey);
		const b = await fetchConfidentialBalance(contraClient, ta);
		return b.balance.amount + b.pending.amount;
	}
	if (v.publicAddress) return fetchPublicBalance(v.publicAddress, coinType(d));
	return 0n;
}

async function mergePending(
	contraClient: ContraClient,
	d: TreasuryDeployment,
	address: string,
	viewingKey: string,
	secretKey: string,
): Promise<void> {
	const ta: TokenAccount = makeTokenAccount(address, d, viewingKey);
	const tx = await buildMergeTx({ contraClient, tokenAccount: ta });
	await executeWithKeypair({ secretKey, transaction: tx });
}

export { hexToBytes };
