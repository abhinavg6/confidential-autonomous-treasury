import { useCallback, useEffect, useState } from 'react';

type Theme = 'light' | 'dark';
const KEY = 'helm.theme';

function current(): Theme {
	if (typeof document === 'undefined') return 'light';
	return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

export function useTheme(): { theme: Theme; toggle: () => void; set: (t: Theme) => void } {
	const [theme, setTheme] = useState<Theme>(current);

	const apply = useCallback((t: Theme) => {
		document.documentElement.classList.toggle('dark', t === 'dark');
		localStorage.setItem(KEY, t);
		setTheme(t);
	}, []);

	useEffect(() => {
		// Sync if no explicit choice and OS preference changes.
		const mq = window.matchMedia('(prefers-color-scheme: dark)');
		const onChange = () => {
			if (!localStorage.getItem(KEY)) apply(mq.matches ? 'dark' : 'light');
		};
		mq.addEventListener?.('change', onChange);
		return () => mq.removeEventListener?.('change', onChange);
	}, [apply]);

	return { theme, toggle: () => apply(theme === 'dark' ? 'light' : 'dark'), set: apply };
}
