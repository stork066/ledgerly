import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const root = import.meta.dirname;

// Emits staticwebapp.config.json (SPA fallback + security headers) into the build output.
// It is generated so the CSP can name the exact API origin this build talks to.
function staticWebAppConfig(apiOrigin: string, receiptsOrigin: string): Plugin {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    // Radix and sonner position elements with inline styles.
    "style-src 'self' 'unsafe-inline'",
    // Receipts are uploaded to and viewed from Blob Storage with short-lived SAS URLs.
    `img-src 'self' data: ${receiptsOrigin}`,
    "font-src 'self'",
    `connect-src 'self' ${apiOrigin} ${receiptsOrigin}`,
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');

  const config = {
    navigationFallback: {
      rewrite: '/index.html',
      exclude: ['/assets/*', '/favicon.svg'],
    },
    routes: [
      { route: '/assets/*', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } },
    ],
    globalHeaders: {
      'Content-Security-Policy': csp,
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    },
  };

  return {
    name: 'ledgerly-static-web-app-config',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'staticwebapp.config.json',
        source: JSON.stringify(config, null, 2),
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, 'VITE_');
  const origin = (url?: string) => (url ? new URL(url).origin : '');
  const apiOrigin = origin(env.VITE_API_BASE_URL);
  const receiptsOrigin = origin(env.VITE_RECEIPTS_ORIGIN);

  return {
    plugins: [react(), tailwindcss(), staticWebAppConfig(apiOrigin, receiptsOrigin)],
    resolve: {
      alias: { '@': path.resolve(root, './src') },
    },
    server: { port: 5173, strictPort: true },
  };
});
