import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // External registerSW.js (no inline script) so the strict CSP needs no 'unsafe-inline'.
      injectRegister: 'script',
      includeAssets: ['brand/app-icons/favicon.svg', 'brand/app-icons/favicon.ico', 'brand/app-icons/apple-touch-icon.png'],
      manifest: {
        name: 'DIP & JOY',
        short_name: 'DIP & JOY',
        description: 'DIP & JOY — نظام إدارة الأعمال',
        lang: 'ar',
        dir: 'rtl',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#FBF6EF',
        theme_color: '#8E2C48',
        icons: [
          { src: '/brand/app-icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/brand/app-icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/brand/app-icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        // The 2x PNG logos are for emails/PDF exports only; the app uses the SVGs, so do not precache them.
        globIgnores: ['brand/png/**'],
        navigateFallback: '/index.html',
        // Never cache or serve API responses from the service worker: all data must come from the server.
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://localhost:8787', changeOrigin: false } },
  },
  build: { sourcemap: false, target: 'es2022' },
});
