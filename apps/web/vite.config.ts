import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Lets phones and computers install Neqtra as an app. */
const installable: Plugin = {
  name: 'installable-app',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { name: 'apple-mobile-web-app-capable', content: 'yes' } },
    { tag: 'meta', attrs: { name: 'apple-mobile-web-app-title', content: 'Neqtra' } },
    { tag: 'meta', attrs: { name: 'apple-mobile-web-app-status-bar-style', content: 'default' } },
  ],
};

export default defineConfig({
  plugins: [react(), installable],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/react-router')) {
            return 'vendor-react';
          }
          if (id.includes('/recharts/') || id.includes('/d3-') || id.includes('/victory-')) {
            return 'vendor-charts';
          }
          if (id.includes('/framer-motion/')) {
            return 'vendor-motion';
          }
          if (id.includes('/lucide-react/')) {
            return 'vendor-icons';
          }
          if (id.includes('/@tanstack/') || id.includes('/zustand/') || id.includes('/zod/') || id.includes('/react-hook-form/')) {
            return 'vendor-state';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
});
