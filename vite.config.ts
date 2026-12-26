import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { engineDirs, vadOrt } from './scripts/engines.mjs';

// The repository name really does end in a hyphen.
const BASE = '/audio-video-tool-/';
const APP_NAME = 'Civil Transcribe';

/** Printed in CCTV reports, so a result can be traced to the exact code that made it. */
function appVersion() {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  try {
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    const changed = git('status', '--porcelain', '--untracked-files=no') ? ', modified' : '';
    return `${version} (${git('rev-parse', '--short=10', 'HEAD')}${changed})`;
  } catch {
    return version;
  }
}

const CSP = [
  "default-src 'none'",
  // wasm-unsafe-eval lets WebAssembly compile. It does not allow eval().
  "script-src 'self' 'wasm-unsafe-eval'",
  // blob: workers inherit this policy, which URL-loaded workers would not. See DECISIONS.md.
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "img-src 'self' blob: data:",
  'media-src blob:',
  "style-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** The VAD package needs its own ONNX Runtime build, in its smaller WASM-only form. */
function vadOnnxRuntime(): Plugin {
  return {
    name: 'vad-onnx-runtime',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === 'onnxruntime-web' && importer?.includes('vad-web')) {
        return join(vadOrt, 'dist/ort.wasm.min.mjs');
      }
      return null;
    },
  };
}

/** jsPDF can render HTML and SVG through these. The app only writes text, so leave them out. */
function withoutJsPdfExtras(): Plugin {
  const unused = ['html2canvas', 'dompurify', 'canvg'];
  return {
    name: 'without-jspdf-extras',
    enforce: 'pre',
    resolveId: (id) => (unused.includes(id) ? '\0unused' : null),
    load: (id) => (id === '\0unused' ? 'export default null;' : null),
  };
}

/** Production only: the dev server needs inline scripts. */
function cspMeta(): Plugin {
  return {
    name: 'csp-meta',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
        injectTo: 'head-prepend',
      },
    ],
  };
}

export default defineConfig({
  base: BASE,
  define: {
    __ENGINE_DIRS__: JSON.stringify(engineDirs),
    __APP_NAME__: JSON.stringify(APP_NAME),
    __APP_VERSION__: JSON.stringify(appVersion()),
  },
  resolve: {
    // Stops bundlers inlining or emitting ONNX Runtime's WASM. We self-host it in engines/.
    conditions: ['onnxruntime-web-use-extern-wasm', 'module', 'browser', 'development|production'],
  },
  plugins: [
    vadOnnxRuntime(),
    withoutJsPdfExtras(),
    react(),
    cspMeta(),
    VitePWA({
      strategies: 'generateSW',
      registerType: 'prompt',
      injectRegister: false, // src/app/updates.ts registers it, so we control reloads.
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        id: BASE,
        name: APP_NAME,
        short_name: 'Transcribe',
        description: 'Find speech, transcribe it and check video, all on your own device.',
        lang: 'en-GB',
        start_url: BASE,
        scope: BASE,
        display: 'standalone',
        theme_color: '#7D0A70',
        background_color: '#ffffff',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['index.html', 'assets/*.{js,css}'],
        // Engines and their worker scripts are cached when first used, not up front.
        globIgnores: ['engines/**', 'models/**', 'assets/*.worker-*.js'],
        navigateFallback: `${BASE}index.html`,
        navigateFallbackDenylist: [/\.txt$/],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: false,
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin && (url.pathname.includes('/engines/') || /\.worker-[^/]+\.js$/.test(url.pathname)),
            handler: 'CacheFirst',
            options: { cacheName: 'civil-transcribe-engines', matchOptions: { ignoreVary: true }, cacheableResponse: { statuses: [200] } },
          },
        ],
      },
    }),
  ],
  worker: { format: 'es', plugins: () => [vadOnnxRuntime()] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { include: ['tests/unit/**/*.test.ts'], environment: 'node' },
});
