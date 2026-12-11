import { defineConfig } from 'vite';

// PONT_API and PONT_WEB_PORT let the end-to-end tests run against an isolated server.
const api = process.env.PONT_API ?? 'http://127.0.0.1:8000';
const port = Number(process.env.PONT_WEB_PORT ?? 5173);

export default defineConfig({
  server: {
    port,
    strictPort: true,
    proxy: { '/api': api },
    fs: { allow: ['..'] },
  },
});
