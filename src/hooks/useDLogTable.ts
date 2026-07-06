import { useEffect, useState } from 'react';
import { DiscreteLogTable } from 'ts-sdk';

const cache = new Map<number, Promise<DiscreteLogTable>>();

function getTablePromise(numBits: number): Promise<DiscreteLogTable> {
	let p = cache.get(numBits);
	if (!p) {
		p = new Promise<DiscreteLogTable>((resolve, reject) => {
			const worker = new Worker(new URL('../workers/tableWorker.ts', import.meta.url), {
				type: 'module',
			});
			worker.onmessage = (e: MessageEvent<Uint32Array>) => {
				resolve(DiscreteLogTable.fromEntries(numBits, e.data));
				worker.terminate();
			};
			worker.onerror = (err) => {
				reject(err);
				worker.terminate();
			};
			worker.postMessage({ numBits });
		});
		cache.set(numBits, p);
	}
	return p;
}

export function useDLogTable(numBits = 16): DiscreteLogTable | null {
	const [table, setTable] = useState<DiscreteLogTable | null>(null);
	useEffect(() => {
		let active = true;
		getTablePromise(numBits).then((t) => {
			if (active) setTable(t);
		});
		return () => {
			active = false;
		};
	}, [numBits]);
	return table;
}
