import { useCallback, useState } from 'react';

export interface LogLine {
	t: number;
	msg: string;
	tone: 'info' | 'ok' | 'err';
}

export function useActionLog() {
	const [lines, setLines] = useState<LogLine[]>([]);
	const [busy, setBusy] = useState(false);

	const log = useCallback((msg: string, tone: LogLine['tone'] = 'info') => {
		setLines((l) => [...l, { t: Date.now(), msg, tone }]);
	}, []);

	const run = useCallback(
		async (fn: () => Promise<void>) => {
			setBusy(true);
			try {
				await fn();
			} catch (e) {
				setLines((l) => [
					...l,
					{ t: Date.now(), msg: e instanceof Error ? e.message : String(e), tone: 'err' },
				]);
			} finally {
				setBusy(false);
			}
		},
		[],
	);

	return { lines, busy, log, run, clear: () => setLines([]) };
}
