import type { LogLine } from '../hooks/useActionLog';

export function LogPanel({ lines }: { lines: LogLine[] }) {
	if (!lines.length) return null;
	return (
		<div className="card mt-4 max-h-52 overflow-auto p-3">
			<div className="space-y-1 font-mono text-xs">
				{lines.map((l, i) => (
					<div
						key={i}
						className={
							l.tone === 'err' ? 'text-danger' : l.tone === 'ok' ? 'text-positive' : 'text-ink-muted'
						}
					>
						<span className="text-ink-faint">{new Date(l.t).toLocaleTimeString()} · </span>
						{l.msg}
					</div>
				))}
			</div>
		</div>
	);
}
