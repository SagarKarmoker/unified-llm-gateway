import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = 'http://localhost:3000';

// Same-origin proxies keep the session cookie first-party in development.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': api,
      '/console': api,
      '/admin': api,
      '/v1': api,
      '/public': api,
      '/payments': api,
      '/docs': api,
      '/openapi.json': api,
      '/healthz': api,
      '/readyz': api,
      '/metrics': api,
    },
  },
});
