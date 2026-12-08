import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const DEMO = `http://127.0.0.1:${process.env.DEMO_PORT ?? 4100}`;

// In production `start.js` serves the built bundle and proxies the same path.
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  server: { port: 5173, proxy: { '/api': { target: DEMO } } },
});
