// Copyright (c) 2026 Helm prototype.
// SPDX-License-Identifier: Apache-2.0

/// Seal MPC governed **treasury mandate** for Helm.
///
/// This is the load-bearing mechanism of the whole demo (PRD §5): the AI
/// agent that runs the treasury holds *no spending authority*. The authority
/// to execute a confidential move lives OUTSIDE the agent, in an on-chain
/// `TreasuryMandate` whose limits are enforced by the Seal MPC committee.
///
/// The sealed secret is the treasury's confidential-move signing material
/// (the "spend key"). Releasing it runs through the committee, which dry-runs
/// `seal_approve` against the mandate before handing over the key share. So a
/// move only executes if the committee agrees the proposed action is inside
/// the mandate:
///
///   * only allowlisted venues                     (E_VENUE_NOT_ALLOWED)
///   * a maximum allocation per venue              (E_VENUE_CAP_EXCEEDED)
///   * a maximum single-move size                  (E_MOVE_TOO_LARGE)
///   * a minimum liquidity buffer it must preserve (E_BUFFER_FLOOR)
///   * rate / time bounds (N moves per window)     (E_RATE_LIMIT)
///   * no new counterparties                       (E_NEW_COUNTERPARTY)
///   * owner kill-switches: frozen / paused / revoked
///
/// A conforming proposal releases the key and the orchestrator settles the
/// confidential move on devnet (Contra). A non-conforming proposal aborts here
/// — the key is never released, so the move never executes, and the attempt
/// lands in the auditor's exception log.
///
/// HONEST LIMITS (see README):
///   - Balances are confidential, so on-chain code cannot independently read
///     the treasury's real numbers. The mandate stores the *policy limits* in
///     cleartext (caps, floor, max move, rate) — revealing the policy is
///     acceptable; it is the amounts/positions that stay hidden. The agent
///     supplies the current committed position and the post-move buffer as
///     inputs; Seal enforces the arithmetic against the limits. This is the
///     non-atomic, orchestrator-coordinated cross-network gate the PRD calls
///     out — the authorization is honored *before* the confidential move runs.
///   - Lives on TESTNET (Seal MPC availability). Contra settles on DEVNET.
///     The two never call each other on-chain.
module helm_mandate::mandate;

use std::string::{Self, String};
use sui::{clock::Clock, event, vec_set::{Self, VecSet}};

// === Errors (mirrored client-side in describeAbort) ===

const E_NOT_OWNER: u64 = 10;
const E_NOT_PENDING_INIT: u64 = 11;
const E_ALREADY_REVOKED: u64 = 12;
const E_PENDING_INIT: u64 = 13;
const E_NOT_AGENT: u64 = 14;

// seal_approve denials (the "guardrail" beat lives here)
const E_IDENTITY_MISMATCH: u64 = 20;
const E_REVOKED: u64 = 21;
const E_FROZEN: u64 = 22;
const E_VENUE_NOT_ALLOWED: u64 = 23;
const E_VENUE_CAP_EXCEEDED: u64 = 24;
const E_MOVE_TOO_LARGE: u64 = 25;
const E_BUFFER_FLOOR: u64 = 26;
const E_RATE_LIMIT: u64 = 27;
const E_NEW_COUNTERPARTY: u64 = 28;

// === Action kinds (the "what" of a proposal) ===
//
// 0 = allocate/sweep  (treasury -> venue; checks venue cap + max move + buffer)
// 1 = replenish       (venue -> treasury; unwind, tops the buffer back up)
// 2 = payout          (treasury -> vendor; checks counterparty allowlist + buffer)
const ACTION_ALLOCATE: u8 = 0;
const ACTION_REPLENISH: u8 = 1;
const ACTION_PAYOUT: u8 = 2;

// === Types ===

/// One vetted venue the agent may use. `cap` is the maximum the treasury may
/// hold at this venue; `is_public` marks the DeFi venues where a deposit
/// reveals its amount at the crossing (PRD §4). Caps are public policy; the
/// live *position* is confidential and supplied by the orchestrator at
/// release time.
public struct Venue has store, copy, drop {
    id: u8,
    label: String,
    is_public: bool,
    cap: u64,
}

/// The agent's operating mandate for one treasury. SHARED so the Seal
/// committee's unsigned `seal_approve` dry-run can read it; writes are gated by
/// the `owner` field.
public struct TreasuryMandate has key {
    id: UID,
    /// The principal / owner (finance team). Only address that can edit or
    /// freeze the mandate.
    owner: address,
    /// WHO acts: the agent identity that may request authorization. The agent
    /// holds no keys of its own — this only names who may *ask*.
    agent: address,
    /// Allowlisted venues (id -> Venue). Anything not here is denied.
    venues: vector<Venue>,
    /// Minimum liquid buffer the agent must always preserve (base units).
    buffer_floor: u64,
    /// Maximum size of any single move (base units).
    max_single_move: u64,
    /// Rate bound: at most `max_moves_per_window` moves within `window_ms`.
    window_ms: u64,
    max_moves_per_window: u64,
    /// Timestamps of recorded authorized moves (pruned to the window).
    move_times: vector<u64>,
    /// No new counterparties: the vendors the agent may pay.
    vendors: VecSet<address>,
    /// Owner kill-switches. `frozen` halts all action; `revoked` is permanent.
    frozen: bool,
    revoked: bool,
    /// Human label for the UI.
    label: String,
    /// keccak256 commitment of the sealed spend key; set at init.
    secret_hash: vector<u8>,
    /// Seal ciphertext (the sealed spend key), stored on-chain so any client
    /// can re-request release. Bound to identity `<mandate_id>` prefix.
    ciphertext: vector<u8>,
    /// True between `create` and `initialize_seal`.
    pending_init: bool,
}

/// Operator handle (not strictly required — owner-gated — but handy for UIs).
public struct MandateAdminCap has key, store { id: UID, mandate_id: ID }

// === Events ===

public struct MandateCreated has copy, drop { mandate_id: ID, agent: address, label: String }
public struct MandateInitialized has copy, drop { mandate_id: ID }
public struct MandateRevoked has copy, drop { mandate_id: ID }
public struct MandateEdited has copy, drop { mandate_id: ID }
public struct MoveRecorded has copy, drop { mandate_id: ID, action: u8, venue_id: u8, at_ms: u64 }

// === Lifecycle ===

/// Step 1 — create the mandate (`pending_init` until `initialize_seal` binds
/// the sealed spend key). Two steps because the Seal identity must embed the
/// mandate object id, unknown until create executes. Shared so the unsigned
/// `seal_approve` dry-run can read it.
public fun create(
    agent: address,
    venue_ids: vector<u8>,
    venue_labels: vector<vector<u8>>,
    venue_is_public: vector<bool>,
    venue_caps: vector<u64>,
    buffer_floor: u64,
    max_single_move: u64,
    window_ms: u64,
    max_moves_per_window: u64,
    vendors: vector<address>,
    label: String,
    ctx: &mut TxContext,
) {
    let venues = build_venues(venue_ids, venue_labels, venue_is_public, venue_caps);
    let mut vendor_set = vec_set::empty<address>();
    let mut i = 0;
    while (i < vector::length(&vendors)) {
        let v = *vector::borrow(&vendors, i);
        if (!vendor_set.contains(&v)) vendor_set.insert(v);
        i = i + 1;
    };
    let mandate = TreasuryMandate {
        id: object::new(ctx),
        owner: ctx.sender(),
        agent,
        venues,
        buffer_floor,
        max_single_move,
        window_ms,
        max_moves_per_window,
        move_times: vector[],
        vendors: vendor_set,
        frozen: false,
        revoked: false,
        label,
        secret_hash: vector[],
        ciphertext: vector[],
        pending_init: true,
    };
    let mandate_id = object::id(&mandate);
    event::emit(MandateCreated { mandate_id, agent, label: mandate.label });
    transfer::transfer(MandateAdminCap { id: object::new(ctx), mandate_id }, ctx.sender());
    transfer::share_object(mandate);
}

fun build_venues(
    ids: vector<u8>,
    labels: vector<vector<u8>>,
    is_public: vector<bool>,
    caps: vector<u64>,
): vector<Venue> {
    let mut venues = vector[];
    let mut i = 0;
    while (i < vector::length(&ids)) {
        vector::push_back(&mut venues, Venue {
            id: *vector::borrow(&ids, i),
            label: string::utf8(*vector::borrow(&labels, i)),
            is_public: *vector::borrow(&is_public, i),
            cap: *vector::borrow(&caps, i),
        });
        i = i + 1;
    };
    venues
}

/// Step 2 — bind the sealed spend key (commitment + Seal ciphertext).
/// Owner-only, one-shot.
public fun initialize_seal(
    mandate: &mut TreasuryMandate,
    secret_hash: vector<u8>,
    ciphertext: vector<u8>,
    ctx: &TxContext,
) {
    assert!(mandate.owner == ctx.sender(), E_NOT_OWNER);
    assert!(mandate.pending_init, E_NOT_PENDING_INIT);
    mandate.secret_hash = secret_hash;
    mandate.ciphertext = ciphertext;
    mandate.pending_init = false;
    event::emit(MandateInitialized { mandate_id: object::id(mandate) });
}

// === Owner controls (PRD §6 principal controls / §8 tighten a cap live) ===

/// Tighten (or adjust) a single venue cap. Owner-only. The next release the
/// committee evaluates reads the new cap live — so tightening a cap on stage
/// blocks the agent's very next over-cap move.
public fun set_venue_cap(mandate: &mut TreasuryMandate, venue_id: u8, cap: u64, ctx: &TxContext) {
    assert!(mandate.owner == ctx.sender(), E_NOT_OWNER);
    let n = vector::length(&mandate.venues);
    let mut i = 0;
    while (i < n) {
        let v = vector::borrow_mut(&mut mandate.venues, i);
        if (v.id == venue_id) { v.cap = cap; break };
        i = i + 1;
    };
    event::emit(MandateEdited { mandate_id: object::id(mandate) });
}

public fun set_buffer_floor(mandate: &mut TreasuryMandate, floor: u64, ctx: &TxContext) {
    assert!(mandate.owner == ctx.sender(), E_NOT_OWNER);
    mandate.buffer_floor = floor;
    event::emit(MandateEdited { mandate_id: object::id(mandate) });
}

public fun set_max_single_move(mandate: &mut TreasuryMandate, max: u64, ctx: &TxContext) {
    assert!(mandate.owner == ctx.sender(), E_NOT_OWNER);
    mandate.max_single_move = max;
    event::emit(MandateEdited { mandate_id: object::id(mandate) });
}

public fun set_rate(mandate: &mut TreasuryMandate, window_ms: u64, max_moves: u64, ctx: &TxContext) {
    assert!(mandate.owner == ctx.sender(), E_NOT_OWNER);
    mandate.window_ms = window_ms;
    mandate.max_moves_per_window = max_moves;
    event::emit(MandateEdited { mandate_id: object::id(mandate) });
}

public fun add_vendor(mandate: &mut TreasuryMandate, vendor: address, ctx: &TxContext) {
    assert!(mandate.owner == ctx.sender(), E_NOT_OWNER);
    if (!mandate.vendors.contains(&vendor)) mandate.vendors.insert(vendor);
    event::emit(MandateEdited { mandate_id: object::id(mandate) });
}

/// Freeze / unfreeze — an instant owner halt on all agent action.
public fun set_frozen(mandate: &mut TreasuryMandate, frozen: bool, ctx: &TxContext) {
    assert!(mandate.owner == ctx.sender(), E_NOT_OWNER);
    mandate.frozen = frozen;
    event::emit(MandateEdited { mandate_id: object::id(mandate) });
}

/// Revoke — permanent shutdown. `seal_approve` reads `revoked` live, so the
/// next release aborts with `E_REVOKED`.
public fun revoke(mandate: &mut TreasuryMandate, ctx: &TxContext) {
    assert!(mandate.owner == ctx.sender(), E_NOT_OWNER);
    assert!(!mandate.revoked, E_ALREADY_REVOKED);
    mandate.revoked = true;
    event::emit(MandateRevoked { mandate_id: object::id(mandate) });
}

/// Record an authorized move so rate limits advance. Called by the owner /
/// orchestrator AFTER the confidential settlement executes on devnet. Prunes
/// `move_times` to the rate window.
public fun record_move(
    mandate: &mut TreasuryMandate,
    action: u8,
    venue_id: u8,
    clock: &Clock,
    ctx: &TxContext,
) {
    assert!(mandate.owner == ctx.sender() || mandate.agent == ctx.sender(), E_NOT_AGENT);
    let now = clock.timestamp_ms();
    prune_window(mandate, now);
    vector::push_back(&mut mandate.move_times, now);
    event::emit(MoveRecorded { mandate_id: object::id(mandate), action, venue_id, at_ms: now });
}

fun prune_window(mandate: &mut TreasuryMandate, now: u64) {
    let cutoff = if (now > mandate.window_ms) now - mandate.window_ms else 0;
    let mut kept = vector[];
    let mut i = 0;
    while (i < vector::length(&mandate.move_times)) {
        let t = *vector::borrow(&mandate.move_times, i);
        if (t >= cutoff) vector::push_back(&mut kept, t);
        i = i + 1;
    };
    mandate.move_times = kept;
}

// === Seal predicate (dry-run by the MPC committee at release time) ===

/// The authorization gate. Seal convention: abort = deny, clean return = allow.
/// The committee passes the SessionKey-signed caller as `ctx.sender()`.
///
///  `id`               — Seal identity bytes; must be prefixed by the mandate id.
///  `action`           — ACTION_ALLOCATE | ACTION_REPLENISH | ACTION_PAYOUT.
///  `venue_id`         — target venue (ignored for payout; pass 255).
///  `amount`           — the move size (base units) the agent proposes.
///  `venue_position`   — current confidential position at that venue, reported
///                       by the orchestrator (decrypted off-chain).
///  `resulting_buffer` — post-move liquid buffer, reported by the orchestrator.
///  `counterparty`     — vendor address for a payout (else @0x0).
///
/// Because the committee evaluates this WITHOUT the caller's key material, a
/// denied action simply never gets the sealed spend key back — so it cannot
/// settle on devnet. That is the "authority enforced outside the agent."
public fun seal_approve(
    id: vector<u8>,
    mandate: &TreasuryMandate,
    action: u8,
    venue_id: u8,
    amount: u64,
    venue_position: u64,
    resulting_buffer: u64,
    counterparty: address,
    clock: &Clock,
    ctx: &TxContext,
) {
    // WHO — caller is the named agent.
    assert!(ctx.sender() == mandate.agent, E_NOT_AGENT);
    // Identity binds the ciphertext to this mandate (prefix = object id bytes).
    let prefix = object::id_to_bytes(&object::id(mandate));
    assert!(starts_with(&id, &prefix), E_IDENTITY_MISMATCH);
    // State — initialised, not revoked, not frozen.
    assert!(!mandate.pending_init, E_PENDING_INIT);
    assert!(!mandate.revoked, E_REVOKED);
    assert!(!mandate.frozen, E_FROZEN);
    // Max single move applies to every action.
    assert!(amount <= mandate.max_single_move, E_MOVE_TOO_LARGE);
    // Rate / time bound.
    assert!(within_rate(mandate, clock.timestamp_ms()), E_RATE_LIMIT);

    if (action == ACTION_ALLOCATE) {
        // Allowlisted venue + per-venue cap + buffer preserved.
        let (found, cap) = venue_cap(mandate, venue_id);
        assert!(found, E_VENUE_NOT_ALLOWED);
        assert!(venue_position + amount <= cap, E_VENUE_CAP_EXCEEDED);
        assert!(resulting_buffer >= mandate.buffer_floor, E_BUFFER_FLOOR);
    } else if (action == ACTION_REPLENISH) {
        // Unwinding a venue back into the buffer: must be an allowlisted venue.
        let (found, _cap) = venue_cap(mandate, venue_id);
        assert!(found, E_VENUE_NOT_ALLOWED);
        // Replenish raises the buffer; no floor check needed.
    } else if (action == ACTION_PAYOUT) {
        // No new counterparties. Payouts are OBLIGATIONS and may draw the buffer
        // below the floor — that is exactly what triggers the replenish beat
        // (PRD §8.5); the agent then unwinds a venue to restore it. The floor is
        // enforced on discretionary allocations above, not on obligations.
        assert!(mandate.vendors.contains(&counterparty), E_NEW_COUNTERPARTY);
    } else {
        abort E_VENUE_NOT_ALLOWED
    };
}

fun within_rate(mandate: &TreasuryMandate, now: u64): bool {
    let cutoff = if (now > mandate.window_ms) now - mandate.window_ms else 0;
    let mut count = 0;
    let mut i = 0;
    while (i < vector::length(&mandate.move_times)) {
        if (*vector::borrow(&mandate.move_times, i) >= cutoff) count = count + 1;
        i = i + 1;
    };
    count < mandate.max_moves_per_window
}

// === Views / helpers ===

/// Returns (found, cap) for a venue id.
public fun venue_cap(mandate: &TreasuryMandate, venue_id: u8): (bool, u64) {
    let n = vector::length(&mandate.venues);
    let mut i = 0;
    while (i < n) {
        let v = vector::borrow(&mandate.venues, i);
        if (v.id == venue_id) return (true, v.cap);
        i = i + 1;
    };
    (false, 0)
}

public fun is_venue_public(mandate: &TreasuryMandate, venue_id: u8): bool {
    let n = vector::length(&mandate.venues);
    let mut i = 0;
    while (i < n) {
        let v = vector::borrow(&mandate.venues, i);
        if (v.id == venue_id) return v.is_public;
        i = i + 1;
    };
    false
}

public fun agent(mandate: &TreasuryMandate): address { mandate.agent }
public fun owner(mandate: &TreasuryMandate): address { mandate.owner }
public fun is_revoked(mandate: &TreasuryMandate): bool { mandate.revoked }
public fun is_frozen(mandate: &TreasuryMandate): bool { mandate.frozen }
public fun pending_init(mandate: &TreasuryMandate): bool { mandate.pending_init }
public fun buffer_floor(mandate: &TreasuryMandate): u64 { mandate.buffer_floor }
public fun max_single_move(mandate: &TreasuryMandate): u64 { mandate.max_single_move }
public fun label(mandate: &TreasuryMandate): String { mandate.label }
public fun ciphertext(mandate: &TreasuryMandate): vector<u8> { mandate.ciphertext }

/// Prefix match on raw bytes (Seal identity must be namespaced under the id).
fun starts_with(haystack: &vector<u8>, prefix: &vector<u8>): bool {
    let plen = vector::length(prefix);
    if (vector::length(haystack) < plen) return false;
    let mut i = 0;
    while (i < plen) {
        if (*vector::borrow(haystack, i) != *vector::borrow(prefix, i)) return false;
        i = i + 1;
    };
    true
}
