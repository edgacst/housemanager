import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  cacheDir: process.env.HOUSEMANAGER_VITE_CACHE,
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
    include: ['write-excel-file/browser', 'fflate', '@zip.js/zip.js'],
  },
  server: process.env.HOUSEMANAGER_LOCAL_PROXY === '1' ? {
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.housemanager-local/**'] },
    watch: { ignored: ['**/.housemanager-local/**'] },
    proxy: {
      '/local/v1/site-backup': {
        target: 'http://127.0.0.1:45435',
        changeOrigin: true,
      },
      '/local/v1/reminders': {
        target: 'http://127.0.0.1:45435',
        changeOrigin: true,
      },
      '/local/v1/tenant-accounts': {
        target: 'http://127.0.0.1:45435',
        changeOrigin: true,
      },
      '/auth/v1': {
        target: 'http://127.0.0.1:45433',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/auth\/v1(?=\/|$)/, ''),
      },
      '/rest/v1': {
        target: 'http://127.0.0.1:45434',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/rest\/v1(?=\/|$)/, ''),
      },
    },
  } : undefined,
});
