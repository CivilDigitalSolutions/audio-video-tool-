// One-off: renders the PNG icons from the SVG mark. Run with `node scripts/make-icons.mjs`.
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const svg = readFileSync('public/favicon.svg', 'utf8');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const make = async (file, size, { square = false, scale = 1 } = {}) => {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const art = square ? svg.replace('rx="96"', '') : svg;
  await page.setContent(
    `<style>body{margin:0;background:${square ? '#7D0A70' : 'transparent'};display:grid;place-items:center;height:100vh}svg{width:${size * scale}px;height:${size * scale}px;display:block}</style>${art}`,
  );
  await page.screenshot({ path: `public/${file}`, omitBackground: true });
  await page.close();
};
await make('icon-192.png', 192);
await make('icon-512.png', 512);
await make('icon-maskable-512.png', 512, { square: true, scale: 0.8 });
await make('apple-touch-icon.png', 180, { square: true });
await browser.close();
