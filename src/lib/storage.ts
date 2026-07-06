// Local (demo-grade) persistence. Everything lives in localStorage — keys,
// the treasury deployment, venues, vendors, the Seal mandate, and the agent's
// action log. This is a prototype convenience, not a secure key-storage model
// (see README Honest Limits — managed key storage via Seal is the roadmap).

export interface AuditorKey {
	privateKey: string; // hex, no 0x (Contra ristretto scalar)
	publicKey: string; // hex, no 0x (Contra ristretto point)
}

export interface KeyPairRecord {
	address: string;
	secretKey: string; // Ed25519 secret (suiprivkey…)
	viewingKey: string; // Contra viewing key (hex, no 0x)
}

export type VenueKind = 'confidential' | 'public';

/** A vetted venue the agent may deploy into.
 *
 * Confidential venues (custodial, account-based) accept a confidential
 * transfer — the amount stays hidden. Public venues (permissionless DeFi)
 * need the deposit amount on-chain to compute your share, so the deposit is an
 * unwrap-to-public transfer and the amount surfaces at that crossing (PRD §4). */
export interface VenueConfig {
	id: number; // 1..4 (matches the on-chain mandate venue id)
	key: string; // 'mmf' | 'custodial' | 'lending' | 'vault'
	label: string;
	short: string;
	kind: VenueKind;
	aprBps: number; // headline yield in basis points (drives the agent's rate rules)
	liquidity: 'high' | 'medium' | 'low';
	capRaw: string; // maximum allocation (base units, decimal string)
	description: string;
	// Confidential venue: a Contra account that receives confidential transfers.
	account?: KeyPairRecord;
	// Public venue: a plain Sui address that receives public (unwrapped) coins.
	publicAddress?: string;
}

/** A recurring obligation the agent pays confidentially. */
export interface VendorRecord {
	id: string;
	name: string;
	address: string;
	secretKey: string; // vendor confidential account owner key (registered at setup)
	viewingKey: string; // vendor Contra viewing key
	amountRaw: string; // scheduled payout size (base units)
	cadence: string; // human label, e.g. "monthly"
}

/** The Seal-governed mandate that authorizes the agent (testnet). */
export interface MandateInfo {
	id: string; // TreasuryMandate object id
	mandatePackage: string;
	adminCap: string;
	agentAddress: string;
	bufferFloorRaw: string;
	maxSingleMoveRaw: string;
	windowMs: number;
	maxMovesPerWindow: number;
	// Sealed spend key (hex ciphertext) — released by the committee only for a
	// conforming action. Stored on-chain in the mandate and cached here.
	ciphertext: string;
	frozen: boolean;
	revoked: boolean;
	createdAt: number;
}

/** A deployed confidential treasury.
 *
 * The token + Contra packages are published in-browser from prebuilt bytecodes
 * (no Sui CLI). The `operator` is the principal/owner and the owner of the
 * treasury's confidential account. The `agent` is a distinct identity that
 * only *requests* Seal authorization — it holds no treasury spend key. */
export interface TreasuryDeployment {
	id: string; // confidentialTokenId (stable handle)
	createdAt: number;
	network: string;
	symbol: string;
	name: string;

	// Published package ids (one publish bundles the token package + contra)
	buPackage: string; // regulated token package (module `bu`, type `BU`)
	contraPackage: string;

	// Contra shared registries
	accountRegistry: string;
	tokenRegistry: string;

	// Token objects
	buTreasury: string; // shared treasury (permissionless mint for the demo)
	denyCap: string; // DenyCapV2 — per-address freeze + global pause
	coinType: string; // `${buPackage}::bu::BU`

	// Confidential-token outputs (from `bu::register_confidential`)
	confidentialTokenId: string;
	managementCap: string;
	auditorKeys: AuditorKey[]; // risk-committee viewing key(s)

	// Identities
	operator: KeyPairRecord; // principal / owner + treasury account owner
	agent: KeyPairRecord; // agent operator (requests auth; no spend authority)

	venues: VenueConfig[];
	vendors: VendorRecord[];
	mandate?: MandateInfo;
}

export type ActionKind = 'sweep' | 'allocate' | 'rebalance' | 'replenish' | 'payout';
export type ActionDecision = 'proposed' | 'authorized' | 'executed' | 'rejected';

/** The on-chain action kind the mandate's seal_approve expects. */
export type MoveType = 0 | 1 | 2; // 0 allocate/sweep, 1 replenish, 2 payout

/** One line of the item-by-item authorization trace (PRD §6). */
export interface CheckResult {
	rule: string; // e.g. "Per-venue cap"
	ok: boolean;
	detail: string; // e.g. "1.4M + 0.8M = 2.2M > cap 2.0M"
}

/** A single agent action moving propose → authorize → execute (or rejected). */
export interface ActionRecord {
	id: string;
	createdAt: number;
	kind: ActionKind;
	moveType: MoveType;
	venueId?: number;
	venueKey?: string;
	venueLabel?: string;
	counterparty?: string; // vendor address (payout)
	counterpartyLabel?: string;
	amountRaw: string;
	decision: ActionDecision;
	checks: CheckResult[]; // the authorization trace
	abortCode?: number; // Seal/on-chain abort code if rejected
	rejectReason?: string;
	why?: string; // narration (LLM or template)
	privacyNote?: string; // confidential vs public framing
	isPublicVenue?: boolean; // amount revealed at the crossing?
	digest?: string; // devnet confidential settlement digest
	recordDigest?: string; // testnet record_move digest
}

const DEPLOYMENTS_KEY = 'helm.deployments';
const actionKey = (id: string) => `helm.actions.${id}`;

function read<T>(key: string, fallback: T): T {
	try {
		const raw = localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : fallback;
	} catch {
		return fallback;
	}
}
function write<T>(key: string, value: T): void {
	localStorage.setItem(key, JSON.stringify(value));
}

// === Deployments ===
export function listDeployments(): TreasuryDeployment[] {
	return read<TreasuryDeployment[]>(DEPLOYMENTS_KEY, []).sort((a, b) => b.createdAt - a.createdAt);
}
export function getDeployment(id: string): TreasuryDeployment | undefined {
	return listDeployments().find((d) => d.id === id);
}
export function saveDeployment(d: TreasuryDeployment): void {
	const all = listDeployments().filter((x) => x.id !== d.id);
	all.push(d);
	write(DEPLOYMENTS_KEY, all);
}
export function updateDeployment(id: string, patch: Partial<TreasuryDeployment>): TreasuryDeployment | undefined {
	const d = getDeployment(id);
	if (!d) return undefined;
	const next = { ...d, ...patch };
	saveDeployment(next);
	return next;
}
export function removeDeployment(id: string): void {
	write(
		DEPLOYMENTS_KEY,
		listDeployments().filter((d) => d.id !== id),
	);
	localStorage.removeItem(actionKey(id));
}

// === Action log (the agent's operating history / auditor exception log) ===
export function getActions(deploymentId: string): ActionRecord[] {
	return read<ActionRecord[]>(actionKey(deploymentId), []).sort((a, b) => b.createdAt - a.createdAt);
}
export function saveAction(deploymentId: string, a: ActionRecord): void {
	const all = read<ActionRecord[]>(actionKey(deploymentId), []).filter((x) => x.id !== a.id);
	all.push(a);
	write(actionKey(deploymentId), all);
}
export function updateAction(deploymentId: string, id: string, patch: Partial<ActionRecord>): ActionRecord[] {
	const next = getActions(deploymentId).map((a) => (a.id === id ? { ...a, ...patch } : a));
	write(actionKey(deploymentId), next);
	return next;
}
