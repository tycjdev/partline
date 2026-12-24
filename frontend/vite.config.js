import { defineConfig } from 'vite';

// `npm run dev` serves the app on :5173 and sends /api to the backend on :8080.
export default defineConfig({
  base: '/',
  server: { proxy: { '/api': 'http://127.0.0.1:8080', '/health': 'http://127.0.0.1:8080' } },
  build: { chunkSizeWarningLimit: 4000 },
});
