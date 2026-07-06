// Risk-committee auditor — read-only oversight via Contra's native per-account
// auditor mechanism (PRD §2, kept simple: no Seal-governed scoping). The
// auditor holds a viewing key registered at account creation and can decrypt
// the treasury's and venues' balances/history. It never signs (PRD §6).

import type { AuditorVersionEntry, DiscreteLogTable } from 'ts-sdk';

import { createContraAuditor, createContraClient } from '../sdk';
import type { TreasuryDeployment } from './storage';

/** Build the version→key map from a deployment's risk-committee keys. A single
 *  auditor set registered at version 0, index 0 (the demo default). */
export function auditorKeyMap(d: TreasuryDeployment): Map<number, AuditorVersionEntry> {
	const m = new Map<number, AuditorVersionEntry>();
	if (d.auditorKeys[0]) {
		m.set(0, { index: 0, privateKey: BigInt('0x' + d.auditorKeys[0].privateKey) });
	}
	return m;
}

/** Decrypt the total confidential balance of `address` using the auditor key.
 *  Returns null if the account isn't registered / can't be read. */
export async function decryptBalanceFor(
	d: TreasuryDeployment,
	table: DiscreteLogTable,
	address: string,
): Promise<bigint | null> {
	try {
		const auditor = createContraAuditor(d, table, auditorKeyMap(d));
		const client = createContraClient(d, table);
		const tokenAccount = await auditor.getTokenAccount(address);
		const balance = await client.getBalance(tokenAccount);
		return balance.balance.amount + balance.pending.amount + balance.pendingPublicBalance;
	} catch {
		return null;
	}
}
