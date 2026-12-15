import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';

const execFileAsync = promisify(execFile);

const PORT = 3011;
const APP_PORT = process.env.PORT || 8080;
const APP_BASE_URL = `http://127.0.0.1:${APP_PORT}`;
const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const PROFILE_DIR = path.join(DATA_DIR, 'wa-chrome-profile');
const STATE_PATH = path.join(DATA_DIR, 'quantumclaw-state.json');
const WA_URL = 'https://web.whatsapp.com';
const SYNC_MAX_WAIT_MS = 10 * 60 * 1000; // Never interrupt WA chat sync for up to 10 minutes
const STARTED_AT = Date.now();

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';

/** @type {import('playwright-core').BrowserContext | null} */
let context = null;
/** @type {import('playwright-core').Page | null} */
let page = null;
let launching = false;
let resetting = false;

let waLoggedIn = false;
let waState = 'booting'; // booting | qr_ready | syncing | logged_in | error | offline
let syncStartedAt = null;
let lastSyncAt = null;
let lastActivityAt = null;
let lastError = null;
let qrCapturedAt = null;

const stats = {
  messagesHandled: 0,
  voiceNotesTranscribed: 0,
  approvalsResolved: 0,
  chatsSynced: 0,
  briefingsSent: 0,
  watchdogRecoveries: 0,
};

let deepSyncRunning = false;
let syncProgress = {
  syncing: false,
  done: 0,
  total: 0,
  currentChat: '',
  totalMessagesExtracted: 0,
  startedAt: null,
  finishedAt: null,
};

// Track processed inbound message keys so we never reply twice
const processedMsgKeys = new Set();
const MAX_PROCESSED_KEYS = 2000;
let initialMessageSeedDone = false;

// Serialize Playwright page actions so background loops & HTTP requests never collide
let pageQueue = Promise.resolve();
function withPageLock(label, fn) {
  const run = pageQueue.then(async () => {
    try {
      return await fn();
    } catch (err) {
      log(`Lock task [${label}] error: ${err?.message || err}`);
      throw err;
    }
  });
  pageQueue = run.catch(() => {});
  return run;
}

function log(msg) {
  const ts = new Date().toISOString();
  console.log(`[wa-claw-worker ${ts}] ${msg}`);
}

function rememberMsgKey(key) {
  processedMsgKeys.add(key);
  if (processedMsgKeys.size > MAX_PROCESSED_KEYS) {
    const first = processedMsgKeys.values().next().value;
    if (first) processedMsgKeys.delete(first);
  }
}

function normalizePhone(input) {
  return String(input || '').replace(/[^\d]/g, '');
}

function phonesMatch(a, b) {
  const na = normalizePhone(a);
  const nb = normalizePhone(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 10 && nb.length >= 10) {
    return na.slice(-10) === nb.slice(-10);
  }
  return false;
}

function getIstClock(date = new Date()) {
  const istMs = date.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const min = String(ist.getUTCMinutes()).padStart(2, '0');
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    timeStr: `${hh}:${min}`,
    day: days[ist.getUTCDay()],
    iso: ist.toISOString(),
  };
}

function readWorkspaceLocal() {
  try {
    if (fs.existsSync(STATE_PATH)) {
      return JSON.parse(fs.readFileSync(STATE_PATH, 'utf-8'));
    }
  } catch (err) {
    log(`Failed reading local workspace: ${err?.message || err}`);
  }
  return null;
}

function writeWorkspaceLocal(ws) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    ws.updatedAt = new Date().toISOString();
    fs.writeFileSync(STATE_PATH, JSON.stringify(ws, null, 2), 'utf-8');
  } catch (err) {
    log(`Failed writing local workspace: ${err?.message || err}`);
  }
}

async function fetchJson(url, options = {}, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

function resolveChromiumPath() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore
    }
  }
  return undefined;
}

function clearStaleChromiumLocks(dir) {
  const lockNames = [
    'SingletonLock',
    'SingletonCookie',
    'SingletonSocket',
    'DevToolsActivePort',
    'lockfile',
    path.join('Default', 'LOCK'),
  ];
  for (const name of lockNames) {
    const target = path.join(dir, name);
    try {
      if (fs.existsSync(target) || fs.lstatSync(target)) {
        fs.rmSync(target, { force: true });
        log(`Cleared stale lockfile: ${name}`);
      }
    } catch {
      // file does not exist
    }
  }
}

async function ensureBrowser({ forceNavigate = false } = {}) {
  if (resetting) return null;
  if (page && !page.isClosed() && context) {
    if (forceNavigate) {
      const url = page.url();
      if (!url.startsWith(WA_URL)) {
        await page.goto(WA_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
      }
    }
    return page;
  }

  if (launching) {
    // Wait briefly for in-flight launch
    for (let i = 0; i < 30 && launching; i++) {
      await new Promise((r) => setTimeout(r, 500));
    }
    return page && !page.isClosed() ? page : null;
  }

  launching = true;
  try {
    fs.mkdirSync(PROFILE_DIR, { recursive: true });
    clearStaleChromiumLocks(PROFILE_DIR);

    const executablePath = resolveChromiumPath();
    const headless = process.env.WA_HEADLESS !== 'false';
    log(`Launching persistent Chromium (headless=${headless}, exe=${executablePath || 'playwright-default'})`);

    context = await chromium.launchPersistentContext(PROFILE_DIR, {
      executablePath,
      headless,
      userAgent: DESKTOP_UA,
      viewport: { width: 1280, height: 860 },
      locale: 'en-US',
      timezoneId: 'Asia/Kolkata',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-blink-features=AutomationControlled',
        '--window-size=1280,860',
      ],
    });

    const pages = context.pages();
    page = pages.length > 0 ? pages[0] : await context.newPage();

    page.on('close', () => {
      log('WhatsApp page closed.');
      waLoggedIn = false;
      waState = 'offline';
    });

    context.on('close', () => {
      log('Chromium context closed.');
      context = null;
      page = null;
      waLoggedIn = false;
      waState = 'offline';
    });

    waState = 'booting';
    lastError = null;
    await page.goto(WA_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    lastActivityAt = new Date().toISOString();
    log('Navigated to WhatsApp Web.');
    return page;
  } catch (err) {
    lastError = err?.message || String(err);
    waState = 'error';
    log(`Browser launch failed: ${lastError}`);
    return null;
  } finally {
    launching = false;
  }
}

async function resetSession() {
  resetting = true;
  try {
    log('Resetting WhatsApp session and wiping profile cache...');
    waLoggedIn = false;
    waState = 'booting';
    syncStartedAt = null;
    initialMessageSeedDone = false;
    processedMsgKeys.clear();

    if (context) {
      try {
        await context.close();
      } catch {
        // ignore close errors
      }
      context = null;
      page = null;
    }

    await new Promise((r) => setTimeout(r, 800));
    try {
      fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
    } catch (err) {
      log(`Warning removing profile dir: ${err?.message || err}`);
    }
    fs.mkdirSync(PROFILE_DIR, { recursive: true });
  } finally {
    resetting = false;
  }

  await ensureBrowser({ forceNavigate: true });
  return { ok: true, reset: true, waState };
}

async function inspectWhatsAppState(p) {
  return p.evaluate(() => {
    const bodyText = (document.body?.innerText || '').trim();
    const lower = bodyText.toLowerCase();

    const hasPaneSide = Boolean(document.querySelector('#pane-side'));
    const hasChatSearch = Boolean(
      document.querySelector('[data-testid="chat-list-search"]') ||
        document.querySelector('div[contenteditable="true"][data-tab="3"]')
    );
    const hasQrCanvas = Boolean(
      document.querySelector('canvas[aria-label*="Scan" i]') ||
        document.querySelector('[data-testid="qrcode"] canvas') ||
        document.querySelector('[data-ref] canvas')
    );

    const isSyncing =
      !hasPaneSide &&
      !hasChatSearch &&
      !hasQrCanvas &&
      (lower.includes('loading your chats') ||
        lower.includes('organizing messages') ||
        lower.includes('downloading recent messages') ||
        lower.includes('logging in') ||
        lower.includes('connecting'));

    const buttons = Array.from(document.querySelectorAll('button, [role="button"]'));
    let useHereFound = false;
    let reloadFound = false;
    let qrReloadFound = false;
    let dismissModalText = '';

    for (const btn of buttons) {
      const txt = (btn.innerText || btn.getAttribute('aria-label') || '').trim().toLowerCase();
      if (!txt) continue;
      if (txt === 'use here') useHereFound = true;
      if (txt === 'reload' || txt === 'retry' || txt === 'retry now') reloadFound = true;
      if (txt.includes('reload qr') || txt.includes('click to reload')) qrReloadFound = true;
      if (
        (hasPaneSide || hasChatSearch) &&
        !dismissModalText &&
        (txt === 'continue' || txt === 'got it' || txt === 'ok' || txt === 'not now')
      ) {
        // Confirm it sits inside a modal/dialog overlay so we never click normal chat UI
        if (btn.closest('[role="dialog"], [data-animate-modal-popup="true"]')) {
          dismissModalText = (btn.innerText || '').trim() || 'Continue';
        }
      }
    }

    return {
      hasPaneSide,
      hasChatSearch,
      hasQrCanvas,
      isSyncing,
      useHereFound,
      reloadFound,
      qrReloadFound,
      dismissModalText,
      url: location.href,
    };
  });
}

async function runWatchdogTick() {
  if (resetting || launching) return;
  await withPageLock('watchdog', async () => {
    const p = await ensureBrowser();
    if (!p) return;

    const info = await inspectWhatsAppState(p);

    if (info.useHereFound) {
      log('Watchdog: detected "Use Here" prompt — clicking to reclaim session.');
      await p
        .locator('button:has-text("Use Here"), [role="button"]:has-text("Use Here")')
        .first()
        .click({ timeout: 5000 })
        .catch(() => {});
      stats.watchdogRecoveries++;
      lastActivityAt = new Date().toISOString();
      return;
    }

    if (info.dismissModalText) {
      log(`Watchdog: dismissing WhatsApp Web popup ("${info.dismissModalText}").`);
      await p
        .locator(
          `[role="dialog"] button:has-text("${info.dismissModalText}"), [data-animate-modal-popup="true"] button:has-text("${info.dismissModalText}"), [role="dialog"] [role="button"]:has-text("${info.dismissModalText}")`
        )
        .first()
        .click({ timeout: 5000 })
        .catch(() => {});
    }

    // If the chat list or search bar is already rendered, WhatsApp Web is logged in!
    if (info.hasPaneSide || info.hasChatSearch) {
      syncStartedAt = null;
      if (!waLoggedIn) {
        log('Watchdog: WhatsApp Web is logged in and ready.');
      }
      waLoggedIn = true;
      waState = 'logged_in';
      lastError = null;
      return;
    }

    // NEVER interrupt WhatsApp's "Loading your chats" / "Organizing messages" sync for up to 10 minutes
    if (info.isSyncing) {
      if (!syncStartedAt) {
        syncStartedAt = Date.now();
        log('Watchdog: WhatsApp is syncing chats/messages — waiting patiently (up to 10 min).');
      }
      waState = 'syncing';
      waLoggedIn = false;
      const elapsed = Date.now() - syncStartedAt;
      if (elapsed > SYNC_MAX_WAIT_MS) {
        log('Watchdog: sync exceeded 10 minutes — reloading WhatsApp Web once.');
        syncStartedAt = null;
        stats.watchdogRecoveries++;
        await p.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      }
      return;
    }

    syncStartedAt = null;

    if (info.qrReloadFound) {
      log('Watchdog: QR expired — clicking reload QR.');
      await p
        .locator('button:has-text("Reload"), [role="button"]:has-text("reload")')
        .first()
        .click({ timeout: 5000 })
        .catch(() => {});
      waLoggedIn = false;
      waState = 'qr_ready';
      stats.watchdogRecoveries++;
      return;
    }

    if (info.hasQrCanvas) {
      waLoggedIn = false;
      waState = 'qr_ready';
      return;
    }

    if (info.reloadFound) {
      log('Watchdog: detected "Reload" / "Retry" button — clicking to recover.');
      await p
        .locator('button:has-text("Reload"), button:has-text("Retry")')
        .first()
        .click({ timeout: 5000 })
        .catch(() => {});
      stats.watchdogRecoveries++;
      return;
    }

    waLoggedIn = false;
    waState = 'booting';
  }).catch(() => {});
}

async function captureQrScreenshot() {
  return withPageLock('qr-screenshot', async () => {
    const p = await ensureBrowser();
    if (!p) throw new Error('Browser not available');
    // Crop directly onto the WhatsApp QR canvas/container so it fills the card crisply for instant phone scanning
    const qrEl =
      (await p.$('div[data-ref] canvas')) ||
      (await p.$('canvas[aria-label*="Scan" i]')) ||
      (await p.$('div[data-ref]')) ||
      (await p.$('canvas'));
    let buf;
    if (qrEl) {
      const box = await qrEl.boundingBox().catch(() => null);
      if (box && box.width >= 120 && box.height >= 120) {
        const pad = 16;
        buf = await p.screenshot({
          type: 'png',
          clip: {
            x: Math.max(0, box.x - pad),
            y: Math.max(0, box.y - pad),
            width: box.width + pad * 2,
            height: box.height + pad * 2,
          },
        });
      }
    }
    if (!buf) {
      buf = await p.screenshot({ type: 'png', fullPage: false });
    }
    qrCapturedAt = new Date().toISOString();
    return buf;
  });
}

async function sendDirectMessage(phone, message) {
  const cleanPhone = normalizePhone(phone);
  const text = String(message || '').trim();
  if (!cleanPhone) throw new Error('Valid phone number is required');
  if (!text) throw new Error('Message text is required');

  return withPageLock(`send-direct:${cleanPhone}`, async () => {
    const p = await ensureBrowser();
    if (!p) throw new Error('Browser not available');
    if (!waLoggedIn) {
      const state = await inspectWhatsAppState(p);
      if (!state.hasPaneSide && !state.hasChatSearch) {
        throw new Error('WhatsApp Web is not logged in yet');
      }
      waLoggedIn = true;
      waState = 'logged_in';
    }

    const sendUrl = `${WA_URL}/send?phone=${cleanPhone}&text=${encodeURIComponent(text)}`;
    await p.goto(sendUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });

    // Wait for compose box or invalid phone popup
    const composeSelector =
      'footer div[contenteditable="true"][role="textbox"], div[contenteditable="true"][data-tab="10"]';
    const sendBtnSelector = 'button[aria-label="Send"], span[data-icon="send"], button[data-testid="compose-btn-send"]';

    await p.waitForSelector(composeSelector, { timeout: 25000 });
    await p.waitForTimeout(600);

    const sendBtn = p.locator(sendBtnSelector).first();
    if (await sendBtn.isVisible().catch(() => false)) {
      await sendBtn.click({ timeout: 5000 });
    } else {
      const box = p.locator(composeSelector).first();
      await box.focus();
      await p.keyboard.press('Enter');
    }

    await p.waitForTimeout(1000);
    lastActivityAt = new Date().toISOString();
    log(`Sent WhatsApp message to ${cleanPhone} (${text.length} chars).`);
    return { ok: true, phone: cleanPhone, sentAt: lastActivityAt };
  });
}

async function sendReplyInCurrentChat(p, replyText) {
  const text = String(replyText || '').trim();
  if (!text) return false;

  const composeSelector =
    'footer div[contenteditable="true"][role="textbox"], div[contenteditable="true"][data-tab="10"]';
  const box = p.locator(composeSelector).first();
  if (!(await box.isVisible().catch(() => false))) return false;

  await box.click();
  // Insert multi-line text using Shift+Enter for newlines
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]) {
      await p.keyboard.insertText(lines[i]);
    }
    if (i < lines.length - 1) {
      await p.keyboard.press('Shift+Enter');
    }
  }
  await p.keyboard.press('Enter');
  await p.waitForTimeout(600);
  lastActivityAt = new Date().toISOString();
  return true;
}

async function transcribeVoiceNoteWithSarvam(audioBase64, mimeType, sarvamApiKey) {
  if (!sarvamApiKey || !audioBase64) return null;
  const rawBuffer = Buffer.from(audioBase64, 'base64');
  if (rawBuffer.length < 100) return null;

  let uploadBuffer = rawBuffer;
  let uploadName = 'voice-note.ogg';
  let uploadMime = mimeType || 'audio/ogg';

  // Convert ogg/opus to wav via ffmpeg if available for maximum Sarvam compatibility
  const tmpIn = path.join(DATA_DIR, `vn-${Date.now()}.ogg`);
  const tmpOut = path.join(DATA_DIR, `vn-${Date.now()}.wav`);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(tmpIn, rawBuffer);
    await execFileAsync('ffmpeg', ['-y', '-i', tmpIn, '-ar', '16000', '-ac', '1', tmpOut], {
      timeout: 15000,
    });
    if (fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 100) {
      uploadBuffer = fs.readFileSync(tmpOut);
      uploadName = 'voice-note.wav';
      uploadMime = 'audio/wav';
    }
  } catch {
    // ffmpeg unavailable or failed; fall back to sending original audio bytes
  } finally {
    try {
      if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn);
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch {
      // ignore cleanup errors
    }
  }

  const form = new FormData();
  form.append('file', new Blob([uploadBuffer], { type: uploadMime }), uploadName);
  form.append('model', 'saaras:v3');
  form.append('language_code', 'unknown');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch('https://api.sarvam.ai/speech-to-text', {
      method: 'POST',
      headers: {
        'api-subscription-key': sarvamApiKey,
      },
      body: form,
      signal: controller.signal,
    });
    if (!res.ok) {
      log(`Sarvam saaras:v3 STT HTTP ${res.status}`);
      return null;
    }
    const json = await res.json();
    const transcript = (json?.transcript || json?.text || '').trim();
    if (transcript) {
      stats.voiceNotesTranscribed++;
      log(`Transcribed voice note via Sarvam saaras:v3 (${transcript.length} chars).`);
    }
    return transcript || null;
  } catch (err) {
    log(`Sarvam STT error: ${err?.message || err}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function extractLatestVoiceAudioFromOpenChat(p) {
  return p.evaluate(async () => {
    const audios = Array.from(document.querySelectorAll('#main audio'));
    if (audios.length === 0) return null;
    const lastAudio = audios[audios.length - 1];
    const src = lastAudio.src || lastAudio.currentSrc;
    if (!src) return null;
    try {
      const resp = await fetch(src);
      const blob = await resp.blob();
      const buf = await blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      return {
        base64: btoa(binary),
        mimeType: blob.type || 'audio/ogg',
      };
    } catch {
      return null;
    }
  });
}

function isApprovalConfirmation(text) {
  const clean = String(text || '').trim().toLowerCase();
  return (
    clean === '👍' ||
    clean === '👍🏻' ||
    clean === '👍🏼' ||
    clean === '👍🏽' ||
    clean === '👍🏾' ||
    clean === '👍🏿' ||
    clean === 'send' ||
    clean === 'approve' ||
    clean === 'approved' ||
    clean === 'yes send'
  );
}

async function handlePendingApprovalReply(ws) {
  const pending = (ws?.approvals || []).find((a) => a.status === 'pending');
  if (!pending) return null;

  const res = await fetchJson(`${APP_BASE_URL}/api/workspace`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'resolve_approval',
      id: pending.id,
      decision: 'approve',
    }),
  });

  if (res.ok) {
    stats.approvalsResolved++;
    return `Approved and queued/sent draft to ${pending.targetName || pending.targetPhone}: "${pending.message.slice(0, 120)}"`;
  }
  return `Could not resolve approval ${pending.id}: ${res.data?.error || res.status}`;
}

async function readOpenChatMessages(p) {
  return p.evaluate(() => {
    const headerTitle =
      document.querySelector('#main header span[title]')?.getAttribute('title') ||
      document.querySelector('#main header [data-testid="conversation-info-header-chat-title"]')?.textContent ||
      '';
    const rows = Array.from(document.querySelectorAll('#main div[data-id]')).slice(-10);
    const mainRect = document.querySelector('#main')?.getBoundingClientRect();
    const messages = rows.map((row) => {
      const dataId = row.getAttribute('data-id') || '';
      const hasOutClass =
        row.classList.contains('message-out') ||
        Boolean(row.querySelector('.message-out')) ||
        Boolean(row.closest('.message-out'));
      const hasInClass =
        row.classList.contains('message-in') ||
        Boolean(row.querySelector('.message-in')) ||
        Boolean(row.closest('.message-in'));
      const hasOutIcon = Boolean(
        row.querySelector(
          '[data-icon="msg-dblcheck"], [data-icon="msg-check"], [data-icon="msg-time"], [data-icon="status-dblcheck"], [data-icon="status-check"], [data-icon="tail-out"], [aria-label*="Read" i], [aria-label*="Delivered" i], [aria-label*="Sent" i]'
        )
      );
      let isRightAligned = false;
      if (!hasOutClass && !hasInClass && mainRect && mainRect.width > 100) {
        const bubble =
          row.querySelector('.copyable-text')?.closest('div') ||
          row.querySelector('span.selectable-text')?.closest('div') ||
          row.firstElementChild;
        if (bubble) {
          const r = bubble.getBoundingClientRect();
          if (r.width > 10 && r.width < mainRect.width * 0.85) {
            const leftGap = r.left - mainRect.left;
            const rightGap = mainRect.right - r.right;
            isRightAligned = leftGap > rightGap + 24;
          }
        }
      }
      const isOutbound = dataId.startsWith('true_') || hasOutClass || (!hasInClass && (hasOutIcon || isRightAligned));
      const textEl = row.querySelector('span.selectable-text, [data-testid="msg-text"]');
      const body = (textEl?.textContent || '').trim();
      const hasAudio = Boolean(
        row.querySelector('audio, [data-icon="audio-play"], [data-testid="audio-play"], [aria-label*="Voice message" i]')
      );
      const timeEl = row.querySelector('[data-pre-plain-text]');
      const prePlain = timeEl?.getAttribute('data-pre-plain-text') || '';
      return {
        id: dataId || `${prePlain}:${body.slice(0, 32)}`,
        direction: isOutbound ? 'outbound' : 'inbound',
        body,
        hasAudio,
        prePlain,
      };
    });
    return { headerTitle: headerTitle.trim(), messages };
  });
}

async function pollAuthorizedMessagesTick() {
  if (!waLoggedIn || resetting || launching) return;

  await withPageLock('poll-messages', async () => {
    const p = page;
    if (!p || p.isClosed()) return;

    const ws = readWorkspaceLocal();
    const settings = ws?.settings || {};
    const ownerPhone = normalizePhone(settings.ownerPhone || '');
    const ownerName = (settings.ownerName || '').toLowerCase();
    const commandPrefix = (settings.commandPrefix || '/qclaw').trim();
    const sarvamKey = process.env.SARVAM_API_KEY || settings.sarvamApiKey || '';

    const authorizedList = Array.isArray(settings.authorizedPhones) ? settings.authorizedPhones : [];
    const authorizedNames = new Set(
      [ownerName, 'you', ...authorizedList.map((a) => String(a.name || '').toLowerCase())].filter(Boolean)
    );
    const authorizedPhones = new Set(
      [ownerPhone, ...authorizedList.map((a) => normalizePhone(a.phone))].filter(Boolean)
    );

    // 1. Inspect sidebar for unread chats from authorized owner/team or self-chat
    const candidates = await p.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#pane-side [role="listitem"], #pane-side [data-testid="cell-frame-container"]'));
      return items.slice(0, 18).map((el, idx) => {
        const titleEl = el.querySelector('span[title]');
        const title = (titleEl?.getAttribute('title') || titleEl?.textContent || '').trim();
        const unreadEl = el.querySelector('[aria-label*="unread" i], [data-testid="icon-unread-count"]');
        const isUnread = Boolean(unreadEl);
        const previewEl = el.querySelector('span[dir="ltr"], span[dir="auto"]');
        const preview = (previewEl?.textContent || '').trim();
        return { idx, title, isUnread, preview };
      });
    });

    const targetChat = candidates.find((c) => {
      const lowerTitle = c.title.toLowerCase();
      const digitsTitle = normalizePhone(c.title);
      const isSelf = lowerTitle.includes('(you)') || lowerTitle === 'you' || (ownerPhone && phonesMatch(digitsTitle, ownerPhone));
      const isAuthName = Array.from(authorizedNames).some((n) => n && lowerTitle.includes(n));
      const isAuthPhone = Array.from(authorizedPhones).some((ph) => ph && phonesMatch(digitsTitle, ph));
      const hasCommandPrefix = commandPrefix && c.preview.toLowerCase().startsWith(commandPrefix.toLowerCase());
      return c.isUnread && (isSelf || isAuthName || isAuthPhone || hasCommandPrefix);
    });

    if (targetChat) {
      const rowLocator = p
        .locator('#pane-side [role="listitem"], #pane-side [data-testid="cell-frame-container"]')
        .nth(targetChat.idx);
      await rowLocator.click({ timeout: 5000 }).catch(() => {});
      await p.waitForTimeout(500);
    }

    // 2. Check currently open chat (covers self-chat left open on screen as well)
    const openChat = await readOpenChatMessages(p);
    if (!openChat.headerTitle || openChat.messages.length === 0) return;

    const lowerHeader = openChat.headerTitle.toLowerCase();
    const headerDigits = normalizePhone(openChat.headerTitle);
    const isSelfChat =
      lowerHeader.includes('(you)') ||
      lowerHeader === 'you' ||
      (ownerPhone && phonesMatch(headerDigits, ownerPhone)) ||
      (ownerName && lowerHeader === ownerName);

    const isAuthorizedChat =
      isSelfChat ||
      Array.from(authorizedNames).some((n) => n && lowerHeader.includes(n)) ||
      Array.from(authorizedPhones).some((ph) => ph && phonesMatch(headerDigits, ph));

    // Seed existing messages on first tick so we never re-reply to historical messages
    if (!initialMessageSeedDone) {
      for (const m of openChat.messages) {
        rememberMsgKey(`${openChat.headerTitle}::${m.id}`);
      }
      initialMessageSeedDone = true;
      return;
    }

    const latest = openChat.messages[openChat.messages.length - 1];
    if (!latest) return;

    const msgKey = `${openChat.headerTitle}::${latest.id}`;
    if (processedMsgKeys.has(msgKey)) return;

    // In non-self chats, only respond to inbound messages; in self-chat, owner's own message is outbound
    if (!isSelfChat && latest.direction === 'outbound') {
      rememberMsgKey(msgKey);
      return;
    }

    // Avoid replying to our own QuantumClaw bot replies in self-chat
    if (latest.body.startsWith('⚡ QuantumClaw:') || latest.body.startsWith('[QuantumClaw]')) {
      rememberMsgKey(msgKey);
      return;
    }

    let messageText = latest.body;
    let isVoiceNote = false;

    // Handle Voice Notes (English / Hindi / Kannada via Sarvam saaras:v3)
    if (!messageText && latest.hasAudio && isAuthorizedChat && sarvamKey) {
      const audio = await extractLatestVoiceAudioFromOpenChat(p);
      if (audio?.base64) {
        const transcript = await transcribeVoiceNoteWithSarvam(audio.base64, audio.mimeType, sarvamKey);
        if (transcript) {
          messageText = transcript;
          isVoiceNote = true;
        }
      }
    }

    if (!messageText) return;

    const startsWithPrefix =
      commandPrefix && messageText.toLowerCase().startsWith(commandPrefix.toLowerCase());

    if (!isAuthorizedChat && !startsWithPrefix) {
      return;
    }

    rememberMsgKey(msgKey);

    // Quick Approval via 👍 / send / approve in Self-Chat
    if (isSelfChat && isApprovalConfirmation(messageText)) {
      const approvalMsg = await handlePendingApprovalReply(ws);
      if (approvalMsg) {
        await sendReplyInCurrentChat(p, `⚡ QuantumClaw: ${approvalMsg}`);
        return;
      }
    }

    const cleanPrompt = startsWithPrefix
      ? messageText.slice(commandPrefix.length).trim()
      : messageText.trim();
    if (!cleanPrompt) return;

    log(`Routing WhatsApp message from "${openChat.headerTitle}" to /api/agent...`);
    const agentRes = await fetchJson(`${APP_BASE_URL}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: cleanPrompt,
        senderName: openChat.headerTitle,
        senderPhone: headerDigits || ownerPhone,
        source: isSelfChat ? 'self_chat' : 'whatsapp',
        isVoiceNote,
      }),
    });

    const reply =
      agentRes.data?.reply ||
      agentRes.data?.message ||
      agentRes.data?.text ||
      (agentRes.ok ? '' : `Agent temporarily unavailable (${agentRes.status}).`);

    if (reply) {
      const formatted = isSelfChat ? `⚡ QuantumClaw: ${reply}` : reply;
      await sendReplyInCurrentChat(p, formatted);
      stats.messagesHandled++;
    }
  }).catch(() => {});
}

function parseDateLabelToDate(label) {
  const clean = String(label || '').trim();
  if (!clean) return null;
  const now = new Date();
  const lower = clean.toLowerCase();

  if (lower === 'today') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  }
  if (lower === 'yesterday') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12, 0, 0, 0);
  }

  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const dayIdx = weekdays.indexOf(lower);
  if (dayIdx >= 0) {
    const diff = (now.getDay() - dayIdx + 7) % 7 || 7;
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() - diff, 12, 0, 0, 0);
  }

  // DD/MM/YYYY or D/M/YY
  const slash = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slash) {
    let day = Number(slash[1]);
    let month = Number(slash[2]);
    let year = Number(slash[3]);
    if (year < 100) year += 2000;
    if (month > 12 && day <= 12) {
      const t = day;
      day = month;
      month = t;
    }
    const d = new Date(year, month - 1, day, 12, 0, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // "10 December 2026" or "December 10, 2026"
  const parsed = new Date(clean);
  if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 2015) {
    return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 12, 0, 0, 0);
  }
  return null;
}

function applyTimeStringToDate(baseDate, timeText) {
  const clean = String(timeText || '').trim();
  const match = clean.match(/(\d{1,2}):(\d{2})(?:\s*(am|pm))?/i);
  if (!match || !baseDate) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = (match[3] || '').toLowerCase();
  if (meridiem === 'pm' && hours < 12) hours += 12;
  if (meridiem === 'am' && hours === 12) hours = 0;
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate(), hours, minutes, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseSidebarTimeLabel(timeLabel) {
  const clean = String(timeLabel || '').trim();
  if (!clean) return null;
  // Time-only like "12:38" or "12:38 pm" -> today at that time
  if (/^\d{1,2}:\d{2}(?:\s*(?:am|pm))?$/i.test(clean)) {
    return applyTimeStringToDate(new Date(), clean);
  }
  const d = parseDateLabelToDate(clean);
  return d ? d.toISOString() : null;
}

function parsePrePlainTimestamp(prePlain) {
  if (!prePlain) return null;
  // Formats: "[12:40 pm, 15/12/2026] Sender: " or "[14:05, 15/12/2026] Sender: "
  const match = prePlain.match(/\[(\d{1,2}):(\d{2})(?:\s*(am|pm))?,\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})\]/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = (match[3] || '').toLowerCase();
  let day = Number(match[4]);
  let month = Number(match[5]);
  let year = Number(match[6]);
  if (year < 100) year += 2000;
  if (meridiem === 'pm' && hours < 12) hours += 12;
  if (meridiem === 'am' && hours === 12) hours = 0;
  // Handle MM/DD/YYYY if second field > 12
  if (month > 12 && day <= 12) {
    const tmp = day;
    day = month;
    month = tmp;
  }
  const d = new Date(year, month - 1, day, hours, minutes, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

async function extractVisibleMessagesFromMain(p) {
  return p.evaluate(() => {
    const headerTitle = (
      document.querySelector('#main header span[title]')?.getAttribute('title') ||
      document.querySelector('#main header [data-testid="conversation-info-header-chat-title"]')?.textContent ||
      document.querySelector('#main header span[dir="auto"]')?.textContent ||
      ''
    ).trim();

    const rows = Array.from(document.querySelectorAll('#main div[data-id]'));
    const mainRect = document.querySelector('#main')?.getBoundingClientRect();
    const messages = [];

    for (const row of rows) {
      const dataId = row.getAttribute('data-id') || '';
      if (!dataId) continue;

      const hasOutClass =
        row.classList.contains('message-out') ||
        Boolean(row.querySelector('.message-out')) ||
        Boolean(row.closest('.message-out'));
      const hasInClass =
        row.classList.contains('message-in') ||
        Boolean(row.querySelector('.message-in')) ||
        Boolean(row.closest('.message-in'));
      const hasOutIcon = Boolean(
        row.querySelector(
          '[data-icon="msg-dblcheck"], [data-icon="msg-check"], [data-icon="msg-time"], [data-icon="status-dblcheck"], [data-icon="status-check"], [data-icon="tail-out"], [aria-label*="Read" i], [aria-label*="Delivered" i], [aria-label*="Sent" i]'
        )
      );

      // Geometry fallback: compare left vs right gap of the inner bubble relative to #main
      let isRightAligned = false;
      let isCenteredSystemBanner = false;
      if (mainRect && mainRect.width > 100) {
        const bubble =
          row.querySelector('.message-out, .message-in') ||
          row.querySelector('[data-pre-plain-text]')?.closest('div') ||
          row.querySelector('span.selectable-text')?.closest('div') ||
          row.firstElementChild;
        if (bubble) {
          const r = bubble.getBoundingClientRect();
          if (r.width > 10 && r.width < mainRect.width * 0.88) {
            const leftGap = r.left - mainRect.left;
            const rightGap = mainRect.right - r.right;
            if (leftGap > rightGap + 24) isRightAligned = true;
            else if (!hasOutClass && !hasInClass && Math.abs(leftGap - rightGap) < 28 && leftGap > 40) {
              isCenteredSystemBanner = true;
            }
          }
        }
      }

      const isOutbound =
        dataId.startsWith('true_') || hasOutClass || (!hasInClass && (hasOutIcon || isRightAligned));

      // Extract full multi-line text across all selectable-text spans
      const textEls = Array.from(row.querySelectorAll('span.selectable-text, [data-testid="msg-text"]'));
      const uniqueParts = [];
      for (const el of textEls) {
        const t = (el.innerText || el.textContent || '').trim();
        if (t && !uniqueParts.includes(t)) uniqueParts.push(t);
      }
      let body = uniqueParts.join('\n').trim();

      // Skip WhatsApp system banners (encryption / Meta AI / business secure service notices)
      const lowerBody = body.toLowerCase();
      if (
        isCenteredSystemBanner ||
        lowerBody.startsWith('messages and calls are end-to-end encrypted') ||
        lowerBody.startsWith('this business is now using a secure service from meta') ||
        lowerBody.startsWith('ai from meta receives messages to improve ai quality')
      ) {
        continue;
      }

      const hasAudio = Boolean(
        row.querySelector('audio, [data-icon="audio-play"], [data-testid="audio-play"], [aria-label*="Voice message" i]')
      );
      const hasImage = Boolean(
        row.querySelector('img[src^="blob:"], [data-testid="media-state-download"], [aria-label*="Open picture" i]')
      );
      const hasVideo = Boolean(
        row.querySelector('[data-icon="video-pip"], [data-icon="media-play"], [aria-label*="Play video" i]')
      );
      const hasDocument = Boolean(
        row.querySelector('[data-icon="document-generic"], [data-icon="audio-download"], [data-testid="document-thumb"]')
      );
      const hasSticker = Boolean(row.querySelector('[data-testid="sticker"], img[alt*="Sticker" i]'));

      if (!body) {
        if (hasAudio) body = '[Voice message]';
        else if (hasVideo) body = '[Video]';
        else if (hasImage) body = '[Photo]';
        else if (hasDocument) {
          const docTitle = (row.querySelector('span[title]')?.getAttribute('title') || '').trim();
          body = docTitle ? `[Document: ${docTitle}]` : '[Document]';
        } else if (hasSticker) body = '[Sticker]';
        else {
          const rawText = (row.innerText || '').trim();
          const cleaned = rawText
            .replace(/\b\d{1,2}:\d{2}\s*(?:am|pm)?\s*$/i, '')
            .replace(/\s+/g, ' ')
            .trim();
          if (cleaned) body = cleaned;
        }
      } else {
        if (hasVideo && !body.startsWith('[Video]')) body = `[Video] ${body}`;
        else if (hasImage && !body.startsWith('[Photo]')) body = `[Photo] ${body}`;
      }

      if (!body) continue;
      const finalLower = body.toLowerCase();
      if (
        finalLower.startsWith('messages and calls are end-to-end encrypted') ||
        finalLower.startsWith('this business is now using a secure service from meta') ||
        finalLower.startsWith('ai from meta receives messages to improve ai quality')
      ) {
        continue;
      }

      const prePlainEl = row.querySelector('[data-pre-plain-text]');
      const prePlain = prePlainEl?.getAttribute('data-pre-plain-text') || '';
      const senderMatch = prePlain.match(/\]\s*([^:]+):\s*$/);
      const senderName = senderMatch ? senderMatch[1].trim() : '';

      // Extract visible time label from inside the bubble (e.g., "11:42 am" or "14:05")
      let bubbleTimeText = '';
      const metaEl = row.querySelector('[data-testid="msg-meta"]');
      const metaCandidates = metaEl
        ? Array.from(metaEl.querySelectorAll('span')).map((s) => (s.textContent || '').trim())
        : Array.from(row.querySelectorAll('span')).map((s) => (s.textContent || '').trim());
      for (let k = metaCandidates.length - 1; k >= 0; k--) {
        if (/^\d{1,2}:\d{2}(?:\s*(?:am|pm))?$/i.test(metaCandidates[k])) {
          bubbleTimeText = metaCandidates[k];
          break;
        }
      }

      // Find nearest preceding date divider pill above this bubble (e.g., TODAY, YESTERDAY, 12/12/2026)
      let dateLabel = '';
      let prev = row.closest('[role="row"]')?.previousElementSibling || row.previousElementSibling;
      let hop = 0;
      while (prev && hop < 80) {
        if (!prev.querySelector('div[data-id]') && !prev.getAttribute('data-id')) {
          const txt = (prev.innerText || '').trim();
          if (
            txt.length > 0 &&
            txt.length <= 28 &&
            /^(today|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}\/\d{1,2}\/\d{2,4}|\d{1,2}\s+[a-z]+\s+\d{4}|[a-z]+\s+\d{1,2},\s*\d{4})$/i.test(
              txt
            )
          ) {
            dateLabel = txt;
            break;
          }
        }
        prev = prev.previousElementSibling;
        hop++;
      }

      messages.push({
        id: dataId,
        direction: isOutbound ? 'outbound' : 'inbound',
        body,
        prePlain,
        bubbleTimeText,
        dateLabel,
        senderName,
        isVoiceNote: hasAudio,
      });
    }

    return { headerTitle, messages };
  });
}

async function extractFullOpenChatHistory(p, maxScrollPasses = 35) {
  await p.waitForSelector('#main', { timeout: 6000 }).catch(() => {});
  await p.waitForTimeout(450);

  const orderedIds = [];
  const byId = new Map();
  let headerTitle = '';

  const mergeBatch = (batch, prepend = false) => {
    if (batch.headerTitle && !headerTitle) headerTitle = batch.headerTitle;
    if (prepend) {
      const freshIds = [];
      for (const m of batch.messages) {
        if (!byId.has(m.id)) {
          byId.set(m.id, m);
          freshIds.push(m.id);
        } else {
          // Prefer richer body if newly rendered
          const prev = byId.get(m.id);
          if (m.body.length > prev.body.length) byId.set(m.id, m);
        }
      }
      if (freshIds.length > 0) {
        orderedIds.unshift(...freshIds);
      }
    } else {
      for (const m of batch.messages) {
        if (!byId.has(m.id)) {
          byId.set(m.id, m);
          orderedIds.push(m.id);
        }
      }
    }
  };

  // 1. Capture bottom-most visible messages first
  const initialBatch = await extractVisibleMessagesFromMain(p);
  mergeBatch(initialBatch, false);

  // 2. Scroll to top repeatedly until earliest message ID stabilizes for 3 consecutive passes
  let lastEarliestId = orderedIds[0] || '';
  let unchangedStreak = 0;

  for (let pass = 0; pass < maxScrollPasses; pass++) {
    // Click "Click here to get older messages from your phone" if WhatsApp Web shows it
    const loadOlderBtn = p
      .locator('#main button:has-text("older messages"), #main [role="button"]:has-text("older messages")')
      .first();
    if (await loadOlderBtn.isVisible().catch(() => false)) {
      await loadOlderBtn.click({ timeout: 2000 }).catch(() => {});
      await p.waitForTimeout(900);
    }

    const scrolled = await p.evaluate(() => {
      const firstBubble = document.querySelector('#main div[data-id]');
      let el = firstBubble ? firstBubble.parentElement : document.querySelector('#main');
      while (el && el !== document.body) {
        const style = window.getComputedStyle(el);
        const overflowY = style.overflowY;
        if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 20) {
          const prevTop = el.scrollTop;
          el.scrollTop = 0;
          return { found: true, prevTop, scrollHeight: el.scrollHeight };
        }
        el = el.parentElement;
      }
      return { found: false, prevTop: 0, scrollHeight: 0 };
    });

    if (!scrolled.found) break;

    await p.waitForTimeout(650);
    const batch = await extractVisibleMessagesFromMain(p);
    mergeBatch(batch, true);

    const newEarliestId = orderedIds[0] || '';
    if (newEarliestId === lastEarliestId) {
      unchangedStreak++;
      if (unchangedStreak >= 3) break;
    } else {
      lastEarliestId = newEarliestId;
      unchangedStreak = 0;
    }
  }

  // Final chronological assembly using original message date & time (never sync time!)
  const resolved = orderedIds.map((id) => {
    const m = byId.get(id);
    const exactFromPrePlain = parsePrePlainTimestamp(m.prePlain);
    let ts = exactFromPrePlain;
    if (!ts && m.dateLabel) {
      const d = parseDateLabelToDate(m.dateLabel);
      if (d) {
        ts = m.bubbleTimeText ? applyTimeStringToDate(d, m.bubbleTimeText) || d.toISOString() : d.toISOString();
      }
    }
    return { m, ts };
  });

  // Backfill any remaining media/photo bubble without prePlain or dateLabel from its nearest known neighbor's date + its own bubbleTimeText
  let lastKnownDate = null;
  for (let i = 0; i < resolved.length; i++) {
    if (resolved[i].ts) {
      lastKnownDate = new Date(resolved[i].ts);
    } else if (lastKnownDate) {
      const fromBubble = resolved[i].m.bubbleTimeText
        ? applyTimeStringToDate(lastKnownDate, resolved[i].m.bubbleTimeText)
        : null;
      resolved[i].ts = fromBubble || new Date(lastKnownDate.getTime() + 1000).toISOString();
      lastKnownDate = new Date(resolved[i].ts);
    }
  }
  // Backward pass for leading media bubbles before the first dated message
  let nextKnownDate = null;
  for (let i = resolved.length - 1; i >= 0; i--) {
    if (resolved[i].ts) {
      nextKnownDate = new Date(resolved[i].ts);
    } else if (nextKnownDate) {
      const fromBubble = resolved[i].m.bubbleTimeText
        ? applyTimeStringToDate(nextKnownDate, resolved[i].m.bubbleTimeText)
        : null;
      resolved[i].ts = fromBubble || new Date(nextKnownDate.getTime() - 1000).toISOString();
      nextKnownDate = new Date(resolved[i].ts);
    }
  }

  const messages = resolved.map(({ m, ts }, idx) => ({
    id: m.id,
    direction: m.direction,
    body: m.body,
    timestamp:
      ts ||
      (m.bubbleTimeText ? applyTimeStringToDate(new Date(), m.bubbleTimeText) : null) ||
      new Date(Date.now() - (resolved.length - idx) * 1000).toISOString(),
    senderName: m.senderName || undefined,
    isVoiceNote: m.isVoiceNote || undefined,
  }));

  return { headerTitle, messages };
}

async function collectAllSidebarChats(p) {
  // Reset sidebar scroll to top first
  await p.evaluate(() => {
    const pane = document.querySelector('#pane-side');
    if (pane) pane.scrollTop = 0;
  });
  await p.waitForTimeout(300);

  const chatMap = new Map();
  let lastScrollTop = -1;
  let stuckCount = 0;

  for (let step = 0; step < 60; step++) {
    const batch = await p.evaluate(() => {
      const items = Array.from(
        document.querySelectorAll('#pane-side [role="listitem"], #pane-side [data-testid="cell-frame-container"]')
      );
      const out = [];
      for (const el of items) {
        const titleEl = el.querySelector('span[title]');
        const name = (titleEl?.getAttribute('title') || titleEl?.textContent || '').trim();
        if (!name) continue;

        const isGroup = Boolean(
          el.querySelector('[data-icon="default-group"], [data-icon="default-community"], [data-testid="default-group"]')
        );
        const isOutbound = Boolean(
          el.querySelector(
            '[data-icon="status-check"], [data-icon="status-dblcheck"], [data-icon="msg-check"], [data-icon="msg-dblcheck"], [data-icon="msg-time"]'
          )
        );

        // Extract preview text while explicitly ignoring the title span itself
        const previewCandidates = Array.from(el.querySelectorAll('span[dir="ltr"], span[dir="auto"]'))
          .filter((s) => s !== titleEl && !titleEl?.contains(s) && !s.contains(titleEl))
          .map((s) => (s.textContent || '').trim())
          .filter((t) => t && t !== name);
        const lastMessage = previewCandidates[previewCandidates.length - 1] || '';

        const timeEl = el.querySelector('[data-testid="cell-frame-primary-detail"], div._ak8i');
        const timeLabel = (timeEl?.textContent || '').trim();

        const digits = name.replace(/[^\d]/g, '');
        const id = digits.length >= 10 ? digits : `chat-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

        out.push({
          id,
          name,
          phone: digits.length >= 10 ? digits : '',
          isGroup,
          lastMessage,
          lastDirection: isOutbound ? 'outbound' : 'inbound',
          lastTimestamp: new Date().toISOString(),
          timeLabel,
        });
      }

      const pane = document.querySelector('#pane-side');
      const scrollTop = pane ? pane.scrollTop : 0;
      const scrollHeight = pane ? pane.scrollHeight : 0;
      const clientHeight = pane ? pane.clientHeight : 0;
      if (pane) pane.scrollTop = scrollTop + Math.max(480, Math.floor(clientHeight * 0.75));
      return { out, scrollTop, scrollHeight, clientHeight };
    });

    for (const c of batch.out) {
      if (!chatMap.has(c.id)) {
        const parsedSidebarTs = parseSidebarTimeLabel(c.timeLabel);
        chatMap.set(c.id, {
          ...c,
          lastTimestamp: parsedSidebarTs || c.lastTimestamp,
        });
      }
    }

    if (batch.scrollTop === lastScrollTop || batch.scrollTop + batch.clientHeight >= batch.scrollHeight - 10) {
      stuckCount++;
      if (stuckCount >= 2) break;
    } else {
      stuckCount = 0;
    }
    lastScrollTop = batch.scrollTop;
    await p.waitForTimeout(260);
  }

  // Return sidebar to top cleanly
  await p.evaluate(() => {
    const pane = document.querySelector('#pane-side');
    if (pane) pane.scrollTop = 0;
  });

  return Array.from(chatMap.values());
}

async function openChatByNameOrPhone(p, name, phone) {
  const targetName = String(name || '').trim();
  const targetPhone = normalizePhone(phone || '');
  const query = targetName || targetPhone;
  if (!query) return false;

  // Helper: click a matching chat row in #pane-side using real Playwright mouse coordinates
  const clickMatchingRowWithMouse = async () => {
    const coords = await p.evaluate(
      ({ tName, tPhone }) => {
        const items = Array.from(
          document.querySelectorAll('#pane-side [role="listitem"], #pane-side [data-testid="cell-frame-container"]')
        );
        const matchRow = (el) => {
          const titleEl = el.querySelector('span[title]');
          const title = (titleEl?.getAttribute('title') || titleEl?.textContent || '').trim();
          const digits = title.replace(/[^\d]/g, '');
          return (
            title === tName ||
            title.toLowerCase() === tName.toLowerCase() ||
            (tPhone && digits && digits.endsWith(tPhone.slice(-10)))
          );
        };
        const found = items.find(matchRow);
        if (!found) return null;
        found.scrollIntoView({ block: 'center' });
        const target = found.querySelector('span[title]') || found;
        const rect = target.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) return null;
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      },
      { tName: targetName, tPhone: targetPhone }
    );
    if (!coords) return false;
    await p.mouse.click(coords.x, coords.y);
    await p.waitForTimeout(700);
    const mainVisible = await p.locator('#main').isVisible().catch(() => false);
    return mainVisible;
  };

  // 1. Try clicking directly if already visible in #pane-side
  if (await clickMatchingRowWithMouse()) {
    return true;
  }

  // 2. Use WhatsApp Web sidebar search box ("Search or start a new chat")
  const searchBox = p
    .locator(
      '#side div[contenteditable="true"][role="textbox"], #side div[contenteditable="true"][data-tab="3"], [aria-label*="Search input" i], [title*="Search input" i]'
    )
    .first();

  if (!(await searchBox.isVisible().catch(() => false))) return false;

  await searchBox.click({ timeout: 4000 }).catch(() => {});
  await p.waitForTimeout(150);
  await p.keyboard.press('Control+A').catch(() => {});
  await p.keyboard.press('Backspace').catch(() => {});
  await p.keyboard.insertText(query);
  await p.waitForTimeout(1100);

  let opened = await clickMatchingRowWithMouse();

  // Fallback: press Enter or click the first search result row with real mouse
  if (!opened) {
    const firstCoords = await p.evaluate(() => {
      const first = document.querySelector(
        '#pane-side [role="listitem"] span[title], #pane-side [data-testid="cell-frame-container"] span[title]'
      );
      if (!first) return null;
      const rect = first.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return null;
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    if (firstCoords) {
      await p.mouse.click(firstCoords.x, firstCoords.y);
      await p.waitForTimeout(750);
      opened = await p.locator('#main').isVisible().catch(() => false);
    }
  }

  // Clear search box so sidebar returns cleanly to full chat list
  const clearBtn = p
    .locator('#side button[aria-label*="Cancel search" i], #side span[data-icon="x-alt"], #side button[aria-label*="Back" i]')
    .first();
  if (await clearBtn.isVisible().catch(() => false)) {
    await clearBtn.click({ timeout: 2000 }).catch(() => {});
  } else {
    await searchBox.click({ timeout: 2000 }).catch(() => {});
    await p.keyboard.press('Escape').catch(() => {});
  }

  return opened;
}

async function syncSingleChatNow({ id, name, phone, isGroup = false, maxScrollPasses = 40 }) {
  return withPageLock(`sync-chat:${name || phone || id}`, async () => {
    const p = await ensureBrowser();
    if (!p || !waLoggedIn) {
      return { ok: false, error: 'WhatsApp Web not logged in' };
    }

    const opened = await openChatByNameOrPhone(p, name, phone);
    if (!opened) {
      return { ok: false, error: `Could not open chat "${name || phone}" in WhatsApp Web` };
    }

    const { headerTitle, messages } = await extractFullOpenChatHistory(p, maxScrollPasses);
    const finalName = name || headerTitle || phone || id;
    const digits = normalizePhone(phone || finalName);
    const finalId = id || (digits.length >= 10 ? digits : `chat-${finalName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);
    const latest = messages[messages.length - 1];

    const syncRes = await fetchJson(`${APP_BASE_URL}/api/wa-bridge/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chats: [
          {
            id: finalId,
            name: finalName,
            phone: digits.length >= 10 ? digits : '',
            isGroup: Boolean(isGroup),
            lastMessage: latest?.body || '',
            lastDirection: latest?.direction || 'inbound',
            lastTimestamp: latest?.timestamp || new Date().toISOString(),
            fullHistory: true,
            messages,
          },
        ],
      }),
    });

    lastSyncAt = new Date().toISOString();
    log(`Deep-synced chat "${finalName}" (${messages.length} messages, ok=${syncRes.ok}).`);
    return {
      ok: syncRes.ok,
      chatId: finalId,
      name: finalName,
      messageCount: messages.length,
    };
  });
}

async function runFullHistoryCrawl(chatList) {
  if (deepSyncRunning) return;
  deepSyncRunning = true;
  syncProgress = {
    syncing: true,
    done: 0,
    total: chatList.length,
    currentChat: '',
    totalMessagesExtracted: 0,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };

  log(`Starting full-history deep crawl across ${chatList.length} WhatsApp chats...`);
  try {
    for (let i = 0; i < chatList.length; i++) {
      if (!waLoggedIn || resetting) break;
      const chat = chatList[i];
      syncProgress.currentChat = chat.name;
      try {
        const res = await syncSingleChatNow({
          id: chat.id,
          name: chat.name,
          phone: chat.phone,
          isGroup: chat.isGroup,
          maxScrollPasses: 30,
        });
        if (res?.ok) {
          syncProgress.totalMessagesExtracted += res.messageCount || 0;
        }
      } catch (err) {
        log(`Deep crawl skipped "${chat.name}": ${err?.message || err}`);
      }
      syncProgress.done = i + 1;
    }
  } finally {
    deepSyncRunning = false;
    syncProgress.syncing = false;
    syncProgress.currentChat = '';
    syncProgress.finishedAt = new Date().toISOString();
    log(
      `Completed full-history crawl: ${syncProgress.done}/${syncProgress.total} chats, ${syncProgress.totalMessagesExtracted} total messages extracted.`
    );
  }
}

async function syncChatsNow({ deep = true } = {}) {
  const discovery = await withPageLock('sync-chats-discover', async () => {
    const p = await ensureBrowser();
    if (!p || !waLoggedIn) {
      return { ok: false, syncedCount: 0, error: 'WhatsApp Web not logged in', filtered: [] };
    }

    const ws = readWorkspaceLocal();
    const excludeGroups = ws?.settings?.excludeGroups !== false;
    const blockedSet = new Set(
      (ws?.chats || []).filter((c) => c.permission === 'blocked').map((c) => c.id)
    );

    const rawChats = await collectAllSidebarChats(p);
    const filtered = rawChats.filter((chat) => {
      if (excludeGroups && chat.isGroup) return false;
      if (blockedSet.has(chat.id)) return false;
      return true;
    });

    const syncRes = await fetchJson(`${APP_BASE_URL}/api/wa-bridge/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chats: filtered }),
    });

    lastSyncAt = new Date().toISOString();
    stats.chatsSynced += filtered.length;
    log(`Discovered & synced ${filtered.length} WhatsApp chats (ok=${syncRes.ok}).`);
    return { ok: syncRes.ok, syncedCount: filtered.length, result: syncRes.data, filtered };
  });

  if (deep && discovery.ok && discovery.filtered.length > 0 && !deepSyncRunning) {
    // Launch non-blocking background full-history crawl across every discovered chat
    runFullHistoryCrawl(discovery.filtered).catch((err) => {
      log(`Full-history crawl error: ${err?.message || err}`);
    });
  }

  return {
    ok: discovery.ok,
    syncedCount: discovery.syncedCount,
    deepSyncStarted: Boolean(deep && discovery.ok && discovery.filtered.length > 0),
    syncProgress,
    result: discovery.result,
  };
}

function buildFallbackBriefing(ws, automation) {
  const chats = ws?.chats || [];
  const needsYou = chats.filter((c) => c.triage === 'needs_you' && c.permission !== 'blocked');
  const waiting = chats.filter((c) => c.triage === 'waiting' && c.permission !== 'blocked');
  const pendingApprovals = (ws?.approvals || []).filter((a) => a.status === 'pending');
  const activeMissions = (ws?.missions || []).filter(
    (m) => m.status === 'active' || m.status === 'waiting_reply'
  );

  const lines = [
    `⚡ QuantumClaw — ${automation?.name || 'Executive Briefing'}`,
    `• Needs You: ${needsYou.length}${needsYou.length ? ` (${needsYou.slice(0, 4).map((c) => c.name).join(', ')})` : ''}`,
    `• Waiting On Others: ${waiting.length}${waiting.length ? ` (${waiting.slice(0, 4).map((c) => c.name).join(', ')})` : ''}`,
    `• Pending Approvals: ${pendingApprovals.length}`,
    `• Active Missions: ${activeMissions.length}`,
  ];
  if (pendingApprovals.length > 0) {
    lines.push(`Reply 👍 or "approve" to send the next pending draft.`);
  }
  return lines.join('\n');
}

async function runBriefingAutomation(automationId = null) {
  const ws = readWorkspaceLocal();
  if (!ws) return { ok: false, error: 'Workspace state not found' };

  const automation =
    (automationId && (ws.automations || []).find((a) => a.id === automationId)) ||
    (ws.automations || []).find((a) => a.type === 'morning_briefing' && a.active) ||
    (ws.automations || [])[0];

  const prompt =
    automation?.prompt ||
    'Compile today’s Needs You chats, Waiting commitments, pending approvals, and active missions.';

  let text = '';
  try {
    const agentRes = await fetchJson(`${APP_BASE_URL}/api/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: prompt,
        source: 'automation',
        automationId: automation?.id,
      }),
    });
    text = agentRes.data?.reply || agentRes.data?.message || '';
  } catch {
    // fallback below
  }

  if (!text) {
    text = buildFallbackBriefing(ws, automation);
  }

  const ownerPhone = normalizePhone(ws.settings?.ownerPhone || '');
  const targets =
    Array.isArray(automation?.targetPhones) && automation.targetPhones.length > 0
      ? automation.targetPhones
      : ownerPhone
        ? [ownerPhone]
        : [];

  const delivered = [];
  for (const target of targets) {
    const clean = normalizePhone(target);
    if (!clean) continue;
    const isOwner = phonesMatch(clean, ownerPhone);

    if (!isOwner && ws.settings?.approvalFirstMode) {
      // Draft approval safely instead of sending directly to external target
      ws.approvals = ws.approvals || [];
      ws.approvals.unshift({
        id: `appr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        targetPhone: clean,
        targetName: clean,
        message: text,
        reason: `Automation: ${automation?.name || 'Briefing'}`,
        source: 'automation',
        status: 'pending',
        createdAt: new Date().toISOString(),
      });
      delivered.push({ phone: clean, mode: 'approval_draft' });
    } else if (waLoggedIn) {
      try {
        await sendDirectMessage(clean, text);
        delivered.push({ phone: clean, mode: 'sent' });
        stats.briefingsSent++;
      } catch (err) {
        delivered.push({ phone: clean, mode: 'failed', error: err?.message || String(err) });
      }
    } else {
      delivered.push({ phone: clean, mode: 'skipped_not_logged_in' });
    }
  }

  if (automation) {
    automation.lastRunDateIst = getIstClock().dateStr;
  }
  writeWorkspaceLocal(ws);
  return { ok: true, automationId: automation?.id || null, delivered, preview: text.slice(0, 240) };
}

async function runSchedulerTick() {
  const ws = readWorkspaceLocal();
  if (!ws) return;

  const ist = getIstClock();
  let mutated = false;

  // 1. Check active automations on IST schedule
  for (const auto of ws.automations || []) {
    if (!auto.active) continue;
    if (auto.lastRunDateIst === ist.dateStr) continue;
    if (Array.isArray(auto.days) && auto.days.length > 0 && !auto.days.includes(ist.day)) continue;
    if (auto.scheduleTimeIst !== ist.timeStr) continue;

    log(`IST Scheduler: firing automation "${auto.name}" (${ist.day} ${ist.timeStr} IST).`);
    await runBriefingAutomation(auto.id).catch((err) => {
      log(`Automation "${auto.name}" error: ${err?.message || err}`);
    });
  }

  // 2. Check active missions due for check-in
  const nowMs = Date.now();
  const freshWs = readWorkspaceLocal() || ws;
  for (const mission of freshWs.missions || []) {
    if (mission.status !== 'active' && mission.status !== 'waiting_reply') continue;
    const targetPhone = normalizePhone(mission.targetPhone);
    if (!targetPhone) continue;

    const intervalMs = Math.max(1, Number(mission.checkInIntervalHours || 24)) * 60 * 60 * 1000;
    const nextDueMs = mission.nextCheckAt
      ? Date.parse(mission.nextCheckAt)
      : mission.lastActionAt
        ? Date.parse(mission.lastActionAt) + intervalMs
        : nowMs;

    if (Number.isNaN(nextDueMs) || nowMs < nextDueMs) continue;

    // Respect per-chat Privacy Firewall
    const matchingChat = (freshWs.chats || []).find((c) => phonesMatch(c.phone || c.id, targetPhone));
    if (matchingChat && (matchingChat.permission === 'blocked' || matchingChat.permission === 'read_only')) {
      log(`Mission "${mission.title}" skipped due to Privacy Firewall (${matchingChat.permission}).`);
      mission.nextCheckAt = new Date(nowMs + intervalMs).toISOString();
      mutated = true;
      continue;
    }

    let draftText = `Hi ${mission.targetName || 'there'}, quick follow-up regarding "${mission.title}". Could you please share an update?`;
    try {
      const agentRes = await fetchJson(`${APP_BASE_URL}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: `Draft a concise, polite WhatsApp follow-up message for mission "${mission.title}" to ${mission.targetName}. Goal: ${mission.goal}. Deadline: ${mission.deadlineIst}. Return only the message text.`,
          source: 'mission',
          missionId: mission.id,
        }),
      });
      if (agentRes.data?.reply) {
        draftText = String(agentRes.data.reply).trim();
      }
    } catch {
      // use fallback draftText
    }

    const requireApproval = mission.requireApproval !== false || freshWs.settings?.approvalFirstMode !== false;
    const nowIso = new Date().toISOString();

    if (requireApproval) {
      freshWs.approvals = freshWs.approvals || [];
      freshWs.approvals.unshift({
        id: `appr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        targetPhone,
        targetName: mission.targetName || targetPhone,
        message: draftText,
        reason: `Mission check-in: ${mission.title}`,
        source: 'mission',
        status: 'pending',
        createdAt: nowIso,
      });
      mission.log = mission.log || [];
      mission.log.push({ time: nowIso, note: 'Drafted follow-up for owner approval.' });

      // Notify owner in self-chat if logged in
      const ownerPhone = normalizePhone(freshWs.settings?.ownerPhone || '');
      if (waLoggedIn && ownerPhone) {
        await sendDirectMessage(
          ownerPhone,
          `⚡ QuantumClaw Approval Needed\nMission: ${mission.title}\nTo: ${mission.targetName} (${targetPhone})\nDraft: "${draftText}"\n\nReply 👍 or "approve" to send.`
        ).catch(() => {});
      }
    } else if (waLoggedIn) {
      try {
        await sendDirectMessage(targetPhone, draftText);
        mission.status = 'waiting_reply';
        mission.log = mission.log || [];
        mission.log.push({ time: nowIso, note: `Sent autonomous follow-up to ${targetPhone}.` });
      } catch (err) {
        mission.log = mission.log || [];
        mission.log.push({ time: nowIso, note: `Send failed: ${err?.message || err}` });
      }
    }

    mission.lastActionAt = nowIso;
    mission.nextCheckAt = new Date(nowMs + intervalMs).toISOString();
    mutated = true;
  }

  if (mutated) {
    writeWorkspaceLocal(freshWs);
  }
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const pathname = urlObj.pathname;
  const method = req.method || 'GET';

  try {
    if (method === 'GET' && pathname === '/status') {
      return sendJson(res, 200, {
        ok: true,
        running: true,
        waLoggedIn,
        waState,
        port: PORT,
        appPort: APP_PORT,
        profileDir: PROFILE_DIR,
        uptimeSec: Math.floor((Date.now() - STARTED_AT) / 1000),
        syncStartedAt,
        lastSyncAt,
        lastActivityAt,
        qrCapturedAt,
        lastError,
        stats,
        syncProgress,
      });
    }

    if (method === 'GET' && pathname === '/qr') {
      try {
        const png = await captureQrScreenshot();
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'Content-Length': png.length,
        });
        return res.end(png);
      } catch (err) {
        return sendJson(res, 503, {
          ok: false,
          error: err?.message || 'Unable to capture WhatsApp screenshot',
        });
      }
    }

    if (method === 'POST' && pathname === '/open') {
      await withPageLock('open', () => ensureBrowser({ forceNavigate: true }));
      return sendJson(res, 200, { ok: true, waLoggedIn, waState });
    }

    if (method === 'POST' && pathname === '/reset-session') {
      const result = await resetSession();
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/send-direct') {
      const body = await readRequestBody(req);
      const result = await sendDirectMessage(body.phone, body.message);
      return sendJson(res, 200, result);
    }

    if (method === 'POST' && pathname === '/sync-chats') {
      const body = await readRequestBody(req);
      const result = await syncChatsNow({ deep: body.deep !== false });
      return sendJson(res, result.ok ? 200 : 503, result);
    }

    if (method === 'POST' && pathname === '/sync-chat') {
      const body = await readRequestBody(req);
      const result = await syncSingleChatNow({
        id: body.id || body.chatId,
        name: body.name,
        phone: body.phone,
        isGroup: Boolean(body.isGroup),
        maxScrollPasses: Number(body.maxScrollPasses) || 40,
      });
      return sendJson(res, result.ok ? 200 : 500, result);
    }

    if (method === 'POST' && pathname === '/run-briefing-now') {
      const body = await readRequestBody(req);
      const result = await runBriefingAutomation(body.automationId || null);
      return sendJson(res, result.ok ? 200 : 500, result);
    }

    return sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    log(`HTTP ${method} ${pathname} error: ${err?.message || err}`);
    return sendJson(res, 500, { ok: false, error: err?.message || 'Internal worker error' });
  }
});

// Start HTTP server and background loops
server.listen(PORT, '127.0.0.1', () => {
  log(`QuantumClaw WhatsApp Worker listening on http://127.0.0.1:${PORT} (App API on :${APP_PORT})`);

  // Boot Chromium asynchronously so /status responds immediately
  ensureBrowser().catch(() => {});

  // Smart 24/7 Watchdog every 15s
  setInterval(() => {
    runWatchdogTick();
  }, 15_000);

  // Self-chat & authorized owner/team messages + voice notes every 4s
  setInterval(() => {
    pollAuthorizedMessagesTick();
  }, 4_000);

  // Sync non-blocked, non-group chats to Commitment Radar every 5 minutes
  setInterval(() => {
    if (waLoggedIn) {
      syncChatsNow().catch(() => {});
    }
  }, 5 * 60 * 1000);

  // IST Automation & Mission check-in scheduler every 60s
  setInterval(() => {
    runSchedulerTick().catch(() => {});
  }, 60_000);
});

async function shutdown(signal) {
  log(`Received ${signal} — shutting down cleanly...`);
  try {
    server.close();
    if (context) await context.close();
  } catch {
    // ignore
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
