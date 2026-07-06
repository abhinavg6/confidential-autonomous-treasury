import type { Config } from 'tailwindcss';

// Semantic color tokens. Every color is a CSS variable so the light and dark
// themes (defined in src/index.css) stay in lockstep. Dark mode is toggled by
// the `.dark` class on <html> (see ThemeProvider).
export default {
	content: ['./index.html', './src/**/*.{ts,tsx}'],
	darkMode: 'class',
	theme: {
		extend: {
			colors: {
				// Structure
				canvas: 'var(--canvas)',
				surface: 'var(--surface)',
				card: 'var(--card)',
				raised: 'var(--raised)',
				line: {
					DEFAULT: 'var(--line)',
					strong: 'var(--line-strong)',
				},
				ink: {
					DEFAULT: 'var(--ink)',
					soft: 'var(--ink-soft)',
					muted: 'var(--ink-muted)',
					faint: 'var(--ink-faint)',
					invert: 'var(--ink-invert)',
				},
				// Brand
				accent: {
					DEFAULT: 'var(--accent)',
					ink: 'var(--accent-ink)',
					soft: 'var(--accent-soft)',
					line: 'var(--accent-line)',
				},
				secondary: {
					DEFAULT: 'var(--secondary)',
					soft: 'var(--secondary-soft)',
				},
				// Semantic states
				positive: { DEFAULT: 'var(--positive)', soft: 'var(--positive-soft)' },
				warn: { DEFAULT: 'var(--warn)', soft: 'var(--warn-soft)' },
				danger: { DEFAULT: 'var(--danger)', soft: 'var(--danger-soft)' },
				cipher: { DEFAULT: 'var(--cipher)', soft: 'var(--cipher-soft)' },
				reveal: { DEFAULT: 'var(--reveal)', soft: 'var(--reveal-soft)' },
				mandate: {
					active: 'var(--mandate-active)',
					'active-soft': 'var(--mandate-active-soft)',
					dark: 'var(--mandate-dark)',
					'dark-soft': 'var(--mandate-dark-soft)',
				},
			},
			fontFamily: {
				sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'system-ui', 'sans-serif'],
				mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
			},
			boxShadow: {
				card: 'var(--shadow-card)',
				pop: 'var(--shadow-pop)',
			},
			borderRadius: {
				xl: '0.875rem',
				'2xl': '1.125rem',
			},
		},
	},
	plugins: [],
} satisfies Config;
