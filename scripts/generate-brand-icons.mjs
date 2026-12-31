#!/usr/bin/env node
/**
 * Qone Brand & Google Play Store Graphics Generator
 * Generates crisp, lossless PNG brand assets using playwright-core + local Chromium/Chrome/Edge:
 *   - public/icons/icon-192.png (192x192 rounded obsidian tile + emerald spark + Q monogram)
 *   - public/icons/icon-512.png (512x512 Google Play Store Hi-Res App Icon)
 *   - public/icons/maskable-512.png (512x512 Android Adaptive / PWA Maskable safe-zone icon)
 *   - public/icons/play-store-feature-1024x500.png (1024x500 Google Play Console Feature Graphic)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'public', 'icons');

function findBrowserExecutable() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    process.env.CHROME_PATH,
    (() => {
      try {
        return chromium.executablePath();
      } catch {
        return null;
      }
    })(),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Reusable geometric Qone emblem SVG:
 * Obsidian tile (#111827), subtle emerald radial glow, crisp white geometric Q ring,
 * vibrant emerald (#10B981) diagonal tail, and glowing 4-point Qone spark.
 */
function buildQoneIconSvg({ size, rounded, safeZoneScale = 1, idPrefix = 'q' }) {
  const cx = size / 2;
  const cy = size / 2;
  const radius = rounded ? Math.round(size * 0.225) : 0;
  const borderInset = Math.max(1.5, size * 0.008);

  // Base monogram dimensions scaled cleanly for normal vs maskable safe-zone
  const ringR = size * 0.255 * safeZoneScale;
  const ringStroke = size * 0.088 * safeZoneScale;
  const ringCy = cy - size * 0.026 * safeZoneScale;
  const cxOffset = cx - size * 0.012 * safeZoneScale;

  // Tail geometry slicing cleanly through bottom-right of Q
  const tailStartX = cxOffset + ringR * 0.34;
  const tailStartY = ringCy + ringR * 0.34;
  const tailEndX = cxOffset + ringR * 1.16;
  const tailEndY = ringCy + ringR * 1.16;
  const tailStroke = size * 0.088 * safeZoneScale;

  // 4-point Qone spark positioned cleanly at upper-right accent
  const sparkCx = cxOffset + ringR * 0.94;
  const sparkCy = ringCy - ringR * 0.92;
  const sparkOuter = size * 0.115 * safeZoneScale;
  const sparkInner = sparkOuter * 0.28;

  // Secondary micro spark dot
  const miniCx = cxOffset + ringR * 1.24;
  const miniCy = ringCy - ringR * 0.44;
  const miniR = size * 0.022 * safeZoneScale;

  const sparkPath = [
    `M ${sparkCx} ${sparkCy - sparkOuter}`,
    `Q ${sparkCx} ${sparkCy} ${sparkCx + sparkOuter} ${sparkCy}`,
    `Q ${sparkCx} ${sparkCy} ${sparkCx} ${sparkCy + sparkOuter}`,
    `Q ${sparkCx} ${sparkCy} ${sparkCx - sparkOuter} ${sparkCy}`,
    `Q ${sparkCx} ${sparkCy} ${sparkCx} ${sparkCy - sparkOuter}`,
    'Z',
  ].join(' ');

  // Crisp inner spark core
  const coreOuter = sparkOuter * 0.48;
  const corePath = [
    `M ${sparkCx} ${sparkCy - coreOuter}`,
    `Q ${sparkCx} ${sparkCy} ${sparkCx + coreOuter} ${sparkCy}`,
    `Q ${sparkCx} ${sparkCy} ${sparkCx} ${sparkCy + coreOuter}`,
    `Q ${sparkCx} ${sparkCy} ${sparkCx - coreOuter} ${sparkCy}`,
    `Q ${sparkCx} ${sparkCy} ${sparkCx} ${sparkCy - coreOuter}`,
    'Z',
  ].join(' ');

  // Subtle decorative inner diamond helper for sharper star silhouette
  const starDiag = sparkInner;

  return `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <linearGradient id="${idPrefix}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#162032" />
      <stop offset="50%" stop-color="#111827" />
      <stop offset="100%" stop-color="#0B111E" />
    </linearGradient>

    <radialGradient id="${idPrefix}-glow" cx="72%" cy="28%" r="68%">
      <stop offset="0%" stop-color="#10B981" stop-opacity="0.32" />
      <stop offset="45%" stop-color="#059669" stop-opacity="0.10" />
      <stop offset="100%" stop-color="#111827" stop-opacity="0" />
    </radialGradient>

    <radialGradient id="${idPrefix}-tail-glow" cx="72%" cy="74%" r="48%">
      <stop offset="0%" stop-color="#10B981" stop-opacity="0.28" />
      <stop offset="100%" stop-color="#111827" stop-opacity="0" />
    </radialGradient>

    <linearGradient id="${idPrefix}-rim" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#34D399" stop-opacity="0.36" />
      <stop offset="45%" stop-color="#FFFFFF" stop-opacity="0.10" />
      <stop offset="100%" stop-color="#10B981" stop-opacity="0.22" />
    </linearGradient>

    <linearGradient id="${idPrefix}-ring" x1="15%" y1="10%" x2="85%" y2="90%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="65%" stop-color="#F1F5F9" />
      <stop offset="100%" stop-color="#CBD5E1" />
    </linearGradient>

    <linearGradient id="${idPrefix}-emerald" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#6EE7B7" />
      <stop offset="45%" stop-color="#10B981" />
      <stop offset="100%" stop-color="#059669" />
    </linearGradient>

    <filter id="${idPrefix}-spark-blur" x="-80%" y="-80%" width="260%" height="260%">
      <feGaussianBlur stdDeviation="${(size * 0.024).toFixed(2)}" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>

    <filter id="${idPrefix}-soft-shadow" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="${(size * 0.015).toFixed(2)}" stdDeviation="${(size * 0.022).toFixed(2)}" flood-color="#000000" flood-opacity="0.45" />
    </filter>

    <clipPath id="${idPrefix}-tile-clip">
      <rect x="0" y="0" width="${size}" height="${size}" rx="${radius}" ry="${radius}" />
    </clipPath>
  </defs>

  <g clip-path="url(#${idPrefix}-tile-clip)">
    <!-- Base Obsidian Tile -->
    <rect x="0" y="0" width="${size}" height="${size}" fill="url(#${idPrefix}-bg)" />
    <!-- Ambient Emerald Illumination -->
    <rect x="0" y="0" width="${size}" height="${size}" fill="url(#${idPrefix}-glow)" />
    <rect x="0" y="0" width="${size}" height="${size}" fill="url(#${idPrefix}-tail-glow)" />

    <!-- Subtle Geometric Orbit Ring -->
    <circle
      cx="${cxOffset.toFixed(2)}"
      cy="${ringCy.toFixed(2)}"
      r="${(ringR * 1.48).toFixed(2)}"
      fill="none"
      stroke="#10B981"
      stroke-opacity="0.11"
      stroke-width="${Math.max(1, size * 0.004).toFixed(2)}"
    />

    ${
      rounded
        ? `<rect
            x="${borderInset}"
            y="${borderInset}"
            width="${size - borderInset * 2}"
            height="${size - borderInset * 2}"
            rx="${Math.max(0, radius - borderInset)}"
            ry="${Math.max(0, radius - borderInset)}"
            fill="none"
            stroke="url(#${idPrefix}-rim)"
            stroke-width="${Math.max(1.5, size * 0.012).toFixed(2)}"
          />`
        : ''
    }

    <!-- Geometric Q Monogram -->
    <g filter="url(#${idPrefix}-soft-shadow)">
      <!-- Main Q Circle -->
      <circle
        cx="${cxOffset.toFixed(2)}"
        cy="${ringCy.toFixed(2)}"
        r="${ringR.toFixed(2)}"
        fill="none"
        stroke="url(#${idPrefix}-ring)"
        stroke-width="${ringStroke.toFixed(2)}"
      />

      <!-- Clean Obsidian Notch Behind Emerald Tail for Precision Overlap -->
      <line
        x1="${(tailStartX - size * 0.01).toFixed(2)}"
        y1="${(tailStartY - size * 0.01).toFixed(2)}"
        x2="${tailEndX.toFixed(2)}"
        y2="${tailEndY.toFixed(2)}"
        stroke="#111827"
        stroke-width="${(tailStroke * 1.52).toFixed(2)}"
        stroke-linecap="round"
      />

      <!-- Vibrant Emerald Q Tail -->
      <line
        x1="${tailStartX.toFixed(2)}"
        y1="${tailStartY.toFixed(2)}"
        x2="${tailEndX.toFixed(2)}"
        y2="${tailEndY.toFixed(2)}"
        stroke="url(#${idPrefix}-emerald)"
        stroke-width="${tailStroke.toFixed(2)}"
        stroke-linecap="round"
      />
    </g>

    <!-- Glowing Emerald Qone 4-Point Spark -->
    <g filter="url(#${idPrefix}-spark-blur)">
      <path d="${sparkPath}" fill="url(#${idPrefix}-emerald)" />
      <polygon
        points="${sparkCx},${sparkCy - starDiag} ${sparkCx + starDiag},${sparkCy} ${sparkCx},${sparkCy + starDiag} ${sparkCx - starDiag},${sparkCy}"
        fill="#A7F3D0"
        opacity="0.85"
      />
      <path d="${corePath}" fill="#ECFDF5" />
    </g>

    <!-- Accent Micro Spark -->
    <circle cx="${miniCx.toFixed(2)}" cy="${miniCy.toFixed(2)}" r="${miniR.toFixed(2)}" fill="#6EE7B7" opacity="0.9" />
  </g>
</svg>`;
}

function buildFeatureGraphicHtml() {
  const emblemSvg = buildQoneIconSvg({
    size: 210,
    rounded: true,
    safeZoneScale: 0.96,
    idPrefix: 'feat',
  });

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1024px;
    height: 500px;
    overflow: hidden;
    font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, 'Inter', Roboto, 'Helvetica Neue', Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
    background: #0B1120;
    color: #FFFFFF;
  }

  .canvas {
    position: relative;
    width: 1024px;
    height: 500px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 52px 64px;
    background:
      radial-gradient(circle at 82% 24%, rgba(16, 185, 129, 0.34) 0%, rgba(5, 150, 105, 0.12) 34%, transparent 64%),
      radial-gradient(circle at 18% 92%, rgba(16, 185, 129, 0.16) 0%, transparent 50%),
      linear-gradient(122deg, #090E1A 0%, #111827 52%, #063729 100%);
    overflow: hidden;
  }

  /* Subtle architectural grid */
  .grid {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(255, 255, 255, 0.032) 1px, transparent 1px),
      linear-gradient(90deg, rgba(255, 255, 255, 0.032) 1px, transparent 1px);
    background-size: 40px 40px;
    mask-image: linear-gradient(135deg, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.25) 100%);
    pointer-events: none;
  }

  /* Top fine emerald highlight line */
  .top-beam {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 3px;
    background: linear-gradient(90deg, transparent 0%, #10B981 35%, #6EE7B7 68%, transparent 100%);
    opacity: 0.7;
  }

  .left {
    position: relative;
    z-index: 2;
    max-width: 635px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    width: fit-content;
    padding: 7px 14px;
    border-radius: 999px;
    background: rgba(16, 185, 129, 0.12);
    border: 1px solid rgba(52, 211, 153, 0.34);
    font-size: 12.5px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #A7F3D0;
  }

  .eyebrow-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: #10B981;
    box-shadow: 0 0 12px #34D399;
  }

  h1 {
    font-size: 46px;
    line-height: 1.12;
    font-weight: 800;
    letter-spacing: -0.028em;
    color: #FFFFFF;
  }

  h1 .accent {
    color: #34D399;
  }

  .subtitle {
    font-size: 15.8px;
    line-height: 1.5;
    font-weight: 500;
    color: #D1D5DB;
    letter-spacing: -0.008em;
    white-space: nowrap;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 4px;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 8px 14px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.12);
    font-size: 13px;
    font-weight: 600;
    color: #F3F4F6;
  }

  .chip-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: #34D399;
  }

  .right {
    position: relative;
    z-index: 2;
    width: 278px;
    height: 360px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
  }

  .halo {
    position: absolute;
    width: 290px;
    height: 290px;
    border-radius: 999px;
    border: 1px solid rgba(52, 211, 153, 0.22);
    background: radial-gradient(circle, rgba(16, 185, 129, 0.22) 0%, transparent 70%);
  }

  .halo-outer {
    position: absolute;
    width: 348px;
    height: 348px;
    border-radius: 999px;
    border: 1px dashed rgba(110, 231, 183, 0.14);
  }

  .emblem-wrap {
    position: relative;
    width: 210px;
    height: 210px;
    border-radius: 48px;
    box-shadow:
      0 26px 60px rgba(0, 0, 0, 0.65),
      0 0 42px rgba(16, 185, 129, 0.25);
  }

  .badge-float {
    position: relative;
    margin-top: 22px;
    padding: 7px 14px;
    border-radius: 999px;
    background: rgba(17, 24, 39, 0.88);
    border: 1px solid rgba(52, 211, 153, 0.35);
    font-size: 12px;
    font-weight: 600;
    color: #ECFDF5;
    letter-spacing: 0.02em;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="grid"></div>
    <div class="top-beam"></div>

    <div class="left">
      <div class="eyebrow">
        <span class="eyebrow-dot"></span>
        <span>QuantumWeave AI · Private Executive Assistant</span>
      </div>

      <h1>Qone — Your Executive AI<br />on <span class="accent">WhatsApp</span></h1>

      <p class="subtitle">
        70+ Tools · Approval-First · Commitments · Live Cloud Browser · Google Workspace
      </p>

      <div class="chips">
        <span class="chip"><span class="chip-dot"></span>AES-256 Origin-Locked Vault</span>
        <span class="chip"><span class="chip-dot"></span>Voice Notes EN / HI / KN</span>
        <span class="chip"><span class="chip-dot"></span>Zero Promo Noise</span>
      </div>
    </div>

    <div class="right">
      <div class="halo-outer"></div>
      <div class="halo"></div>
      <div class="emblem-wrap">${emblemSvg}</div>
      <div class="badge-float">Isolated Container · Approval-First</div>
    </div>
  </div>
</body>
</html>`;
}

function wrapSvgHtml(svg, transparent = false) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    overflow: hidden;
    background: ${transparent ? 'transparent' : '#111827'};
  }
  svg { display: block; }
</style>
</head>
<body>${svg}</body>
</html>`;
}

function verifyPng(filePath, expectedWidth, expectedHeight) {
  const buf = fs.readFileSync(filePath);
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error(`Invalid PNG header in ${filePath}`);
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width !== expectedWidth || height !== expectedHeight) {
    throw new Error(
      `Dimension mismatch for ${filePath}: got ${width}x${height}, expected ${expectedWidth}x${expectedHeight}`
    );
  }
  return { width, height, bytes: buf.length };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    throw new Error(
      'No Chromium/Chrome/Edge executable found. Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH or install Chromium.'
    );
  }

  console.log(`Using browser: ${executablePath}`);
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu'],
  });

  try {
    const targets = [
      {
        name: 'icon-192.png',
        width: 192,
        height: 192,
        omitBackground: true,
        html: wrapSvgHtml(
          buildQoneIconSvg({ size: 192, rounded: true, safeZoneScale: 0.96, idPrefix: 'i192' }),
          true
        ),
      },
      {
        name: 'icon-512.png',
        width: 512,
        height: 512,
        omitBackground: false,
        html: wrapSvgHtml(
          buildQoneIconSvg({ size: 512, rounded: false, safeZoneScale: 0.92, idPrefix: 'i512' }),
          false
        ),
      },
      {
        name: 'maskable-512.png',
        width: 512,
        height: 512,
        omitBackground: false,
        html: wrapSvgHtml(
          buildQoneIconSvg({ size: 512, rounded: false, safeZoneScale: 0.72, idPrefix: 'mask' }),
          false
        ),
      },
      {
        name: 'play-store-feature-1024x500.png',
        width: 1024,
        height: 500,
        omitBackground: false,
        html: buildFeatureGraphicHtml(),
      },
    ];

    for (const target of targets) {
      const context = await browser.newContext({
        viewport: { width: target.width, height: target.height },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      await page.setContent(target.html, { waitUntil: 'load' });
      const outPath = path.join(OUT_DIR, target.name);
      await page.screenshot({
        path: outPath,
        type: 'png',
        omitBackground: target.omitBackground,
      });
      await context.close();

      const info = verifyPng(outPath, target.width, target.height);
      console.log(`Generated ${outPath} (${info.width}x${info.height}, ${info.bytes} bytes)`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('Brand icon generation failed:', err);
  process.exit(1);
});
