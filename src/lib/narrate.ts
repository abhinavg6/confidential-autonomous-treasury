// The agent's "why" panel (PRD §6). Rules decide; an LLM narrates. If an LLM
// key is configured (VITE_LLM_API_KEY) the narration is generated live;
// otherwise a deterministic template is used, so the demo always works offline.
//
// The privacy-vs-yield tradeoff is surfaced here on purpose — it's one of the
// more interesting things the demo shows (PRD §13).

import { LLM_API_KEY, LLM_BASE_URL, LLM_MODEL } from '../network';
import type { Proposal } from './agent';

export function llmConfigured(): boolean {
	return Boolean(LLM_API_KEY);
}

/** Deterministic fallback narration — always available. */
export function templateWhy(p: Proposal, decision: 'authorized' | 'rejected', reason?: string): string {
	const base = p.rationale + (p.privacyNote ? ` ${p.privacyNote}` : '');
	if (decision === 'rejected') {
		return `${base} The mandate blocked it: ${reason ?? 'outside the agent’s limits'}. Nothing executed.`;
	}
	return base;
}

/** Live narration via the Anthropic Messages API (browser-direct). Falls back
 *  to the template on any error. Kept to two crisp sentences. */
export async function narrate(
	p: Proposal,
	decision: 'authorized' | 'rejected',
	reason?: string,
): Promise<string> {
	if (!LLM_API_KEY) return templateWhy(p, decision, reason);
	const sys =
		'You are the reasoning voice of an autonomous treasury agent on Sui. Explain, in at most two crisp sentences, why you are taking (or were blocked from taking) this action. Reference the concrete rule basis and, when relevant, the privacy-vs-yield tradeoff (confidential custodial venues hide the amount; public DeFi venues reveal it at the crossing). No preamble, no markdown.';
	const facts = [
		`action: ${p.kind} (${p.moveType})`,
		p.venueLabel ? `venue: ${p.venueLabel}${p.isPublicVenue ? ' (public DeFi — amount visible)' : ' (confidential — amount hidden)'}` : '',
		p.counterpartyLabel ? `vendor: ${p.counterpartyLabel}` : '',
		`rule basis: ${p.rationale}`,
		p.privacyNote ? `privacy: ${p.privacyNote}` : '',
		`decision: ${decision}${reason ? ` — ${reason}` : ''}`,
	]
		.filter(Boolean)
		.join('\n');
	try {
		const res = await fetch(LLM_BASE_URL, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'x-api-key': LLM_API_KEY,
				'anthropic-version': '2023-06-01',
				'anthropic-dangerous-direct-browser-access': 'true',
			},
			body: JSON.stringify({
				model: LLM_MODEL,
				max_tokens: 160,
				system: sys,
				messages: [{ role: 'user', content: facts }],
			}),
		});
		if (!res.ok) return templateWhy(p, decision, reason);
		const json = (await res.json()) as { content?: { text?: string }[] };
		const text = json.content?.map((c) => c.text ?? '').join(' ').trim();
		return text || templateWhy(p, decision, reason);
	} catch {
		return templateWhy(p, decision, reason);
	}
}
