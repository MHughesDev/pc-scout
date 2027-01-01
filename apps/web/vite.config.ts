import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// The proxy forwards browser credentials. Keep its target on this machine.
const api = new URL(process.env.PC_SCOUT_API ?? 'http://127.0.0.1:8787');
if (!['127.0.0.1', '[::1]', 'localhost'].includes(api.hostname) || api.protocol !== 'http:' ||
    api.username || api.password || api.search || api.hash || api.pathname !== '/') {
  throw new Error('PC_SCOUT_API must be a local HTTP origin');
}

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@pc-scout/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)) } },
  server: {
    host: '127.0.0.1',
    cors: false,
    port: 5173,
    proxy: { '/api': { target: api.origin, changeOrigin: false } },
  },
});
