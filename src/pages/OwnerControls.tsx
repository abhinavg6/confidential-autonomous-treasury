import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { EmptyState, Field, Pill, SectionTitle, StatCard } from '../components/Bits';
import { LogPanel } from '../components/LogPanel';
import { useActionLog } from '../hooks/useActionLog';
import { useTreasury } from '../hooks/useTreasury';
import {
	buildFundConfidentialTx,
	buildMergeTx,
	createContraClient,
	executeWithKeypair,
	makeTokenAccount,
} from '../sdk';
import {
	buildRevokeMandateTx,
	buildSetBufferFloorTx,
	buildSetFrozenTx,
	buildSetMaxMoveTx,
	buildSetVenueCapTx,
	executeOnMandate,
	mandateSignerSecret,
} from '../seal';
import { compactMoney, fromDisplay, toDisplay } from '../lib/format';
import { updateDeployment } from '../lib/storage';

export default function OwnerControls() {
	const { configId } = useParams();
	const t = useTreasury(configId);
	const { lines, log } = useActionLog();
	const [busy, setBusy] = useState(false);
	const d = t.ctx.deployment;
	const symbol = d?.symbol ?? '';

	const [fundAmt, setFundAmt] = useState('1000000');
	const [floor, setFloor] = useState(d?.mandate ? toDisplay(BigInt(d.mandate.bufferFloorRaw), 0) : '1200000');
	const [maxMove, setMaxMove] = useState(d?.mandate ? toDisplay(BigInt(d.mandate.maxSingleMoveRaw), 0) : '800000');
	const [caps, setCaps] = useState<Record<number, string>>(() =>
		Object.fromEntries((d?.venues ?? []).map((v) => [v.id, toDisplay(BigInt(v.capRaw), 0)])),
	);

	async function guard(fn: () => Promise<void>) {
		if (busy) return;
		setBusy(true);
		try {
			await fn();
		} catch (e) {
			log(e instanceof Error ? e.message : String(e), 'err');
		} finally {
			setBusy(false);
			t.ctx.reload();
			await t.refresh();
		}
	}

	async function fund() {
		if (!d || !t.ctx.table) return;
		await guard(async () => {
			const cc = createContraClient(d, t.ctx.table!);
			const amountRaw = fromDisplay(fundAmt);
			log(`Funding treasury +${compactMoney(amountRaw)} (mint + wrap confidential)…`);
			const tx = buildFundConfidentialTx({ contraClient: cc, d, receiver: d.operator.address, amountRaw });
			await executeWithKeypair({ secretKey: d.operator.secretKey, transaction: tx });
			const ta = makeTokenAccount(d.operator.address, d, d.operator.viewingKey);
			await executeWithKeypair({ secretKey: d.operator.secretKey, transaction: await buildMergeTx({ contraClient: cc, tokenAccount: ta }) });
			log('Treasury funded.', 'ok');
		});
	}

	async function saveMandateEdits() {
		if (!d?.mandate) return;
		await guard(async () => {
			const secret = mandateSignerSecret(d);
			const floorRaw = fromDisplay(floor);
			const maxRaw = fromDisplay(maxMove);
			log('Updating buffer floor + max single move on testnet…');
			await executeOnMandate({ secretKey: secret, transaction: buildSetBufferFloorTx(d.mandate!.id, floorRaw) });
			await executeOnMandate({ secretKey: secret, transaction: buildSetMaxMoveTx(d.mandate!.id, maxRaw) });
			for (const v of d.venues) {
				const capRaw = fromDisplay(caps[v.id] ?? toDisplay(BigInt(v.capRaw), 0));
				if (capRaw.toString() !== v.capRaw) {
					log(`Setting ${v.short} cap → ${compactMoney(capRaw)}…`);
					await executeOnMandate({ secretKey: secret, transaction: buildSetVenueCapTx(d.mandate!.id, v.id, capRaw) });
				}
			}
			// Persist locally so the UI + trace reflect the new limits immediately.
			const venues = d.venues.map((v) => ({ ...v, capRaw: fromDisplay(caps[v.id] ?? toDisplay(BigInt(v.capRaw), 0)).toString() }));
			updateDeployment(d.id, {
				venues,
				mandate: { ...d.mandate!, bufferFloorRaw: floorRaw.toString(), maxSingleMoveRaw: maxRaw.toString() },
			});
			log('Mandate updated — the agent respects it on its next action.', 'ok');
		});
	}

	async function toggleFreeze() {
		if (!d?.mandate) return;
		const next = !d.mandate.frozen;
		await guard(async () => {
			log(next ? 'Freezing the treasury (owner halt)…' : 'Unfreezing…');
			await executeOnMandate({ secretKey: mandateSignerSecret(d), transaction: buildSetFrozenTx(d.mandate!.id, next) });
			updateDeployment(d.id, { mandate: { ...d.mandate!, frozen: next } });
			log(next ? 'Frozen. The agent’s next action will be rejected.' : 'Unfrozen.', 'ok');
		});
	}

	async function revoke() {
		if (!d?.mandate) return;
		await guard(async () => {
			log('Revoking the mandate (permanent shutdown)…');
			await executeOnMandate({ secretKey: mandateSignerSecret(d), transaction: buildRevokeMandateTx(d.mandate!.id) });
			updateDeployment(d.id, { mandate: { ...d.mandate!, revoked: true } });
			log('Mandate revoked.', 'ok');
		});
	}

	return (
		<AppShell configId={configId}>
			<div className="mb-4 flex items-center justify-between">
				<SectionTitle eyebrow="Principal / owner controls" title="Fund, set the mandate, and hold the kill-switches" hint="You see everything. The agent operates only within what you set here." />
				<Pill tone="accent">owner</Pill>
			</div>

			{!d ? (
				<EmptyState title="Treasury not found"><Link to="/setup" className="text-accent">Set one up →</Link></EmptyState>
			) : (
				<div className="grid gap-5 lg:grid-cols-2">
					<div className="space-y-4">
						<div className="card p-5">
							<div className="eyebrow mb-3">Fund the treasury</div>
							<div className="flex items-end gap-2">
								<Field label={`Amount (${symbol})`}>
									<input className="input tnum" value={fundAmt} onChange={(e) => setFundAmt(e.target.value)} />
								</Field>
								<button className="btn-primary" onClick={fund} disabled={busy}>Fund</button>
							</div>
							<div className="mt-2 text-xs text-ink-muted">Mints + wraps into the treasury’s confidential balance.</div>
						</div>

						<div className="card p-5">
							<div className="mb-3 flex items-center justify-between">
								<div className="eyebrow">Owner kill-switches</div>
								{d.mandate?.revoked ? <Pill tone="danger">revoked</Pill> : d.mandate?.frozen ? <Pill tone="warn">frozen</Pill> : <Pill tone="positive">active</Pill>}
							</div>
							<div className="flex gap-2">
								<button className="btn-ghost" onClick={toggleFreeze} disabled={busy || !d.mandate || d.mandate.revoked}>
									{d.mandate?.frozen ? 'Unfreeze' : 'Freeze'}
								</button>
								<button className="btn-danger" onClick={revoke} disabled={busy || !d.mandate || d.mandate.revoked}>
									Revoke mandate
								</button>
							</div>
							<div className="mt-2 text-xs text-ink-muted">Freeze halts all agent action instantly; revoke is permanent. The Seal predicate reads these live.</div>
						</div>
					</div>

					<div className="card p-5">
						<div className="eyebrow mb-3">Mandate editor</div>
						{!d.mandate ? (
							<div className="text-sm text-ink-muted">No mandate yet — finish setup to create one.</div>
						) : (
							<>
								<div className="grid grid-cols-2 gap-3">
									<Field label={`Buffer floor (${symbol})`}>
										<input className="input tnum" value={floor} onChange={(e) => setFloor(e.target.value)} />
									</Field>
									<Field label={`Max single move (${symbol})`}>
										<input className="input tnum" value={maxMove} onChange={(e) => setMaxMove(e.target.value)} />
									</Field>
								</div>
								<div className="mt-3 space-y-2">
									<div className="label">Per-venue caps</div>
									{d.venues.map((v) => (
										<div key={v.id} className="flex items-center gap-2">
											<span className="w-28 text-xs text-ink-soft">{v.short}</span>
											<input
												className="input tnum"
												value={caps[v.id] ?? ''}
												onChange={(e) => setCaps((c) => ({ ...c, [v.id]: e.target.value }))}
											/>
										</div>
									))}
								</div>
								<button className="btn-primary mt-4 w-full" onClick={saveMandateEdits} disabled={busy}>
									{busy ? 'Updating…' : 'Save mandate (tighten live)'}
								</button>
							</>
						)}
					</div>

					<div className="lg:col-span-2 grid gap-3 sm:grid-cols-3">
						<StatCard label="Treasury total"><span className="tnum text-lg font-semibold text-ink">{compactMoney(t.snapshot.totalRaw, symbol)}</span></StatCard>
						<StatCard label="Buffer"><span className="tnum text-lg font-semibold text-ink">{compactMoney(t.snapshot.bufferRaw, symbol)}</span></StatCard>
						<StatCard label="Deployed"><span className="tnum text-lg font-semibold text-ink">{compactMoney(t.snapshot.deployedRaw, symbol)}</span></StatCard>
					</div>
				</div>
			)}
			<LogPanel lines={lines} />
		</AppShell>
	);
}
