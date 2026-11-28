import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: 'web',
  plugins: [react(), tailwindcss()],
  // '@/…' is web/src, the path shadcn, Magic UI and Aceternity components import from
  resolve: { alias: { '@': fileURLToPath(new URL('./web/src', import.meta.url)) } },
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5180,
    proxy: { '/api': 'http://127.0.0.1:4100', '/dossiers': 'http://127.0.0.1:4100' },
  },
});
