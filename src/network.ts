// Network configuration.
//
// The confidential treasury (Contra balances + moves) runs on DEVNET, where
// Confidential Transfers is available. The Seal-governed mandate — the gate
// that authorizes every agent action — runs on TESTNET, where the Seal MPC
// committee is available. The two are configured independently and never call
// each other on-chain; the agent/orchestrator coordinates across them (PRD §11).
//
// Data access is over gRPC (SuiGrpcClient) — JSON-RPC is being decommissioned.

export type SuiNetwork = 'devnet' | 'localnet' | 'testnet' | 'mainnet';

export const NETWORK: SuiNetwork = (import.meta.env.VITE_NETWORK as SuiNetwork) ?? 'devnet';
export const RPC_URL: string | undefined = import.meta.env.VITE_RPC_URL;
export const FAUCET_URL: string | undefined = import.meta.env.VITE_FAUCET_URL;
export const IS_LOCALNET = NETWORK === 'localnet';

/** gRPC fullnode base URL for a network (same endpoints as JSON-RPC). */
export function grpcBaseUrl(network: SuiNetwork): string {
	if (network === 'localnet') return 'http://127.0.0.1:9000';
	return `https://fullnode.${network}.sui.io:443`;
}

/** Base URL for the devnet Contra treasury chain. */
export function treasuryBaseUrl(): string {
	return RPC_URL ?? grpcBaseUrl(NETWORK);
}

// Optional: a pre-funded DEVNET key (suiprivkey…) to own the confidential
// treasury, instead of a fresh auto-generated + faucet-funded one. Only useful
// if the devnet faucet is flaky. Leave unset to match Tessera's behavior (the
// app generates and faucets the devnet owner for you).
export const TREASURY_OWNER_SECRET: string = import.meta.env.VITE_TREASURY_OWNER_SECRET ?? '';

// ── Seal mandate (testnet) configuration ─────────────────────────────────
export const MANDATE_NETWORK: SuiNetwork =
	(import.meta.env.VITE_MANDATE_NETWORK as SuiNetwork) ?? 'testnet';
export const MANDATE_PACKAGE_ID: string = import.meta.env.VITE_MANDATE_PACKAGE_ID ?? '';
// A funded testnet key (suiprivkey…) that signs all testnet writes (mandate
// create / init / edit / freeze / revoke / record_move). Lets you use an
// address you already have gas in instead of the in-browser devnet operator key.
export const MANDATE_OPERATOR_SECRET: string = import.meta.env.VITE_MANDATE_OPERATOR_SECRET ?? '';
export const SEAL_MPC_OBJECT_ID: string = import.meta.env.VITE_SEAL_MPC_OBJECT_ID ?? '';
export const SEAL_MPC_AGGREGATOR: string = import.meta.env.VITE_SEAL_MPC_AGGREGATOR ?? '';
export const SEAL_SESSION_TTL_MIN: number = Number(import.meta.env.VITE_SEAL_SESSION_TTL_MIN ?? '30');

// ── Optional LLM narration (the agent's "why" panel). Rules decide; an LLM
//    narrates. Falls back to a deterministic template when unset (PRD §6). ──
export const LLM_API_KEY: string = import.meta.env.VITE_LLM_API_KEY ?? '';
export const LLM_MODEL: string = import.meta.env.VITE_LLM_MODEL ?? 'claude-3-5-haiku-latest';
export const LLM_BASE_URL: string =
	import.meta.env.VITE_LLM_BASE_URL ?? 'https://api.anthropic.com/v1/messages';

export function mandateBaseUrl(): string {
	return grpcBaseUrl(MANDATE_NETWORK);
}

export function sealConfigured(): boolean {
	// The key-server URL is resolved on-chain from the committee objectId, so
	// only the package + committee object id are required to wire Seal.
	return Boolean(MANDATE_PACKAGE_ID && SEAL_MPC_OBJECT_ID);
}

export function txExplorerUrl(digest: string, network: SuiNetwork = NETWORK): string | null {
	if (network === 'localnet') return null;
	return `https://suiscan.xyz/${network}/tx/${digest}`;
}

export function addrExplorerUrl(address: string, network: SuiNetwork = NETWORK): string | null {
	if (network === 'localnet') return null;
	return `https://suiscan.xyz/${network}/account/${address}`;
}

export function objectExplorerUrl(id: string, network: SuiNetwork = NETWORK): string | null {
	if (network === 'localnet') return null;
	return `https://suiscan.xyz/${network}/object/${id}`;
}
