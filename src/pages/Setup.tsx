import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { Field, Pill, SectionTitle } from '../components/Bits';
import { LogPanel } from '../components/LogPanel';
import { CipherReveal } from '../components/CipherReveal';
import { useActionLog } from '../hooks/useActionLog';
import { useDLogTable } from '../hooks/useDLogTable';
import {
	buildFundConfidentialTx,
	buildMergeTx,
	buildRegisterAccountTx,
	commitBytes,
	createContraClient,
	createTreasuryToken,
	executeWithKeypair,
	generateKeypairRecord,
	keypairFromSecret,
	makeTokenAccount,
	requestFaucet,
} from '../sdk';
import {
	buildCreateMandateTx,
	buildInitializeSealTx,
	encryptSpendKey,
	executeOnMandate,
	mandateFaucet,
	mandateSignerConfigured,
	mandateSignerSecret,
	sealConfigured,
} from '../seal';
import { TREASURY_OWNER_SECRET } from '../network';
import { fromDisplay } from '../lib/format';
import { VENUE_TEMPLATES } from '../lib/venues';
import { saveDeployment, type MandateInfo, type TreasuryDeployment, type VendorRecord, type VenueConfig } from '../lib/storage';

const DEFAULT_VENDORS: { name: string; cadence: string; amount: string }[] = [
	{ name: 'Cloud infrastructure', cadence: 'monthly', amount: '220000' },
	{ name: 'Payroll provider', cadence: 'monthly', amount: '380000' },
];

export default function Setup() {
	const nav = useNavigate();
	const table = useDLogTable(16);
	const { lines, log } = useActionLog();
	const [busy, setBusy] = useState(false);

	const [name, setName] = useState('Acme Operating Treasury');
	const [symbol, setSymbol] = useState('aUSD');
	const [funding, setFunding] = useState('5000000');
	const [floor, setFloor] = useState('1200000');
	const [maxMove, setMaxMove] = useState('800000');

	async function deploy() {
		if (busy) return;
		if (!table) {
			log('Decryption table still loading — try again in a moment.', 'err');
			return;
		}
		setBusy(true);
		try {
			// 1. Devnet treasury owner. Like Tessera, this is generated + faucet-funded
			//    automatically — no key needed. (Set VITE_TREASURY_OWNER_SECRET only if
			//    you want to reuse a pre-funded devnet key when the faucet is flaky.)
			const operator = TREASURY_OWNER_SECRET.trim()
				? {
						address: keypairFromSecret(TREASURY_OWNER_SECRET.trim()).toSuiAddress(),
						secretKey: TREASURY_OWNER_SECRET.trim(),
						viewingKey: generateKeypairRecord().viewingKey,
					}
				: generateKeypairRecord();
			log(`Treasury owner (devnet): ${operator.address.slice(0, 12)}…`);
			log('Requesting devnet gas for the treasury owner…');
			await requestFaucet(operator.address);
			// The owner only signs on testnet if no dedicated mandate signer is configured.
			if (!mandateSignerConfigured()) await mandateFaucet(operator.address);
			await sleep(1500);

			// 2. Publish the confidential stablecoin (in-browser, from bytecodes).
			const token = await createTreasuryToken({
				operatorSecret: operator.secretKey,
				metadata: { symbol, name: symbol, description: `${name} confidential stablecoin` },
				log,
			});

			// 3. Agent identity (requests authorization; holds no spend key).
			const agent = generateKeypairRecord();
			await mandateFaucet(agent.address);
			log(`Agent: ${agent.address.slice(0, 12)}… (no spend authority)`);

			// 4. Venues — confidential accounts + public deposit addresses.
			const venues: VenueConfig[] = VENUE_TEMPLATES.map((tpl) => {
				const base = {
					id: tpl.id,
					key: tpl.key,
					label: tpl.label,
					short: tpl.short,
					kind: tpl.kind,
					aprBps: tpl.aprBps,
					liquidity: tpl.liquidity,
					capRaw: fromDisplay(tpl.capDisplay).toString(),
					description: tpl.description,
				};
				return tpl.kind === 'confidential'
					? { ...base, account: generateKeypairRecord() }
					: { ...base, publicAddress: generateKeypairRecord().address };
			});

			const vendors: VendorRecord[] = DEFAULT_VENDORS.map((v, i) => {
				const kp = generateKeypairRecord();
				return {
					id: `vendor_${i}`,
					name: v.name,
					address: kp.address,
					secretKey: kp.secretKey,
					viewingKey: kp.viewingKey,
					amountRaw: fromDisplay(v.amount).toString(),
					cadence: v.cadence,
				};
			});

			// Assemble the deployment so the Contra client can read its config.
			const d: TreasuryDeployment = {
				id: token.confidentialTokenId,
				createdAt: Date.now(),
				network: 'devnet',
				symbol,
				name,
				buPackage: token.buPackage,
				contraPackage: token.contraPackage,
				accountRegistry: token.accountRegistry,
				tokenRegistry: token.tokenRegistry,
				buTreasury: token.buTreasury,
				denyCap: token.denyCap,
				coinType: token.coinType,
				confidentialTokenId: token.confidentialTokenId,
				managementCap: token.managementCap,
				auditorKeys: token.auditorKeys,
				operator,
				agent,
				venues,
				vendors,
			};
			saveDeployment(d);

			const cc = createContraClient(d, table);

			// 5. Register the treasury account + each confidential venue account.
			log('Registering the treasury confidential account…');
			const treasuryTA = makeTokenAccount(operator.address, d, operator.viewingKey);
			await executeWithKeypair({
				secretKey: operator.secretKey,
				transaction: await buildRegisterAccountTx({ contraClient: cc, d, tokenAccount: treasuryTA, address: operator.address, needsAccount: true }),
			});
			for (const v of venues) {
				if (v.kind === 'confidential' && v.account) {
					log(`Registering venue account: ${v.short}…`);
					await requestFaucet(v.account.address);
					await sleep(1200);
					const ta = makeTokenAccount(v.account.address, d, v.account.viewingKey);
					await executeWithKeypair({
						secretKey: v.account.secretKey,
						transaction: await buildRegisterAccountTx({ contraClient: cc, d, tokenAccount: ta, address: v.account.address, needsAccount: true }),
					}).catch((e) => log(`venue register skipped: ${e instanceof Error ? e.message : e}`, 'err'));
				}
			}

			// 5b. Register vendor confidential accounts so scheduled payouts can be
			//     received (a Contra transfer needs the receiver registered).
			for (const vd of vendors) {
				log(`Registering vendor account: ${vd.name}…`);
				await requestFaucet(vd.address);
				await sleep(1200);
				const ta = makeTokenAccount(vd.address, d, vd.viewingKey);
				await executeWithKeypair({
					secretKey: vd.secretKey,
					transaction: await buildRegisterAccountTx({ contraClient: cc, d, tokenAccount: ta, address: vd.address, needsAccount: true }),
				}).catch((e) => log(`vendor register skipped: ${e instanceof Error ? e.message : e}`, 'err'));
			}

			// 6. Fund the treasury and merge the pending deposit.
			const fundRaw = fromDisplay(funding);
			log(`Funding the treasury with ${funding} ${symbol}…`);
			await executeWithKeypair({ secretKey: operator.secretKey, transaction: buildFundConfidentialTx({ contraClient: cc, d, receiver: operator.address, amountRaw: fundRaw }) });
			await executeWithKeypair({ secretKey: operator.secretKey, transaction: await buildMergeTx({ contraClient: cc, tokenAccount: treasuryTA }) });
			log('Treasury funded and confidential.', 'ok');

			// 7. The Seal-governed mandate (testnet) + sealed spend key.
			if (sealConfigured()) {
				log('Creating the treasury mandate on testnet…');
				const args = {
					agent: agent.address,
					venueIds: venues.map((v) => v.id),
					venueLabels: venues.map((v) => v.short),
					venueIsPublic: venues.map((v) => v.kind === 'public'),
					venueCaps: venues.map((v) => BigInt(v.capRaw)),
					bufferFloor: fromDisplay(floor),
					maxSingleMove: fromDisplay(maxMove),
					windowMs: 3_600_000,
					maxMovesPerWindow: 8,
					vendors: vendors.map((v) => v.address),
					label: `${name} mandate`,
				};
				const { created } = await executeOnMandate({ secretKey: mandateSignerSecret(d), transaction: buildCreateMandateTx(args) });
				const mandateObj = created.find((c) => c.type.includes('::mandate::TreasuryMandate'));
				const adminObj = created.find((c) => c.type.includes('::mandate::MandateAdminCap'));
				if (!mandateObj) throw new Error('mandate object not found after create');
				log('Sealing the treasury spend key under the mandate…');
				const secretBytes = new TextEncoder().encode(operator.secretKey);
				const ct = await encryptSpendKey(mandateObj.objectId, secretBytes);
				const hash = await commitBytes(secretBytes);
				await executeOnMandate({ secretKey: mandateSignerSecret(d), transaction: buildInitializeSealTx(mandateObj.objectId, hash, Array.from(ct)) });
				const mandate: MandateInfo = {
					id: mandateObj.objectId,
					mandatePackage: mandateObj.type.split('::')[0],
					adminCap: adminObj?.objectId ?? '',
					agentAddress: agent.address,
					bufferFloorRaw: fromDisplay(floor).toString(),
					maxSingleMoveRaw: fromDisplay(maxMove).toString(),
					windowMs: 3_600_000,
					maxMovesPerWindow: 8,
					ciphertext: Array.from(ct).map((b) => b.toString(16).padStart(2, '0')).join(''),
					frozen: false,
					revoked: false,
					createdAt: Date.now(),
				};
				saveDeployment({ ...d, mandate });
				log('Mandate live. The agent can now operate — only within it.', 'ok');
			} else {
				log('Seal not configured (VITE_MANDATE_PACKAGE_ID / VITE_SEAL_MPC_OBJECT_ID). Deployment saved without a mandate; set one from Owner controls once configured.', 'err');
			}

			log('Done. Opening the agent console…', 'ok');
			await sleep(800);
			nav(`/d/${d.id}`);
		} catch (e) {
			log(e instanceof Error ? e.message : String(e), 'err');
		} finally {
			setBusy(false);
		}
	}

	return (
		<AppShell>
			<div className="mx-auto max-w-3xl">
				<SectionTitle
					eyebrow="Stand up a treasury"
					title="Deploy a confidential treasury and its agent mandate"
					hint="Publishes a confidential stablecoin in-browser (no CLI), funds the treasury, registers the four venues, and puts the agent under a Seal-governed mandate."
				/>

				<div className="card space-y-4 p-5">
					<div className="grid gap-3 sm:grid-cols-2">
						<Field label="Treasury name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
						<Field label="Stablecoin ticker"><input className="input" value={symbol} onChange={(e) => setSymbol(e.target.value)} /></Field>
					</div>
					<div className="rounded-xl border border-line bg-surface px-3.5 py-2.5 text-xs text-ink-muted">
						The devnet treasury owner is generated and faucet-funded automatically — no key needed here. The
						testnet key from your <span className="tnum">.env</span> (<span className="tnum">VITE_MANDATE_OPERATOR_SECRET</span>) is
						used only to sign the Seal mandate.
					</div>
					<div className="grid gap-3 sm:grid-cols-3">
						<Field label={`Initial funding (${symbol})`}><input className="input tnum" value={funding} onChange={(e) => setFunding(e.target.value)} /></Field>
						<Field label={`Buffer floor (${symbol})`}><input className="input tnum" value={floor} onChange={(e) => setFloor(e.target.value)} /></Field>
						<Field label={`Max single move (${symbol})`}><input className="input tnum" value={maxMove} onChange={(e) => setMaxMove(e.target.value)} /></Field>
					</div>

					<div className="flex items-center gap-2">
						<Pill tone={sealConfigured() ? 'mandate' : 'dark'}>seal {sealConfigured() ? 'configured' : 'not configured'}</Pill>
						<Pill tone="cipher"><CipherReveal revealed={false} blocks={3} size="sm" /> confidential balances</Pill>
					</div>

					<button className="btn-primary w-full" onClick={deploy} disabled={busy || !table}>
						{busy ? 'Deploying…' : !table ? 'Preparing…' : 'Deploy treasury'}
					</button>
				</div>

				<LogPanel lines={lines} />
			</div>
		</AppShell>
	);
}

function sleep(ms: number) {
	return new Promise((r) => setTimeout(r, ms));
}
