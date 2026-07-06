// Computes the discrete-log lookup table off the main thread (2^16 entries by
// default = ~512 KB). Posts back the Uint32Array buffer.
import { computeTableEntries } from 'ts-sdk';

self.onmessage = (e: MessageEvent<{ numBits: number }>) => {
	const numBits = e.data?.numBits ?? 16;
	const entries = computeTableEntries(numBits);
	(self as unknown as Worker).postMessage(entries, [entries.buffer]);
};
