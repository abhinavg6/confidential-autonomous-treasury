#!/usr/bin/env node
// Publish the Helm treasury-mandate Move package (mandate/seal_approve) to Sui
// TESTNET (where Seal MPC is available), mirroring the seal-programmable-wallet
// deploy: a plain `sui client publish` from the active testnet CLI address. The
// publisher identity is irrelevant at runtime — the app's operator/owner key
// creates, edits, and revokes mandates on testnet and self-faucets when it does.
//
// Prereqs: `sui` CLI on PATH, active env = testnet (`sui client switch --env
// testnet`), active address funded (`sui client faucet`).

import { execSync } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const NETWORK = process.env.VITE_MANDATE_NETWORK || 'testnet';
const GAS_BUDGET = process.env.GAS_BUDGET || '1000000000';
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const movePath = join(root, 'move-mandate');

function sh(cmd) {
	try {
		return execSync(cmd, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
	} catch (e) {
		const out = `${e.stdout ?? ''}${e.stderr ?? ''}`.trim();
		if (out) console.error('\n──── sui output ────\n' + out + '\n────────────────────\n');
		throw new Error(`\`${cmd.split(' ').slice(0, 3).join(' ')} …\` failed (see sui output above)`);
	}
}

function main() {
	console.log(`\n⎈ Helm mandate deploy → ${NETWORK}\n`);
	const activeEnv = sh('sui client active-env').trim();
	const addr = sh('sui client active-address').trim();
	console.log(`active sui env: ${activeEnv}`);
	console.log(`publisher:      ${addr}`);
	if (activeEnv !== NETWORK) {
		throw new Error(`active env is "${activeEnv}", expected "${NETWORK}". Run: sui client switch --env ${NETWORK}`);
	}

	// Remove any stale Move.lock so `sui move build` regenerates a fresh, valid
	// one. (An empty/partial Move.lock makes the CLI fail with a TOML parse error
	// "missing field `move`".) The lock is a generated artifact — safe to drop.
	rmSync(join(movePath, 'Move.lock'), { force: true });
	rmSync(join(movePath, 'Published.toml'), { force: true });

	console.log('• building…');
	sh(`sui move build --path "${movePath}"`);

	console.log('• publishing (sui client publish)…');
	const raw = sh(`sui client publish --skip-dependency-verification --gas-budget ${GAS_BUDGET} --json "${movePath}"`);
	const json = JSON.parse(raw.slice(raw.indexOf('{')));
	const pkg = (json.objectChanges ?? []).find((c) => c.type === 'published')?.packageId;
	if (!pkg) {
		writeFileSync(join(root, 'mandate-publish-raw.json'), raw);
		throw new Error('could not find published package id — raw output in mandate-publish-raw.json');
	}

	writeFileSync(
		join(root, 'mandate.deployed.json'),
		JSON.stringify({ network: NETWORK, mandatePackage: pkg, publishedBy: addr, at: new Date().toISOString() }, null, 2),
	);
	console.log(`\n✓ mandate package: ${pkg}`);
	console.log('\nAdd to .env (then restart `pnpm dev`):');
	console.log(`  VITE_MANDATE_PACKAGE_ID=${pkg}`);
	console.log('  VITE_SEAL_MPC_OBJECT_ID=0x…   # Seal committee key-server object — seal-docs.wal.app/Pricing\n');
}

try {
	main();
} catch (e) {
	console.error('\n✗ mandate deploy failed:', e.message);
	process.exit(1);
}
