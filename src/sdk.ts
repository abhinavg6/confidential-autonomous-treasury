// ─────────────────────────────────────────────────────────────────────────
// Helm SDK — all Sui + Confidential Transfers (Contra) calls for the treasury.
//
// Data access is gRPC (SuiGrpcClient) — JSON-RPC is being decommissioned. The
// confidential stablecoin is published IN-BROWSER from the prebuilt bytecode
// bundle (stock regulated token + contra) — no Sui CLI (mirrors the
// confidential-payroll app). The on-chain token keeps the bundle's default
// ticker; each treasury is labelled with its chosen symbol in the app.
//
// Treasury moves map onto Contra primitives:
//   • fund treasury            → mint + wrap into the treasury confidential account
//   • sweep / allocate (conf.) → confidential transfer  treasury → venue account
//   • rebalance (conf.)        → confidential transfer  venueA  → venueB (via treasury)
//   • allocate (public DeFi)   → UNWRAP  (amount becomes public — the crossing, PRD §4)
//   • buffer replenish         → confidential transfer  venue   → treasury
//   • vendor payout            → confidential transfer  treasury → vendor
//
// Confidential-account transfers must be signed by THAT account's owner key
// (Contra authenticates auth against account.owner). So the treasury signs its
// own outbound moves; each confidential venue account signs its own unwinds.
// ─────────────────────────────────────────────────────────────────────────

import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { SUI_FRAMEWORK_ADDRESS } from '@mysten/sui/utils';
import {
	ContraClient,
	ContraAuditor,
	DiscreteLogTable,
	EncryptedAmount,
	G,
	TokenAccount,
	point,
	randomScalar,
	type AuditorVersionEntry,
} from 'ts-sdk';

import { FAUCET_URL, NETWORK, treasuryBaseUrl } from './network';
import type { AuditorKey, TreasuryDeployment } from './lib/storage';

const SUI_DENY_LIST_OBJECT_ID = '0x403';

export interface Bytecodes {
	modules: string[];
	dependencies: string[];
	digest: number[];
}

export interface TokenMetadataOverride {
	symbol: string;
	name: string;
	description: string;
}

export interface CreateTokenResult {
	buPackage: string;
	contraPackage: string;
	accountRegistry: string;
	tokenRegistry: string;
	buTreasury: string;
	denyCap: string;
	coinType: string;
	confidentialTokenId: string;
	managementCap: string;
	auditorKeys: AuditorKey[];
}

// ── Client construction (gRPC) ──────────────────────────────────────────

let _rpc: SuiGrpcClient | null = null;
export function rpc(): SuiGrpcClient {
	if (!_rpc) _rpc = new SuiGrpcClient({ network: NETWORK, baseUrl: treasuryBaseUrl() });
	return _rpc;
}

export function coinType(d: TreasuryDeployment): string {
	return d.coinType || `${d.buPackage}::bu::BU`;
}

export interface ContraPackageConfig {
	packageId: string;
	accountRegistryId: string;
	tokenRegistryId: string;
}

export function contraPackageConfig(d: TreasuryDeployment): ContraPackageConfig {
	return {
		packageId: d.contraPackage,
		accountRegistryId: d.accountRegistry,
		tokenRegistryId: d.tokenRegistry,
	};
}

export function createContraClient(d: TreasuryDeployment, table: DiscreteLogTable): ContraClient {
	return new ContraClient({ suiClient: rpc() as any, packageConfig: contraPackageConfig(d), table });
}

export function createContraAuditor(
	d: TreasuryDeployment,
	table: DiscreteLogTable,
	auditorKeyForVersion: Map<number, AuditorVersionEntry>,
): ContraAuditor {
	return new ContraAuditor({
		suiClient: rpc() as any,
		packageConfig: contraPackageConfig(d),
		tokenType: coinType(d),
		table,
		auditorKeyForVersion,
	});
}

export function makeTokenAccount(address: string, d: TreasuryDeployment, viewingKeyHex: string): TokenAccount {
	return new TokenAccount(address, coinType(d), contraPackageConfig(d), BigInt('0x' + viewingKeyHex));
}

export function keypairFromSecret(secretKey: string): Ed25519Keypair {
	return Ed25519Keypair.fromSecretKey(secretKey);
}

export function generateAuditorKeys(count = 1): AuditorKey[] {
	return Array.from({ length: count }, () => {
		const sk = randomScalar();
		return { privateKey: sk.toString(16), publicKey: bytesToHex(G.multiply(sk).toBytes()) };
	});
}

// ── In-browser token deployment (prebuilt bytecodes, gRPC publish) ────────

/** Publish the bundled token + contra packages (gRPC), register the token as a
 *  confidential token with a fresh auditor set, and return every id the app
 *  needs. No Sui CLI — runs entirely in the browser. */
export async function createTreasuryToken(opts: {
	operatorSecret: string;
	metadata: TokenMetadataOverride;
	numAuditors?: number;
	log?: (m: string) => void;
}): Promise<CreateTokenResult> {
	const { operatorSecret, metadata } = opts;
	const log = opts.log ?? (() => {});
	const operatorAddress = keypairFromSecret(operatorSecret).toSuiAddress();

	log(`Fetching token bytecodes (labelled ${metadata.symbol} in-app)…`);
	const bytes = (await fetch('/treasury_token_bytecodes.json').then((r) => r.json())) as Bytecodes;

	// Publish the bundle as-is over gRPC. The on-chain token uses the bundle's
	// default ticker; the app labels each treasury with its chosen symbol (kept
	// in the deployment record), so the ticker is cosmetic.
	log(`Publishing token + contra (${bytes.modules.length} modules, gRPC)…`);
	const pubTx = new Transaction();
	const [upgradeCap] = pubTx.publish({ modules: bytes.modules, dependencies: bytes.dependencies });
	pubTx.transferObjects([upgradeCap], pubTx.pure.address(operatorAddress));
	pubTx.setGasBudget(2_000_000_000);
	const pubResult = await execTx(rpc(), operatorSecret, pubTx, { effects: true, objectTypes: true });
	const created = createdWithTypes(pubResult);
	const findType = (sub: string) => created.find((c) => c.type.includes(sub));
	const buTreasuryObj = findType('::bu::BuTreasury');
	const tokenRegistryObj = findType('::contra::TokenRegistry');
	const accountRegistryObj = findType('::contra::AccountRegistry');
	const denyCapObj = findType('::coin::DenyCapV2');
	if (!buTreasuryObj || !tokenRegistryObj || !accountRegistryObj) {
		throw new Error('Publish succeeded but expected shared objects were not found');
	}
	const buPackage = buTreasuryObj.type.split('::')[0];
	const contraPackage = tokenRegistryObj.type.split('::')[0];
	const coin = `${buPackage}::bu::BU`;

	log(`Generating ${opts.numAuditors ?? 1} risk-committee viewing key(s)…`);
	const auditorKeys = generateAuditorKeys(opts.numAuditors ?? 1);

	log('Enabling confidential transfers (register_confidential)…');
	const regTx = new Transaction();
	const elems = auditorKeys.map((k) => regTx.add(point(hexToBytes(k.publicKey))));
	regTx.moveCall({
		target: `${buPackage}::bu::register_confidential`,
		arguments: [
			regTx.object(buTreasuryObj.objectId),
			regTx.object(tokenRegistryObj.objectId),
			regTx.makeMoveVec({
				type: `${SUI_FRAMEWORK_ADDRESS}::group_ops::Element<${SUI_FRAMEWORK_ADDRESS}::ristretto255::G>`,
				elements: elems,
			}),
		],
	});
	const regResult = await execTx(rpc(), operatorSecret, regTx, { effects: true, objectTypes: true });
	const regCreated = createdWithTypes(regResult);
	const ctObj = regCreated.find((c) => c.type.includes('::contra::ConfidentialToken'));
	const mgmtObj = regCreated.find((c) => c.type.includes('::contra::ManagementCap'));
	if (!ctObj || !mgmtObj) throw new Error('register_confidential did not create the expected objects');

	return {
		buPackage,
		contraPackage,
		accountRegistry: accountRegistryObj.objectId,
		tokenRegistry: tokenRegistryObj.objectId,
		buTreasury: buTreasuryObj.objectId,
		denyCap: denyCapObj?.objectId ?? '',
		coinType: coin,
		confidentialTokenId: ctObj.objectId,
		managementCap: mgmtObj.objectId,
		auditorKeys,
	};
}

// ── Read state ──────────────────────────────────────────────────────────

export async function fetchAccountStatus(
	contraClient: ContraClient,
	address: string,
): Promise<'registered' | 'needs-account' | 'needs-token-account'> {
	const accountId = contraClient.getAccountId(address);
	try {
		const { object } = await rpc().getObject({ objectId: accountId });
		return object ? 'needs-token-account' : 'needs-account';
	} catch {
		return 'needs-account';
	}
}

export async function fetchConfidentialBalance(contraClient: ContraClient, tokenAccount: TokenAccount) {
	return contraClient.getBalance(tokenAccount);
}

export function totalConfidentialBaseUnits(balance: {
	balance: { amount: bigint };
	pending: { amount: bigint };
	pendingPublicBalance: bigint;
}): bigint {
	return balance.balance.amount + balance.pending.amount + balance.pendingPublicBalance;
}

export async function fetchPublicBalance(owner: string, type: string): Promise<bigint> {
	const { balance } = await rpc().getBalance({ owner, coinType: type });
	return BigInt(balance.balance);
}

export async function fetchAccountFrozen(
	contraClient: ContraClient,
	address: string,
	tokenType: string,
): Promise<boolean | null> {
	try {
		const status = await contraClient.getAccountStatus(address, tokenType);
		return status.isFrozen;
	} catch {
		return null;
	}
}

// ── Registration (contra permissionless register + auditor keys) ─────────

/** Register a confidential account (treasury or a venue account), encrypting
 *  its viewing key to the risk-committee auditor set. */
export async function buildRegisterAccountTx(opts: {
	contraClient: ContraClient;
	d: TreasuryDeployment;
	tokenAccount: TokenAccount;
	address: string;
	needsAccount: boolean;
}): Promise<Transaction> {
	const { contraClient, d, tokenAccount, address, needsAccount } = opts;
	const auditorPublicKeys = (await contraClient.getAuditors(coinType(d))).pks;
	const tx = new Transaction();
	if (needsAccount) {
		const account = tx.add(contraClient.newAccount({ owner: address }));
		tx.add(await contraClient.register({ tokenAccount, account, auditorPublicKeys }));
		tx.add(contraClient.shareAccount({ account }));
	} else {
		tx.add(await contraClient.register({ tokenAccount, auditorPublicKeys }));
	}
	return tx;
}

// ── Fund the treasury (mint + wrap into confidential) ────────────────────

/** Mint `amountRaw` public tokens and wrap them straight into `receiver`'s
 *  confidential (pending) balance. Follow with `buildMergeTx`. */
export function buildFundConfidentialTx(opts: {
	contraClient: ContraClient;
	d: TreasuryDeployment;
	receiver: string;
	amountRaw: bigint;
}): Transaction {
	const { contraClient, d, receiver, amountRaw } = opts;
	const tx = new Transaction();
	const [coin] = tx.moveCall({
		target: `${d.buPackage}::bu::mint`,
		arguments: [tx.object(d.buTreasury), tx.pure.u64(amountRaw)],
	});
	tx.add(contraClient.wrap({ coin, receiver, tokenType: coinType(d), memo: 'fund' }));
	return tx;
}

export async function buildMergeTx(opts: {
	contraClient: ContraClient;
	tokenAccount: TokenAccount;
}): Promise<Transaction> {
	const tx = new Transaction();
	tx.add(await opts.contraClient.updateBalance({ tokenAccount: opts.tokenAccount, merge: true }));
	return tx;
}

// ── Confidential move (the amount is encrypted on-chain) ─────────────────

/** A confidential transfer from one account to another — the treasury's core
 *  private move. Used for: sweep/allocate into a confidential venue, rebalance
 *  between confidential venues, buffer replenish (venue → treasury), and
 *  vendor payouts. Signed by the SENDER account's owner key. */
export async function buildConfidentialMoveTx(opts: {
	contraClient: ContraClient;
	tokenAccount: TokenAccount; // the SENDER's token account
	receiverAddress: string;
	amountRaw: bigint;
	memo?: string;
	merge?: boolean;
}): Promise<Transaction> {
	const transferFn = await opts.contraClient.transfer({
		tokenAccount: opts.tokenAccount,
		receiverAddress: opts.receiverAddress,
		amount: opts.amountRaw,
		memo: opts.memo,
		merge: opts.merge ?? true,
	});
	const tx = new Transaction();
	tx.add(transferFn);
	return tx;
}

/** The PUBLIC-VENUE crossing (PRD §4): unwrap `amountRaw` from a confidential
 *  account back to the owner's public balance. Unwrap is a public operation —
 *  the amount is visible on-chain. This is the deliberate boundary where a
 *  DeFi deposit reveals its size, while everything else stays hidden. */
export async function buildUnwrapTx(opts: {
	contraClient: ContraClient;
	tokenAccount: TokenAccount;
	amountRaw: bigint;
	recipient: string; // where the unwrapped PUBLIC coin lands (the public venue)
	merge?: boolean;
}): Promise<Transaction> {
	const tx = new Transaction();
	// unwrap() returns a function that yields a public Coin; it MUST be consumed
	// (transferred), else the PTB has a dangling value (UnusedValueWithoutDrop).
	const unwrapFn = await opts.contraClient.unwrap({
		tokenAccount: opts.tokenAccount,
		amount: opts.amountRaw,
		merge: opts.merge ?? true,
	});
	const coin = tx.add(unwrapFn);
	tx.transferObjects([coin], tx.pure.address(opts.recipient));
	return tx;
}

// ── Owner compliance controls (Contra deny-list + per-account freeze) ────

export function buildFreezeDenyTx(d: TreasuryDeployment, address: string): Transaction {
	const tx = new Transaction();
	tx.moveCall({
		target: '0x2::coin::deny_list_v2_add',
		typeArguments: [coinType(d)],
		arguments: [tx.object(SUI_DENY_LIST_OBJECT_ID), tx.object(d.denyCap), tx.pure.address(address)],
	});
	return tx;
}

export function buildUnfreezeDenyTx(d: TreasuryDeployment, address: string): Transaction {
	const tx = new Transaction();
	tx.moveCall({
		target: '0x2::coin::deny_list_v2_remove',
		typeArguments: [coinType(d)],
		arguments: [tx.object(SUI_DENY_LIST_OBJECT_ID), tx.object(d.denyCap), tx.pure.address(address)],
	});
	return tx;
}

// ── Faucet & execution ───────────────────────────────────────────────────

export async function requestFaucet(address: string): Promise<void> {
	const url = FAUCET_URL ?? `https://faucet.${NETWORK}.sui.io/v2/gas`;
	await fetch(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ FixedAmountRequest: { recipient: address } }),
	}).catch(() => {});
}

/** Sign + execute a transaction over gRPC. Returns the unwrapped Transaction
 *  record (throws on failure). */
export async function execTx(
	client: SuiGrpcClient,
	secretKey: string,
	transaction: Transaction,
	include: Record<string, boolean> = { effects: true },
): Promise<any> {
	const keypair = keypairFromSecret(secretKey);
	const res = await client.signAndExecuteTransaction({ signer: keypair, transaction, include });
	const txn = (res as any).Transaction ?? (res as any).FailedTransaction;
	if (!txn?.status?.success) {
		throw new Error(`tx failed: ${txn?.status?.error?.description ?? JSON.stringify(txn?.status)}`);
	}
	await client.waitForTransaction({ digest: txn.digest });
	return txn;
}

export async function executeWithKeypair(opts: {
	secretKey: string;
	transaction: Transaction;
}): Promise<{ digest: string }> {
	const txn = await execTx(rpc(), opts.secretKey, opts.transaction, { effects: true });
	return { digest: txn.digest };
}

export async function executeAndGetChanges(opts: {
	secretKey: string;
	transaction: Transaction;
}): Promise<{ digest: string; created: { objectId: string; type: string }[] }> {
	const txn = await execTx(rpc(), opts.secretKey, opts.transaction, { effects: true, objectTypes: true });
	return { digest: txn.digest, created: createdWithTypes(txn) };
}

/** Map a core-API transaction record's created objects to {objectId, type}. */
export function createdWithTypes(txn: any): { objectId: string; type: string }[] {
	const types: Record<string, string> = txn.objectTypes ?? {};
	const changed: any[] = txn.effects?.changedObjects ?? [];
	return changed
		.filter((c) => c.idOperation === 'Created')
		.map((c) => ({ objectId: c.objectId, type: types[c.objectId] ?? '' }));
}

// ── Helpers ───────────────────────────────────────────────────────────────

export function bytesToHex(bytes: Uint8Array): string {
	return Array.from(bytes)
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

export function hexToBytes(hex: string): Uint8Array {
	const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
	return Uint8Array.from(clean.match(/.{1,2}/g)!.map((b) => parseInt(b, 16)));
}


/** Generate a fresh identity: Ed25519 keypair (Sui address + suiprivkey secret)
 *  plus a random Contra viewing key. Used at setup for the treasury owner, the
 *  agent, venue accounts, and vendors. */
export function generateKeypairRecord(): { address: string; secretKey: string; viewingKey: string } {
	const kp = Ed25519Keypair.generate();
	const viewingKey = randomScalar().toString(16).padStart(64, '0');
	return { address: kp.toSuiAddress(), secretKey: kp.getSecretKey(), viewingKey };
}

/** keccak-free commitment for the sealed spend key (SHA-256), stored on-chain. */
export async function commitBytes(data: Uint8Array): Promise<number[]> {
	const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
	const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf as ArrayBuffer));
	return Array.from(h);
}

export { EncryptedAmount };
