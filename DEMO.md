# Helm — demo script (~4–5 minutes)

A confidential autonomous treasury: an AI agent runs the treasury under a
mandate it cannot break, with the numbers kept private. Agent-autonomy is the
star; confidentiality is what makes it real.

**Before you start:** publish the mandate package (`pnpm deploy:mandate`), set
`VITE_MANDATE_PACKAGE_ID` + `VITE_SEAL_MPC_OBJECT_ID` + `VITE_SEAL_MPC_AGGREGATOR`
in `.env`, `pnpm dev`, then **Stand up a treasury** (this funds ~5M, registers
the four venues and vendors, and creates + seals the mandate). Open the treasury.

---

### 1. Setup (pre-baked) · Agent console
The **Agent operations console** shows the real, decrypted numbers: total,
liquid buffer vs its floor, and the four venues — two tagged **confidential**
(money-market fund, custodial account) and two **public** (lending market,
yield vault), each with a position-vs-cap meter. Note the badge: **the agent
holds no keys.**

### 2. Confidential yield
Idle funds sit above the buffer. Click **Run next action**. The agent sweeps
into **Venue 1 (money-market)** — a confidential move. Watch it go
propose → authorize → execute in the action feed, and read the **why** panel.
Switch to the **Public explorer**: the move is there, amount `▦▦▦`.

### 3. The public-venue boundary
Run the agent (or tighten the confidential venues' caps) until it allocates into
**Venue 3 (public lending market)** for a better rate. Call it out: *"public
DeFi can't take a confidential deposit, so this amount is visible; the treasury's
total and everything else stays hidden — and the agent weighed the extra yield
against revealing the size."* On the Public explorer, that row shows a **real
number** while the confidential rows stay `▦▦▦`.

### 4. Rebalance, hidden vs visible
Run a couple more actions: confidential-venue moves stay `▦▦▦`; a public-venue
move shows a number. The contrast is right there in the Public explorer.

### 5. Buffer replenish
Click **Trigger scheduled payout** — a vendor payout draws the buffer below its
floor. Run the next action: the agent **unwinds from a venue** to top the buffer
back up — within the mandate, confidentially.

### 6. The guardrail beat
Open **Authorization** and click **Propose an over-cap move**. The item-by-item
trace shows the per-venue cap check fail; the mandate **rejects** it; the sealed
spend key is never released, so nothing executes. Open the **Risk committee**
tab — the rejected attempt is in the **exception log**. This is the mandate
enforced _outside_ the agent.

### 7. Owner control, live
Open **Owner controls** and **tighten a venue cap** (or **Freeze**). Go back and
run the agent — it respects the new limit on its very next action, immediately.
Open **Risk committee** to see the whole treasury decrypted, read-only: the
allocation split (confidential vs public) and the exception log.

---

**The thesis:** autonomous (the agent runs it), private (the numbers are
encrypted), and auditable (the mandate is enforced outside the agent and the
risk committee can see everything, read-only).
