import react from '@vitejs/plugin-react-swc';
import { defineConfig } from 'vite';

// The Contra `ts-sdk` loads WASM via `new URL(..., import.meta.url)` with a
// top-level await, so it must be excluded from esbuild prebundling and the
// build target bumped to es2022 (mirrors the stipend / kaisho config).
export default defineConfig({
	plugins: [react()],
	build: { target: 'es2022' },
	worker: { format: 'es' },
	optimizeDeps: {
		exclude: ['ts-sdk', '@contra/bulletproofs-wasm', 'contra-utils'],
		esbuildOptions: { target: 'es2022' },
	},
	server: {
		host: '127.0.0.1',
		port: 5175,
		// Allow serving the sibling confidential-transfers WASM/source.
		fs: { allow: ['..'] },
	},
});
