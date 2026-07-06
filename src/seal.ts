// ─────────────────────────────────────────────────────────────────────────
// Seal MPC governed treasury mandate (TESTNET) — the load-bearing gate (PRD §5).
//
// The treasury's confidential-move signing key (the "spend key") is SEALED
// under an on-chain `TreasuryMandate`. The AI agent holds no spend authority.
// To execute any move the agent must get the Seal MPC committee to release the
// spend key, which the committee only does after dry-running
// `mandate::seal_approve` against the proposed action:
//
//     allowlisted venue? within the per-venue cap? under max single move?
//     buffer floor preserved? within rate bounds? not a new counterparty?
//
// A conforming action releases the key → the orchestrator settles the
// confidential move on devnet (Contra). A non-conforming action aborts on-chain
// → the key is never released → the move never executes, and the attempt lands
// in the auditor's exception log.
//
// Seal and Contra live on different networks (Seal testnet, Contra devnet), so
// the authorization gate and the confidential settlement are coordinated by the
// orchestrator across networks — non-atomic, but the gate is always honored
// BEFORE the confidential move runs (PRD §11).
// ─────────────────────────────────────────────────────────────────────────

import { SealClient, SessionKey } from '@mysten/seal';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { fromHex, toHex } from '@mysten/sui/utils';

import {
	MANDATE_NETWORK,
	MANDATE_OPERATOR_SECRET,
	MANDATE_PACKAGE_ID,
	SEAL_MPC_AGGREGATOR,
	SEAL_MPC_OBJECT_ID,
	SEAL_SESSION_TTL_MIN,
	mandateBaseUrl,
	sealConfigured,
} from './network';
import { createdWithTypes, execTx } from './sdk';
import type { MoveType } from './lib/storage';

const MPC_THRESHOLD = 1;
const CLOCK_ID = '0x6';
const NULL_ADDRESS = '0x0000000000000000000000000000000000000000000000000000000000000000';

let _mrpc: SuiGrpcClient | null = null;
export function mandateRpc(): SuiGrpcClient {
	if (!_mrpc) _mrpc = new SuiGrpcClient({ network: MANDATE_NETWORK, baseUrl: mandateBaseUrl() });
	return _mrpc;
}

/** Whether a funded testnet operator key is configured in .env. */
export function mandateSignerConfigured(): boolean {
	return Boolean(MANDATE_OPERATOR_SECRET);
}

/** The secret used to sign testnet writes: the configured funded key if set,
 *  else the deployment's (in-browser) operator key. */
export function mandateSignerSecret(d: { operator: { secretKey: string } }): string {
	return MANDATE_OPERATOR_SECRET || d.operator.secretKey;
}

export function mandateSignerAddress(d: { operator: { secretKey: string } }): string {
	return Ed25519Keypair.fromSecretKey(mandateSignerSecret(d)).toSuiAddress();
}

export async function mandateFaucet(address: string): Promise<void> {
	const url = `https://faucet.${MANDATE_NETWORK}.sui.io/v2/gas`;
	await fetch(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ FixedAmountRequest: { recipient: address } }),
	}).catch(() => {});
}

/** Execute a testnet (mandate) transaction over gRPC. Identities are reused
 *  across chains since Sui addresses are chain-agnostic. */
export async function executeOnMandate(opts: {
	secretKey: string;
	transaction: Transaction;
}): Promise<{ digest: string; created: { objectId: string; type: string }[] }> {
	const txn = await execTx(mandateRpc(), opts.secretKey, opts.transaction, {
		effects: true,
		objectTypes: true,
	});
	return { digest: txn.digest, created: createdWithTypes(txn) };
}

let _seal: SealClient | null = null;
export function sealClient(): SealClient {
	if (!_seal) {
		_seal = new SealClient({
			suiClient: mandateRpc() as any,
			// A committee-mode key server (the Seal MPC committee) routes fetch-key
			// calls through an aggregator, so `aggregatorUrl` is required for it.
			// Independent key servers must omit it — so only include when set.
			serverConfigs: [
				{
					objectId: SEAL_MPC_OBJECT_ID,
					weight: 1,
					...(SEAL_MPC_AGGREGATOR ? { aggregatorUrl: SEAL_MPC_AGGREGATOR } : {}),
				},
			],
			verifyKeyServers: false,
		});
	}
	return _seal;
}

export { sealConfigured };

// ── Identity binding (ciphertext ↔ mandate) ──────────────────────────────

/** Seal identity = <mandate_id_bytes> + ":spend". The on-chain `seal_approve`
 *  checks the identity `starts_with` the mandate object id. The sealed secret
 *  is the treasury spend key (not action-specific), so the identity is stable;
 *  the action parameters are enforced as `seal_approve` arguments, not identity. */
export function identityBytes(mandateId: string): Uint8Array {
	const idBytes = fromHex(mandateId);
	const suffix = new TextEncoder().encode(':spend');
	const out = new Uint8Array(idBytes.length + suffix.length);
	out.set(idBytes, 0);
	out.set(suffix, idBytes.length);
	return out;
}
export function identityHex(mandateId: string): string {
	return toHex(identityBytes(mandateId));
}

// ── SessionKey (one personal-message signature per agent / TTL) ───────────

const _sessions = new Map<string, { key: SessionKey; expiresAt: number }>();

export async function getSessionKey(agentKeypair: Ed25519Keypair): Promise<SessionKey> {
	const addr = agentKeypair.toSuiAddress();
	const cached = _sessions.get(addr);
	if (cached && cached.expiresAt > Date.now() + 30_000 && !cached.key.isExpired()) return cached.key;

	const sessionKey = await SessionKey.create({
		address: addr,
		packageId: MANDATE_PACKAGE_ID,
		ttlMin: SEAL_SESSION_TTL_MIN,
		suiClient: mandateRpc() as any,
	});
	const message = sessionKey.getPersonalMessage();
	const { signature } = await agentKeypair.signPersonalMessage(message);
	await sessionKey.setPersonalMessageSignature(signature);
	_sessions.set(addr, { key: sessionKey, expiresAt: Date.now() + SEAL_SESSION_TTL_MIN * 60_000 });
	return sessionKey;
}

// ── Seal the treasury spend key (bound to the mandate identity) ───────────

export async function encryptSpendKey(mandateId: string, spendKey: Uint8Array): Promise<Uint8Array> {
	const { encryptedObject } = await sealClient().encrypt({
		threshold: MPC_THRESHOLD,
		packageId: MANDATE_PACKAGE_ID,
		id: identityHex(mandateId),
		data: spendKey,
	});
	return encryptedObject;
}

// ── Mandate lifecycle (operator signs on testnet) ────────────────────────

export interface CreateMandateArgs {
	agent: string;
	venueIds: number[];
	venueLabels: string[];
	venueIsPublic: boolean[];
	venueCaps: bigint[];
	bufferFloor: bigint;
	maxSingleMove: bigint;
	windowMs: number;
	maxMovesPerWindow: number;
	vendors: string[];
	label: string;
}

export function buildCreateMandateTx(a: CreateMandateArgs): Transaction {
	const tx = new Transaction();
	tx.moveCall({
		target: `${MANDATE_PACKAGE_ID}::mandate::create`,
		arguments: [
			tx.pure.address(a.agent),
			tx.pure.vector('u8', a.venueIds),
			tx.makeMoveVec({
				type: 'vector<u8>',
				elements: a.venueLabels.map((s) => tx.pure.vector('u8', Array.from(new TextEncoder().encode(s)))),
			}),
			tx.pure.vector('bool', a.venueIsPublic),
			tx.pure.vector('u64', a.venueCaps),
			tx.pure.u64(a.bufferFloor),
			tx.pure.u64(a.maxSingleMove),
			tx.pure.u64(BigInt(a.windowMs)),
			tx.pure.u64(BigInt(a.maxMovesPerWindow)),
			tx.pure.vector('address', a.vendors),
			tx.pure.string(a.label),
		],
	});
	return tx;
}

export function buildInitializeSealTx(mandateId: string, secretHash: number[], ciphertext: number[]): Transaction {
	const tx = new Transaction();
	tx.moveCall({
		target: `${MANDATE_PACKAGE_ID}::mandate::initialize_seal`,
		arguments: [tx.object(mandateId), tx.pure.vector('u8', secretHash), tx.pure.vector('u8', ciphertext)],
	});
	return tx;
}

// ── Owner controls (mandate editor + freeze/revoke — PRD §6/§8) ───────────

export function buildSetVenueCapTx(mandateId: string, venueId: number, cap: bigint): Transaction {
	const tx = new Transaction();
	tx.moveCall({
		target: `${MANDATE_PACKAGE_ID}::mandate::set_venue_cap`,
		arguments: [tx.object(mandateId), tx.pure.u8(venueId), tx.pure.u64(cap)],
	});
	return tx;
}

export function buildSetBufferFloorTx(mandateId: string, floor: bigint): Transaction {
	const tx = new Transaction();
	tx.moveCall({
		target: `${MANDATE_PACKAGE_ID}::mandate::set_buffer_floor`,
		arguments: [tx.object(mandateId), tx.pure.u64(floor)],
	});
	return tx;
}

export function buildSetMaxMoveTx(mandateId: string, max: bigint): Transaction {
	const tx = new Transaction();
	tx.moveCall({
		target: `${MANDATE_PACKAGE_ID}::mandate::set_max_single_move`,
		arguments: [tx.object(mandateId), tx.pure.u64(max)],
	});
	return tx;
}

export function buildSetFrozenTx(mandateId: string, frozen: boolean): Transaction {
	const tx = new Transaction();
	tx.moveCall({
		target: `${MANDATE_PACKAGE_ID}::mandate::set_frozen`,
		arguments: [tx.object(mandateId), tx.pure.bool(frozen)],
	});
	return tx;
}

export function buildRevokeMandateTx(mandateId: string): Transaction {
	const tx = new Transaction();
	tx.moveCall({ target: `${MANDATE_PACKAGE_ID}::mandate::revoke`, arguments: [tx.object(mandateId)] });
	return tx;
}

/** Advance the rate window after an authorized move executes (owner/agent). */
export function buildRecordMoveTx(mandateId: string, action: MoveType, venueId: number): Transaction {
	const tx = new Transaction();
	tx.moveCall({
		target: `${MANDATE_PACKAGE_ID}::mandate::record_move`,
		arguments: [tx.object(mandateId), tx.pure.u8(action), tx.pure.u8(venueId), tx.object(CLOCK_ID)],
	});
	return tx;
}

// ── The authorization gate: ask the committee to dry-run seal_approve ──────

export class SealDenied extends Error {
	constructor(
		public code: number,
		message: string,
	) {
		super(message);
		this.name = 'SealDenied';
	}
}

export interface AuthorizeArgs {
	agentKeypair: Ed25519Keypair;
	mandateId: string;
	ciphertext: Uint8Array; // sealed spend key
	action: MoveType;
	venueId: number; // 255 for payout
	amount: bigint;
	venuePosition: bigint; // current confidential position at the venue (orchestrator-reported)
	resultingBuffer: bigint; // post-move liquid buffer (orchestrator-reported)
	counterparty?: string | null; // vendor address for a payout
}

/** Returns the released spend key (plaintext), or throws SealDenied with the
 *  on-chain abort code if the mandate rejects the action. */
export async function requestAuthorization(a: AuthorizeArgs): Promise<Uint8Array> {
	const sessionKey = await getSessionKey(a.agentKeypair);
	const tx = buildSealApproveTx(a);
	const txBytes = await tx.build({ client: mandateRpc() as any, onlyTransactionKind: true });
	try {
		return await sealClient().decrypt({ data: a.ciphertext, sessionKey, txBytes });
	} catch (e) {
		const err = e as { name?: string; message?: string };
		const raw = [err?.name, err?.message].filter(Boolean).join(': ') || String(e);
		// eslint-disable-next-line no-console
		console.error('Seal authorization failed:', e);
		const m = raw.match(/MoveAbort\([^)]*,\s*(\d+)\)/) ?? raw.match(/abort[_ ]?code[=:\s]+(\d+)/i);
		if (m) throw new SealDenied(Number(m[1]), describeAbort(Number(m[1])));
		throw new SealDenied(-1, raw || 'Seal request failed (see console)');
	}
}

function buildSealApproveTx(a: AuthorizeArgs): Transaction {
	const tx = new Transaction();
	const id = Array.from(identityBytes(a.mandateId));
	tx.moveCall({
		target: `${MANDATE_PACKAGE_ID}::mandate::seal_approve`,
		arguments: [
			tx.pure.vector('u8', id),
			tx.object(a.mandateId),
			tx.pure.u8(a.action),
			tx.pure.u8(a.venueId),
			tx.pure.u64(a.amount),
			tx.pure.u64(a.venuePosition),
			tx.pure.u64(a.resultingBuffer),
			tx.pure.address(a.counterparty ?? NULL_ADDRESS),
			tx.object(CLOCK_ID),
		],
	});
	return tx;
}

export function describeAbort(code: number, raw?: string): string {
	switch (code) {
		case 11:
			return 'Mandate already initialized';
		case 13:
			return 'Mandate not initialized (sealed spend key not yet bound)';
		case 14:
			return 'Caller is not the mandated agent';
		case 20:
			return 'Ciphertext identity does not match the mandate';
		case 21:
			return 'Mandate has been revoked (owner shut the agent down)';
		case 22:
			return 'Treasury is frozen (owner halt)';
		case 23:
			return 'Venue is not on the allowlist';
		case 24:
			return 'Move would exceed the venue’s allocation cap';
		case 25:
			return 'Move exceeds the maximum single-move size';
		case 26:
			return 'Move would breach the minimum liquidity buffer';
		case 27:
			return 'Rate limit: too many moves in the window';
		case 28:
			return 'New counterparty — vendor is not on the allowlist';
		default:
			return raw ? `Mandate denied (${code}): ${raw}` : `Mandate denied (code ${code})`;
	}
}

/** Short reason keyed to the mandate rule, for the auditor exception log. */
export function abortRuleLabel(code: number): string {
	switch (code) {
		case 23:
			return 'Venue allowlist';
		case 24:
			return 'Per-venue cap';
		case 25:
			return 'Max single move';
		case 26:
			return 'Buffer floor';
		case 27:
			return 'Rate limit';
		case 28:
			return 'No new counterparties';
		case 21:
			return 'Revoked';
		case 22:
			return 'Frozen';
		default:
			return 'Mandate';
	}
}
