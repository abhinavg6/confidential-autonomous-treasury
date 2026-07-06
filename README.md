# Confidential Autonomous Treasury on Sui

A working prototype — called **Helm** — that shows how an AI agent could run a
company's operating stablecoin treasury on a public blockchain: sweeping idle
funds, allocating across vetted venues, replenishing a liquidity buffer, and
paying vendors — under hard limits it cannot break, with every amount kept
confidential.

The agent is the product. On a normal token ledger this is a non-starter twice
over: the agent could act outside its remit, and the whole treasury — total,
positions, runway, who you pay — would be a public spreadsheet for competitors to
read. Helm closes both. Every agent action is authorized **outside the agent** by
**Seal MPC + on-chain policy**, and balances and amounts are encrypted with
**Confidential Transfers on Sui**, so the treasury's size, structure, and payouts
stay private. A risk-committee auditor holds a read-only viewing key for
oversight.

What it shows, in plain terms:

- An agent runs the treasury as an operation: it proposes a move, the mandate
  checks it, and only a conforming move executes. It holds no spending keys.
- The mandate is a set of hard limits the agent physically cannot break —
  allowlisted venues, a per-venue cap, a maximum single move, a minimum liquidity
  buffer, rate bounds, and no new counterparties. A move that breaks one is
  rejected before anything happens.
- Anyone watching the chain sees that the treasury acted, and when — but not the
  total, the runway, the position sizes, or the payouts. The one thing that shows
  is the amount deposited into a **public** DeFi venue, at that crossing, by
  design.
- A risk committee can review the whole treasury with a read-only viewing key —
  every balance, the confidential-vs-public split, and a log of any rejected
  actions — without ever moving money.
- The owner keeps the controls: fund the treasury, edit the mandate (tighten a
  cap, lower the floor), and freeze or shut the agent down — live.

It runs on Sui's test networks and is meant for demos and exploration, not for
production use.

## The core capabilities

### Confidential Transfers (Contra)

Confidential Transfers is a feature on Sui that lets a token move from one account
to another with the **amount hidden**, while the network still confirms the
transfer is valid — no overdrafts, no money created from nothing. What stays
public is who moved and when; what's hidden is the amount and the balances. A
designated reviewer can decrypt amounts for oversight without being able to spend.

Why this matters for an autonomous treasury: running one on a public ledger means
anyone can read your total, positions, runway, and who you pay. That's what kills
on-chain treasury automation for real firms. Hiding the numbers is what makes the
autonomous version safe to actually use — the confidential total, the buffer
structure, the venue positions, and the vendor payouts all stay hidden.

### Seal MPC + on-chain policy (the load-bearing part)

The agent holds no keys. The treasury's confidential-move signing authority is
**sealed** under an on-chain **`TreasuryMandate`**. To execute a move, the agent
must get the Seal MPC committee to release that authority — which the committee
only does after evaluating a policy (`seal_approve`) against the mandate:

> allowlisted venue? within the per-venue cap? under the max single move? is the
> minimum buffer preserved? within rate bounds? not a new counterparty?

A conforming action releases the authority and the move settles confidentially; a
non-conforming action aborts on-chain, nothing is released, and the attempt lands
in the auditor's exception log. This is the same "authority enforced outside the
actor" pattern as seal-programmable-wallet, now driving an ongoing operation
rather than a one-off spend.

### The four venues (and the honest privacy boundary)

The agent allocates across four vetted venues, split by a real technical line:
**who can accept a confidential deposit.**

- **Two custodial venues** — a tokenized money-market fund and a custodial
  interest account. Because they're account-based, they can take a confidential
  transfer, so the deposit amount stays hidden.
- **Two public DeFi venues** — an on-chain lending market and a yield vault.
  Permissionless DeFi needs the deposit amount on-chain to compute your share, so
  a deposit there reveals the amount at that crossing. There is no confidential
  DeFi today, and the design is honest about that.

This gives the agent a real privacy-vs-yield tradeoff to manage — confidential
custodial yield (hidden) versus public DeFi yield (visible) — surfaced in the
agent's "why" panel.

## What's in this prototype

Five views over one confidential treasury:

- **Agent operations console** — the agent's-eye view: real, decrypted numbers
  (total, buffer vs floor, per-venue positions with headroom against caps), a live
  action feed moving each move through propose → authorize → execute, and a "why"
  panel with the rule basis and the privacy tradeoff. **Run next action** steps
  the agent; **Trigger scheduled payout** fires a vendor obligation.
- **Authorization** — a single proposed action checked against the mandate item by
  item, ending in **authorized** or **rejected**. A one-click **over-cap move**
  shows the agent being blocked.
- **Public explorer** — the same activity as an outsider sees it: moves happened
  (parties + timing) but amounts are `▦▦▦` and the total is unknowable — except
  deposits into the public venues, which show a real amount.
- **Risk committee** — the whole treasury decrypted via the viewing key,
  read-only, no signing: the confidential-vs-public allocation split and an
  exception log of any rejected actions.
- **Owner controls** — fund the treasury, edit the mandate (per-venue caps, buffer
  floor, max single move), and hold the freeze / revoke kill-switches. Tightening
  a cap here blocks the agent's very next over-cap move.

Standing up a treasury generates the identities, funds it (~5M), registers the
venues and vendors, and creates + seals the mandate — so one person can run the
whole story from a single browser. All keys in the demo are generated in the
browser for convenience — this is a prototype, not a secure production setup.

The agent's decisions are made by a deterministic rule engine (so the demo is
reliable and reproducible); an optional LLM narrates the "why" (see
`VITE_LLM_API_KEY`), with a template fallback so it works fully offline.

## Run it locally

This app builds on the Confidential Transfers on Sui code, which you fetch
separately and place next to this project:

```
your-folder/
├── confidential-transfers/   ← from Mysten Labs (step 1)
└── helm/                      ← this project
```

You'll need **Node 20+** and **pnpm**, plus **Rust + wasm-pack** (once, to build a
small piece of the Confidential Transfers code). The **Sui CLI** is needed to
publish the Seal mandate package to testnet.

### 1. Get the Confidential Transfers code

From the folder that will hold both projects:

```bash
git clone https://github.com/MystenLabs/confidential-transfers
```

### 2. Build it (one time, in this order)

```bash
cd confidential-transfers/utils/bulletproofs-wasm && pnpm build:wasm && cd -
cd confidential-transfers/ts-sdk && pnpm install && pnpm build && cd -
cd confidential-transfers/utils/ts-utils && pnpm install && pnpm build && cd -
```

### 3. Run this app

```bash
cd helm
pnpm install
pnpm dev
```

Open http://127.0.0.1:5175.

### 4. Deploy the Seal mandate — testnet

Seal MPC is available on **testnet**, so the mandate package (the on-chain policy
+ `seal_approve`) deploys there with the Sui CLI:

```bash
sui client switch --env testnet && sui client faucet
cd helm
pnpm deploy:mandate          # prints VITE_MANDATE_PACKAGE_ID
cp .env.example .env
```

Then set these in `.env` and restart `pnpm dev`:

```
VITE_MANDATE_PACKAGE_ID=0x…               # from deploy:mandate
VITE_SEAL_MPC_OBJECT_ID=0x…               # Seal committee key-server object (testnet)
VITE_SEAL_MPC_AGGREGATOR=https://…        # the committee's aggregator URL
VITE_MANDATE_OPERATOR_SECRET=suiprivkey…  # a funded testnet key that signs testnet writes
```

Get a funded key for the last value by exporting your CLI address:
`sui keytool export --key-identity <your-testnet-address>`.

### 5. Stand up a treasury and walk through the demo

In the app: **Stand up a treasury** — it publishes the confidential stablecoin
in the browser (no CLI), funds the treasury, registers the four venues and the
vendors, and creates + seals the mandate. Then open the treasury and **Run next
action**. A short step-by-step script is in [`DEMO.md`](DEMO.md).

> **macOS build note.** If `pnpm build:wasm` fails with "No available targets are
> compatible with triple wasm32-unknown-unknown", your system compiler is missing
> the WebAssembly target. Install Homebrew LLVM and point the build at it:
>
> ```bash
> brew install llvm
> export CC_wasm32_unknown_unknown="$(brew --prefix llvm)/bin/clang"
> export AR_wasm32_unknown_unknown="$(brew --prefix llvm)/bin/llvm-ar"
> ```
>
> then re-run step 2.

> **If the token deploy fails with `VMVerificationOrDeserializationError`.** Devnet
> resets from time to time, and the prebuilt token bytecodes are compiled against a
> specific framework. When devnet moves on, recompile them against the current
> devnet from your fetched `confidential-transfers`: `pnpm compile:token` (needs the
> Sui CLI), then stand up a fresh treasury.

### A note on networks

Confidential Transfers is on **Sui Devnet** today, so the treasury and all its
confidential moves live there; Seal MPC is on **Testnet**, so the mandate lives
there. The two flows never call each other on-chain — the agent/orchestrator
coordinates across them. Both are test networks and reset from time to time, so
deployments don't last forever — just redeploy.

## Codebase structure

```
src/
  sdk.ts            all devnet calls to Sui + Confidential Transfers over gRPC
                    (publish token, register, fund/merge, confidential transfer,
                    the public-venue unwrap crossing, balances, freeze/pause)
  seal.ts           all testnet Seal calls (SessionKey, mandate create/init/edit/
                    freeze/revoke, and the seal_approve authorization request)
  lib/
    agent.ts        the deterministic rule engine (decide the next move)
    orchestrator.ts runs one action end to end: authorize (Seal) → settle (Contra)
                    → record; enforces the mandate against ground-truth state
    narrate.ts      the agent's "why" — optional LLM, template fallback
    audit.ts        the risk-committee read-only decryption (per-account auditor key)
    venues.ts       the four vetted venues (two confidential, two public)
    storage.ts      saves the treasury, venues, vendors, mandate, actions locally
    format.ts       money formatting (tabular numerals)
  pages/            Agent console, Authorization, Public explorer, Risk committee,
                    Owner controls — plus Landing / Setup / Treasuries hub
  components/       shared UI, incl. the encrypted ▦▦▦ → real-number reveal, theming
  hooks/            treasury runtime, deployment context, discrete-log table (worker),
                    theme, action log
move-mandate/       testnet Move package — the TreasuryMandate + seal_approve policy
public/
  treasury_token_bytecodes.json   the prebuilt token published when you stand up a treasury
scripts/            deploy-mandate.mjs (testnet Seal), compile-token-bytecodes.sh
DEMO.md             a short script for walking through the demo
```

## Honest limits

- **Amounts and balances are hidden; counterparties and timing are not.** Outsiders
  can see the treasury acted and when, just not the total, positions, or payout
  sizes. It hides how much the treasury holds, moves, and pays — not that it's
  active.
- **There is no confidential DeFi today.** Confidentiality holds for the custodial,
  account-based venues and for internal balances and payouts; a deposit into a
  permissionless DeFi venue reveals the amount at that crossing, because the
  protocol needs it on-chain to compute your share. Shown on purpose.
- **The mandate's limits are public; the current positions are supplied by the
  orchestrator.** The mandate stores the policy limits (caps, floor, max move,
  rate) in cleartext — revealing the policy is acceptable; it's the amounts that
  stay hidden. Because balances are confidential, on-chain code can't independently
  read them, so the orchestrator (run by the owner) reads the current position and
  post-move buffer and enforces the mandate against them before asking Seal. This
  is the non-atomic, orchestrator-coordinated cross-network gate — the check is
  honored before the confidential move executes.
- **The two networks don't intersect.** Seal (testnet) authorization and Contra
  (devnet) settlement are coordinated by the orchestrator, not in one atomic
  on-chain step. The custodial venues are practical categories modelled here, not
  live integrations.
- **The token uses the bundle's default ticker on-chain.** The prebuilt bytecodes
  publish as-is; each treasury is labelled with its chosen symbol in the app.
- **Demo-grade keys and orchestration.** Keys are generated and held in the
  browser; the released spend authority is used in-process (in production it would
  go to an isolated executor, not the agent process). The risk-committee view uses
  the operator's escrowed viewing keys for a responsive read; Contra's per-account
  auditor key is the production mechanism.
- **Pre-production cryptography.** Confidential Transfers is work-in-progress and
  unaudited. This is a devnet/testnet capability showcase, not a production claim.

## License

Apache 2.0 — see [LICENSE](LICENSE).

Built on [Confidential Transfers](https://github.com/MystenLabs/confidential-transfers)
and [Seal](https://github.com/MystenLabs/seal) by Mysten Labs. Not affiliated with
or endorsed by Mysten Labs. Patterns adapted from
[`confidential-payroll-sui`](https://github.com/abhinavg6/confidential-payroll-sui)
and [`seal-programmable-wallet`](https://github.com/abhinavg6/seal-programmable-wallet).
