import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * Stamps dist/sw.js with every built asset path and a deterministic build ID
 * so Web/PWA installations can pre-cache the offline shell reliably.
 */
function sadifyServiceWorkerPrecachePlugin(): Plugin {
  return {
    name: 'sadify-sw-precache',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const assetsDir = path.join(distDir, 'assets');
      const assetUrls: string[] = [];
      if (fs.existsSync(assetsDir)) {
        const entries = fs.readdirSync(assetsDir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isFile()) {
            assetUrls.push(`/assets/${entry.name}`);
          }
        }
      }

      const rawSw = fs.readFileSync(swPath, 'utf8');
      const buildHash = createHash('sha256')
        .update(assetUrls.sort().join('|') + '|' + rawSw)
        .digest('hex')
        .slice(0, 12);

      const stampedSw = rawSw
        .replace('__SADIFY_BUILD_ID__', buildHash)
        .replace('/*__SADIFY_PRECACHE_ASSETS__*/[]', JSON.stringify(assetUrls));

      fs.writeFileSync(swPath, stampedSw, 'utf8');
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), sadifyServiceWorkerPrecachePlugin()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: 'supabase-vendor',
              test: /node_modules[\\/]@supabase[\\/]/,
              priority: 25,
            },
            {
              name: 'icons-vendor',
              test: /node_modules[\\/]lucide-react[\\/]/,
              priority: 20,
            },
          ],
        },
      },
    },
  },
});
