export const TOKEN_DECIMALS = 9;
export const BASE_UNITS = 10n ** BigInt(TOKEN_DECIMALS);

export function toDisplay(amountBaseUnits: bigint, fractionDigits = 2): string {
	const neg = amountBaseUnits < 0n;
	const v = neg ? -amountBaseUnits : amountBaseUnits;
	const whole = v / BASE_UNITS;
	const frac = v % BASE_UNITS;
	const fracStr = frac.toString().padStart(TOKEN_DECIMALS, '0').slice(0, fractionDigits);
	const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
	return `${neg ? '-' : ''}${wholeStr}${fractionDigits > 0 ? '.' + fracStr : ''}`;
}

export function fromDisplay(input: string): bigint {
	const clean = input.replace(/,/g, '').trim();
	if (!clean) return 0n;
	const [whole, frac = ''] = clean.split('.');
	const fracPadded = (frac + '0'.repeat(TOKEN_DECIMALS)).slice(0, TOKEN_DECIMALS);
	return BigInt(whole || '0') * BASE_UNITS + BigInt(fracPadded || '0');
}

export function money(baseUnits: bigint, symbol = '', fractionDigits = 2): string {
	const s = toDisplay(baseUnits, fractionDigits);
	return symbol ? `${s} ${symbol}` : s;
}

export function shortAddr(addr: string | null | undefined, lead = 6, tail = 4): string {
	if (!addr) return '—';
	if (addr.length <= lead + tail + 2) return addr;
	return `${addr.slice(0, lead)}…${addr.slice(-tail)}`;
}

export function relativeTime(ms: number): string {
	const diff = Date.now() - ms;
	const s = Math.floor(diff / 1000);
	if (s < 60) return `${s}s ago`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m ago`;
	const h = Math.floor(m / 60);
	if (h < 24) return `${h}h ago`;
	return new Date(ms).toLocaleDateString();
}

export async function copyText(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}

/** Compact money for dashboards: 5.00M, 820K, 1,240. */
export function compactMoney(baseUnits: bigint, symbol = ''): string {
	const whole = Number(baseUnits / BASE_UNITS);
	let s: string;
	if (Math.abs(whole) >= 1_000_000) s = `${(whole / 1_000_000).toFixed(2)}M`;
	else if (Math.abs(whole) >= 1_000) s = `${(whole / 1_000).toFixed(0)}K`;
	else s = whole.toLocaleString('en-US');
	return symbol ? `${s} ${symbol}` : s;
}

export function num(raw: string | bigint): number {
	return Number(BigInt(raw) / BASE_UNITS);
}
