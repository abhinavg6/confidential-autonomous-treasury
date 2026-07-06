/// <reference types="vite/client" />

interface ImportMetaEnv {
	// Contra / treasury (devnet)
	readonly VITE_NETWORK?: string;
	readonly VITE_RPC_URL?: string;
	readonly VITE_FAUCET_URL?: string;
	// Seal-governed treasury mandate (testnet)
	readonly VITE_MANDATE_NETWORK?: string;
	readonly VITE_MANDATE_PACKAGE_ID?: string;
	readonly VITE_MANDATE_OPERATOR_SECRET?: string;
	readonly VITE_SEAL_MPC_OBJECT_ID?: string;
	readonly VITE_SEAL_MPC_AGGREGATOR?: string;
	readonly VITE_SEAL_SESSION_TTL_MIN?: string;
	// Optional LLM narration ("why" panel)
	readonly VITE_LLM_API_KEY?: string;
	readonly VITE_LLM_MODEL?: string;
	readonly VITE_LLM_BASE_URL?: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}
