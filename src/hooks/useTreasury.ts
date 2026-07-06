// The live treasury runtime shared by the agent / authorization / split-screen
// views. Decrypts the real numbers (the operator/agent trust boundary), builds
// the agent's decision state, and runs actions end-to-end via the orchestrator.

import { useCallback, useEffect, useMemo, useState } from 'react';

import { useDeploymentContext } from './useDeploymentContext';
import {
	fetchConfidentialBalance,
	fetchPublicBalance,
	coinType,
	makeTokenAccount,
} from '../sdk';
import { runAction, buildTrace, type RunResult } from '../lib/orchestrator';
import { decideNextAction, proposeOverCap, type AgentState, type Proposal } from '../lib/agent';
import { narrate } from '../lib/narrate';
import { hexToBytes } from '../sdk';
import {
	getActions,
	saveAction,
	updateDeployment,
	type ActionRecord,
	type TreasuryDeployment,
	type VendorRecord,
} from '../lib/storage';

const DECIMALS = 9n;
const BASE = 10n ** DECIMALS;

export interface TreasurySnapshot {
	bufferRaw: bigint; // liquid treasury balance (the buffer)
	positions: Record<number, bigint>; // venueId -> current position
	deployedRaw: bigint; // sum of venue positions
	totalRaw: bigint; // buffer + deployed
}

const EMPTY: TreasurySnapshot = { bufferRaw: 0n, positions: {}, deployedRaw: 0n, totalRaw: 0n };

export function useTreasury(configId: string | undefined) {
	const ctx = useDeploymentContext(configId);
	const [snap, setSnap] = useState<TreasurySnapshot>(EMPTY);
	const [actions, setActions] = useState<ActionRecord[]>([]);
	const [loading, setLoading] = useState(false);

	const reloadActions = useCallback(() => {
		if (configId) setActions(getActions(configId));
	}, [configId]);

	const refresh = useCallback(async () => {
		const d = ctx.deployment;
		if (!d || !ctx.contraClient) return;
		setLoading(true);
		try {
			const treasuryTA = makeTokenAccount(d.operator.address, d, d.operator.viewingKey);
			const tBal = await fetchConfidentialBalance(ctx.contraClient, treasuryTA).catch(() => null);
			const bufferRaw = tBal ? tBal.balance.amount + tBal.pending.amount : 0n;

			const positions: Record<number, bigint> = {};
			for (const v of d.venues) {
				try {
					if (v.kind === 'confidential' && v.account) {
						const ta = makeTokenAccount(v.account.address, d, v.account.viewingKey);
						const b = await fetchConfidentialBalance(ctx.contraClient, ta);
						positions[v.id] = b.balance.amount + b.pending.amount;
					} else if (v.kind === 'public' && v.publicAddress) {
						positions[v.id] = await fetchPublicBalance(v.publicAddress, coinType(d));
					} else {
						positions[v.id] = 0n;
					}
				} catch {
					positions[v.id] = positions[v.id] ?? 0n;
				}
			}
			const deployedRaw = Object.values(positions).reduce((a, b) => a + b, 0n);
			setSnap({ bufferRaw, positions, deployedRaw, totalRaw: bufferRaw + deployedRaw });
		} finally {
			setLoading(false);
		}
	}, [ctx.deployment, ctx.contraClient]);

	useEffect(() => {
		reloadActions();
	}, [reloadActions]);
	useEffect(() => {
		if (ctx.ready) void refresh();
	}, [ctx.ready, refresh]);

	const sealCiphertext = useMemo(() => {
		const c = ctx.deployment?.mandate?.ciphertext;
		return c ? hexToBytes(c) : null;
	}, [ctx.deployment?.mandate?.ciphertext]);

	/** Build the agent's decision state from the live snapshot + mandate. */
	const buildAgentState = useCallback(
		(duePayouts: { vendor: VendorRecord }[] = []): AgentState | null => {
			const d = ctx.deployment;
			if (!d?.mandate) return null;
			const floorRaw = BigInt(d.mandate.bufferFloorRaw);
			return {
				bufferRaw: snap.bufferRaw,
				positions: snap.positions,
				floorRaw,
				targetBufferRaw: floorRaw, // invest everything above the hard floor
				maxSingleMoveRaw: BigInt(d.mandate.maxSingleMoveRaw),
				duePayouts,
				publicYieldPremiumBps: 100,
			};
		},
		[ctx.deployment, snap],
	);

	const nextProposal = useCallback(
		(duePayouts: { vendor: VendorRecord }[] = []): Proposal | null => {
			const st = buildAgentState(duePayouts);
			if (!st || !ctx.deployment) return null;
			return decideNextAction(st, ctx.deployment.venues);
		},
		[buildAgentState, ctx.deployment],
	);

	const overCapProposal = useCallback(
		(venueId: number): Proposal | null => {
			const st = buildAgentState();
			const d = ctx.deployment;
			if (!st || !d) return null;
			const v = d.venues.find((x) => x.id === venueId);
			if (!v) return null;
			return proposeOverCap(st, v);
		},
		[buildAgentState, ctx.deployment],
	);

	/** Run a proposal: record it, authorize via Seal, settle via Contra. */
	const run = useCallback(
		async (
			proposal: Proposal,
			log?: (m: string, tone?: 'info' | 'ok' | 'err') => void,
		): Promise<{ action: ActionRecord; result: RunResult } | null> => {
			const d = ctx.deployment;
			if (!d?.mandate || !ctx.contraClient || !sealCiphertext) return null;
			const id = `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
			const checks = buildTrace(d, proposal);
			const why = await narrate(proposal, 'authorized').catch(() => proposal.rationale);
			const action: ActionRecord = {
				id,
				createdAt: Date.now(),
				kind: proposal.kind,
				moveType: proposal.moveType,
				venueId: proposal.venueId,
				venueKey: proposal.venueKey,
				venueLabel: proposal.venueLabel,
				counterparty: proposal.counterparty,
				counterpartyLabel: proposal.counterpartyLabel,
				amountRaw: proposal.amountRaw,
				decision: 'proposed',
				checks,
				why,
				privacyNote: proposal.privacyNote,
				isPublicVenue: proposal.isPublicVenue,
			};
			saveAction(d.id, action);
			reloadActions();

			const result = await runAction({
				d,
				contraClient: ctx.contraClient,
				proposal,
				sealCiphertext,
				log,
			});

			const finalAction: ActionRecord = {
				...action,
				decision: result.decision,
				digest: result.digest,
				recordDigest: result.recordDigest,
				abortCode: result.abortCode,
				rejectReason: result.rejectReason,
			};
			if (result.decision === 'rejected') {
				finalAction.why = await narrate(proposal, 'rejected', result.rejectReason).catch(
					() => `${proposal.rationale} Blocked: ${result.rejectReason}`,
				);
			}
			saveAction(d.id, finalAction);
			reloadActions();
			await refresh();
			return { action: finalAction, result };
		},
		[ctx.deployment, ctx.contraClient, sealCiphertext, reloadActions, refresh],
	);

	const setFrozenLocal = useCallback(
		(frozen: boolean) => {
			const d = ctx.deployment;
			if (!d?.mandate) return;
			updateDeployment(d.id, { mandate: { ...d.mandate, frozen } });
			ctx.reload();
		},
		[ctx],
	);

	return {
		ctx,
		snapshot: snap,
		actions,
		loading,
		refresh,
		reloadActions,
		buildAgentState,
		nextProposal,
		overCapProposal,
		run,
		setFrozenLocal,
		sealReady: Boolean(sealCiphertext && ctx.deployment?.mandate),
		BASE,
	};
}
