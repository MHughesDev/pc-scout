import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@pc-scout/core': new URL('../../packages/core/src/index.ts', import.meta.url).pathname } },
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.PC_SCOUT_API ?? 'http://localhost:8787', changeOrigin: true } },
  },
});
