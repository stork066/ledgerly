import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const root = import.meta.dirname;

// Emits staticwebapp.config.json (SPA fallback + security headers) into the build output.
// It is generated so the CSP can name the exact API origin this build talks to.
function staticWebAppConfig(apiOrigin: string): Plugin {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    // Radix and sonner position elements with inline styles.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${apiOrigin} https://login.microsoftonline.com`,
    'frame-src https://login.microsoftonline.com',
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');

  const config = {
    navigationFallback: {
      rewrite: '/index.html',
      exclude: ['/assets/*', '/redirect.html', '/favicon.svg'],
    },
    routes: [
      // The sign-in response passes through this page, so it must never be cached.
      { route: '/redirect.html', headers: { 'Cache-Control': 'no-store' } },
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
  const apiOrigin = env.VITE_API_BASE_URL ? new URL(env.VITE_API_BASE_URL).origin : '';

  return {
    plugins: [react(), tailwindcss(), staticWebAppConfig(apiOrigin)],
    resolve: {
      alias: { '@': path.resolve(root, './src') },
    },
    build: {
      rollupOptions: {
        input: {
          main: path.resolve(root, 'index.html'),
          // MSAL v5 redirect bridge page (see src/auth/redirect.ts).
          redirect: path.resolve(root, 'redirect.html'),
        },
      },
    },
    server: { port: 5173, strictPort: true },
  };
});
