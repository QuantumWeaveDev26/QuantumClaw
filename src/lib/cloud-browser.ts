import fs from 'fs';
import path from 'path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { sanitizeUserId } from './tenants';
import { decryptVaultSecret, normalizeVaultOrigin } from './vault-crypto';
import type { VaultLogin } from './types';

export const BROWSER_VIEWPORT_WIDTH = 1280;
export const BROWSER_VIEWPORT_HEIGHT = 800;
export const BROWSER_IDLE_TIMEOUT_MS = 900_000; // 15 minutes -> 0 MB idle RAM, cookies stay saved on disk

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const PROFILES_ROOT = path.join(DATA_DIR, 'cloud-browser-profiles');

export interface BrowserSession {
  userId: string;
  context: BrowserContext;
  page: Page;
  awaitingHumanTakeover: boolean;
  takeoverReason?: string;
  resumePrompt?: string;
  resumeSenderPhone?: string;
  lastUrl: string;
  lastTitle: string;
  lastActivityAt: number;
  idleTimer?: ReturnType<typeof setTimeout>;
  screenshotInFlight?: Promise<Buffer | null>;
}

export interface BrowserSessionStatus {
  active: boolean;
  hasSavedProfile: boolean;
  lastSavedUrl?: string;
  userId: string;
  url: string;
  title: string;
  awaitingHumanTakeover: boolean;
  takeoverReason?: string;
  resumePrompt?: string;
  resumeSenderPhone?: string;
  lastActivityAt: number | null;
  idleTimeoutMs: number;
  viewport: { width: number; height: number };
}

export interface InteractiveElementInfo {
  tag: string;
  role?: string;
  type?: string;
  text: string;
  placeholder?: string;
  ariaLabel?: string;
  name?: string;
  href?: string;
  selected?: boolean;
  x?: number;
  y?: number;
  region?: 'main' | 'nav';
}

export interface ScrollContainerInfo {
  label: string;
  x: number;
  y: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  canScrollDown: boolean;
  canScrollUp: boolean;
}

export interface BrowserPageSnapshot {
  ok: boolean;
  url: string;
  title: string;
  visibleText: string;
  interactiveElements: InteractiveElementInfo[];
  scrollContainers: ScrollContainerInfo[];
  error?: string;
}

interface SavedProfileMeta {
  lastUrl?: string;
  lastTitle?: string;
  updatedAt?: string;
}

interface CloudBrowserGlobalStore {
  sessions: Map<string, BrowserSession>;
  launching: Map<string, Promise<BrowserSession>>;
}

const globalForCloudBrowser = globalThis as typeof globalThis & {
  __qoneCloudBrowserStore?: CloudBrowserGlobalStore;
};

function getStore(): CloudBrowserGlobalStore {
  if (!globalForCloudBrowser.__qoneCloudBrowserStore) {
    globalForCloudBrowser.__qoneCloudBrowserStore = {
      sessions: new Map<string, BrowserSession>(),
      launching: new Map<string, Promise<BrowserSession>>(),
    };
  }
  return globalForCloudBrowser.__qoneCloudBrowserStore;
}

function getProfileDir(userId: string): string {
  return path.join(PROFILES_ROOT, sanitizeUserId(userId));
}

function getProfileMetaPath(userId: string): string {
  return path.join(getProfileDir(userId), 'qone-last-session.json');
}

function readSavedProfileMeta(userId: string): SavedProfileMeta | null {
  try {
    const p = getProfileMetaPath(userId);
    if (!fs.existsSync(p)) return null;
    const parsed = JSON.parse(fs.readFileSync(p, 'utf-8')) as SavedProfileMeta;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeSavedProfileMeta(userId: string, url: string, title: string): void {
  if (!url || url === 'about:blank' || !/^https?:\/\//i.test(url)) return;
  try {
    const dir = getProfileDir(userId);
    fs.mkdirSync(dir, { recursive: true });
    const meta: SavedProfileMeta = {
      lastUrl: url,
      lastTitle: title || '',
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(getProfileMetaPath(userId), JSON.stringify(meta, null, 2), 'utf-8');
  } catch {
    // non-fatal
  }
}

export function detectChromiumExecutablePath(): string | null {
  const candidates: string[] = [];

  const envPath = (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '').trim();
  if (envPath) candidates.push(envPath);

  if (process.platform === 'linux') {
    candidates.push(
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable'
    );
  } else if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    const programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    candidates.push(
      path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ...(localAppData ? [path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
      path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ...(localAppData ? [path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe')] : [])
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
    );
  }

  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // skip inaccessible path
    }
  }
  return null;
}

function normalizeHttpUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { ok: false, error: 'URL is required.' };
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only http:// and https:// URLs are supported.' };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: `Invalid URL: "${trimmed}"` };
  }
}

function resetIdleTimer(session: BrowserSession): void {
  session.lastActivityAt = Date.now();
  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
  }
  session.idleTimer = setTimeout(() => {
    void browserCloseSession(session.userId);
  }, BROWSER_IDLE_TIMEOUT_MS);
  if (typeof session.idleTimer.unref === 'function') {
    session.idleTimer.unref();
  }
}

function getLiveSession(userId: string): BrowserSession | null {
  const cleanId = sanitizeUserId(userId);
  const { sessions } = getStore();
  const session = sessions.get(cleanId);
  if (!session) return null;

  if (Date.now() - session.lastActivityAt > BROWSER_IDLE_TIMEOUT_MS) {
    void browserCloseSession(cleanId);
    return null;
  }

  return session;
}

async function ensureActivePage(session: BrowserSession): Promise<Page> {
  if (!session.page.isClosed()) {
    return session.page;
  }
  const openPages = session.context.pages().filter((p) => !p.isClosed());
  if (openPages.length > 0) {
    session.page = openPages[openPages.length - 1];
    return session.page;
  }
  session.page = await session.context.newPage();
  return session.page;
}

async function syncSessionMeta(session: BrowserSession): Promise<{ url: string; title: string }> {
  try {
    const page = await ensureActivePage(session);
    const url = page.url();
    const title = await page.title().catch(() => session.lastTitle || '');
    if (url && url !== 'about:blank') {
      session.lastUrl = url;
      writeSavedProfileMeta(session.userId, url, title || session.lastTitle);
    }
    session.lastTitle = title || session.lastTitle;
    return { url: session.lastUrl || url, title: session.lastTitle };
  } catch {
    return { url: session.lastUrl, title: session.lastTitle };
  }
}

async function getOrLaunchSession(userId: string): Promise<BrowserSession> {
  const cleanId = sanitizeUserId(userId);
  const existing = getLiveSession(cleanId);
  if (existing) {
    await ensureActivePage(existing);
    resetIdleTimer(existing);
    return existing;
  }

  const { sessions, launching } = getStore();
  const inflight = launching.get(cleanId);
  if (inflight) return inflight;

  const launchPromise = (async () => {
    const executablePath = detectChromiumExecutablePath();
    if (!executablePath) {
      throw new Error(
        'Chromium executable not found. Install Chromium/Chrome or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.'
      );
    }

    const profileDir = getProfileDir(cleanId);
    fs.mkdirSync(profileDir, { recursive: true });

    // Remove stale Chromium SingletonLock/Socket/Cookie symlinks left behind if a previous
    // Docker container restarted with a different hostname while a browser session was open.
    for (const staleLock of ['SingletonLock', 'SingletonSocket', 'SingletonCookie', path.join('Default', 'LOCK')]) {
      try {
        fs.unlinkSync(path.join(profileDir, staleLock));
      } catch {
        // file does not exist or already unlocked
      }
    }

    const context = await chromium.launchPersistentContext(profileDir, {
      executablePath,
      headless: true,
      viewport: { width: BROWSER_VIEWPORT_WIDTH, height: BROWSER_VIEWPORT_HEIGHT },
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      locale: 'en-IN',
      timezoneId: 'Asia/Kolkata',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-software-rasterizer',
        '--renderer-process-limit=1',
        '--disable-extensions',
        '--disable-background-networking',
        '--no-first-run',
        '--disable-blink-features=AutomationControlled',
      ],
    });

    const pages = context.pages();
    const page = pages.length > 0 ? pages[0] : await context.newPage();
    await page.setViewportSize({
      width: BROWSER_VIEWPORT_WIDTH,
      height: BROWSER_VIEWPORT_HEIGHT,
    });

    const session: BrowserSession = {
      userId: cleanId,
      context,
      page,
      awaitingHumanTakeover: false,
      lastUrl: page.url() || 'about:blank',
      lastTitle: '',
      lastActivityAt: Date.now(),
    };

    context.on('page', (newPage) => {
      session.page = newPage;
      newPage
        .setViewportSize({
          width: BROWSER_VIEWPORT_WIDTH,
          height: BROWSER_VIEWPORT_HEIGHT,
        })
        .catch(() => {});
    });

    context.on('close', () => {
      if (session.idleTimer) clearTimeout(session.idleTimer);
      if (sessions.get(cleanId) === session) {
        sessions.delete(cleanId);
      }
    });

    sessions.set(cleanId, session);
    resetIdleTimer(session);
    return session;
  })();

  launching.set(cleanId, launchPromise);
  try {
    return await launchPromise;
  } finally {
    launching.delete(cleanId);
  }
}

/**
 * Returns an active live session, or automatically restores the user's last logged-in URL
 * from their persistent Chromium cookie profile if idle timeout / container restart closed it.
 */
async function getOrRestoreSession(userId: string): Promise<BrowserSession | null> {
  const live = getLiveSession(userId);
  if (live) return live;

  const saved = readSavedProfileMeta(userId);
  if (!saved?.lastUrl) return null;

  try {
    const session = await getOrLaunchSession(userId);
    const page = await ensureActivePage(session);
    const cur = page.url();
    if (!cur || cur === 'about:blank') {
      await page.goto(saved.lastUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => {});
      await syncSessionMeta(session);
    }
    return session;
  } catch {
    return null;
  }
}

async function extractVisibleText(page: Page, maxChars: number): Promise<string> {
  try {
    const raw = await page.evaluate(() => {
      const body = document.body;
      if (!body) return '';
      return (body.innerText || body.textContent || '').replace(/\r/g, '');
    });
    return raw
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
      .slice(0, maxChars);
  } catch {
    return '';
  }
}

async function extractInteractiveElements(page: Page, limit = 75): Promise<InteractiveElementInfo[]> {
  try {
    return await page.evaluate((maxItems: number) => {
      const explicitSelector = [
        'a[href]',
        'button',
        'input:not([type="hidden"])',
        'textarea',
        'select',
        'label',
        '[role="button"]',
        '[role="link"]',
        '[role="tab"]',
        '[role="radio"]',
        '[role="checkbox"]',
        '[role="option"]',
        '[role="menuitem"]',
        '[role="listitem"]',
        '[role="switch"]',
        '[tabindex]:not([tabindex="-1"])',
        '[onclick]',
      ].join(',');

      const candidates = new Set<Element>(Array.from(document.querySelectorAll(explicitSelector)));

      // Also detect modern SPA clickable cards/rows (cursor: pointer on div/li/article/section)
      // such as MyJio linked phone number cards, Airtel accounts, order rows, and dashboard tiles!
      const cardNodes = Array.from(document.querySelectorAll('div, li, article, section, tr'));
      for (const el of cardNodes) {
        if (candidates.size >= 450) break;
        const rect = el.getBoundingClientRect();
        if (rect.width < 24 || rect.height < 18 || rect.width > 950 || rect.height > 260) continue;
        const style = window.getComputedStyle(el);
        if (style.cursor !== 'pointer') continue;
        if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
        const txt = ((el as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim();
        if (!txt || txt.length > 180) continue;
        // Skip wrapper divs if a direct child already carries the exact same text and cursor: pointer
        const hasSameTextPointerChild = Array.from(el.children).some((ch) => {
          const chTxt = ((ch as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim();
          return chTxt === txt && window.getComputedStyle(ch).cursor === 'pointer';
        });
        if (hasSameTextPointerChild) continue;
        candidates.add(el);
      }

      const mainItems: InteractiveElementInfo[] = [];
      const navItems: InteractiveElementInfo[] = [];
      const seen = new Set<string>();

      for (const el of candidates) {
        const rect = el.getBoundingClientRect();
        if (rect.width < 4 || rect.height < 4) continue;
        const style = window.getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) {
          continue;
        }

        const htmlEl = el as HTMLElement;
        const inputEl = el as HTMLInputElement;
        const tag = el.tagName.toLowerCase();
        const text = (htmlEl.innerText || el.textContent || inputEl.value || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120);
        const placeholder = (el.getAttribute('placeholder') || '').trim().slice(0, 80);
        const ariaLabel = (el.getAttribute('aria-label') || '').trim().slice(0, 80);
        const name = (el.getAttribute('name') || '').trim().slice(0, 60);
        const type = (el.getAttribute('type') || '').trim().slice(0, 30);
        const role = (el.getAttribute('role') || '').trim().slice(0, 30);
        const href = tag === 'a' ? (el.getAttribute('href') || '').trim().slice(0, 140) : '';

        if (!text && !placeholder && !ariaLabel && !name) continue;
        const dedupeKey = `${text.toLowerCase()}|${placeholder}|${ariaLabel}|${name}|${type}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        // Detect active/selected/checked state (critical for radio cards like Jio linked numbers & tabs!)
        let selected = false;
        if (
          el.getAttribute('aria-checked') === 'true' ||
          el.getAttribute('aria-selected') === 'true' ||
          el.getAttribute('aria-current') === 'true' ||
          el.getAttribute('aria-current') === 'page' ||
          (tag === 'input' && (type === 'radio' || type === 'checkbox') && inputEl.checked)
        ) {
          selected = true;
        } else {
          const checkedChild = el.querySelector(
            'input[type="radio"]:checked, input[type="checkbox"]:checked, [aria-checked="true"], [aria-selected="true"]'
          );
          if (checkedChild) selected = true;
        }

        const isNavOrFooter = Boolean(el.closest('header, nav, footer')) || rect.top < 115;
        const item: InteractiveElementInfo = {
          tag,
          ...(role ? { role } : {}),
          ...(type ? { type } : {}),
          text,
          ...(placeholder ? { placeholder } : {}),
          ...(ariaLabel ? { ariaLabel } : {}),
          ...(name ? { name } : {}),
          ...(href ? { href } : {}),
          ...(selected ? { selected: true } : {}),
          x: Math.round(rect.left + rect.width / 2),
          y: Math.round(rect.top + rect.height / 2),
          region: isNavOrFooter ? 'nav' : 'main',
        };

        if (isNavOrFooter) {
          navItems.push(item);
        } else {
          mainItems.push(item);
        }
      }

      // Prioritize main content / sidebar interactive cards BEFORE top nav/footer links!
      return [...mainItems, ...navItems].slice(0, maxItems);
    }, limit);
  } catch {
    return [];
  }
}

async function extractScrollContainers(page: Page): Promise<ScrollContainerInfo[]> {
  try {
    return await page.evaluate(() => {
      const results: ScrollContainerInfo[] = [];
      const docEl = document.scrollingElement || document.documentElement;
      if (docEl && docEl.scrollHeight > docEl.clientHeight + 40) {
        results.push({
          label: 'Page Window',
          x: Math.round(window.innerWidth / 2),
          y: Math.round(window.innerHeight / 2),
          scrollTop: Math.round(docEl.scrollTop),
          scrollHeight: Math.round(docEl.scrollHeight),
          clientHeight: Math.round(docEl.clientHeight),
          canScrollDown: docEl.scrollTop + docEl.clientHeight < docEl.scrollHeight - 20,
          canScrollUp: docEl.scrollTop > 20,
        });
      }

      const nodes = Array.from(document.querySelectorAll('div, aside, section, ul, nav, main'));
      for (const el of nodes) {
        if (results.length >= 6) break;
        const style = window.getComputedStyle(el);
        const oy = style.overflowY;
        if (oy !== 'auto' && oy !== 'scroll' && oy !== 'overlay') continue;
        if (el.scrollHeight <= el.clientHeight + 40) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 120 || rect.height < 120) continue;

        const firstLine = ((el as HTMLElement).innerText || '')
          .split('\n')
          .map((l) => l.trim())
          .find((l) => l.length >= 3);
        const label = (el.getAttribute('aria-label') || firstLine || 'Scrollable panel').slice(0, 60);

        results.push({
          label,
          x: Math.round(rect.left + Math.min(rect.width / 2, 160)),
          y: Math.round(rect.top + Math.min(rect.height / 2, 240)),
          scrollTop: Math.round(el.scrollTop),
          scrollHeight: Math.round(el.scrollHeight),
          clientHeight: Math.round(el.clientHeight),
          canScrollDown: el.scrollTop + el.clientHeight < el.scrollHeight - 15,
          canScrollUp: el.scrollTop > 15,
        });
      }
      return results;
    });
  } catch {
    return [];
  }
}

async function capturePageSnapshot(session: BrowserSession): Promise<BrowserPageSnapshot> {
  const page = await ensureActivePage(session);
  const meta = await syncSessionMeta(session);
  const [visibleText, interactiveElements, scrollContainers] = await Promise.all([
    extractVisibleText(page, 9000),
    extractInteractiveElements(page, 75),
    extractScrollContainers(page),
  ]);
  return {
    ok: true,
    url: meta.url,
    title: meta.title,
    visibleText,
    interactiveElements,
    scrollContainers,
  };
}

async function waitForPageUpdateAfterAction(
  page: Page,
  beforeText: string,
  beforeUrl: string,
  maxWaitMs = 3600
): Promise<{ pageChanged: boolean }> {
  const start = Date.now();
  await page.waitForLoadState('domcontentloaded', { timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(550);

  let changed = false;
  while (Date.now() - start < maxWaitMs) {
    const curUrl = page.url();
    const curText = await extractVisibleText(page, 6000);
    if (curUrl !== beforeUrl || curText !== beforeText) {
      changed = true;
      // Let any secondary async API cards / skeleton loaders settle cleanly
      await page.waitForLoadState('networkidle', { timeout: 1400 }).catch(() => {});
      await page.waitForTimeout(350);
      break;
    }
    await page.waitForTimeout(250);
  }

  if (!changed) {
    await page.waitForLoadState('networkidle', { timeout: 1200 }).catch(() => {});
  }
  return { pageChanged: changed };
}

export function getBrowserSessionStatus(userId: string): BrowserSessionStatus {
  const cleanId = sanitizeUserId(userId);
  const session = getLiveSession(cleanId);
  const saved = readSavedProfileMeta(cleanId);

  if (!session) {
    return {
      active: false,
      hasSavedProfile: Boolean(saved?.lastUrl),
      ...(saved?.lastUrl ? { lastSavedUrl: saved.lastUrl } : {}),
      userId: cleanId,
      url: '',
      title: '',
      awaitingHumanTakeover: false,
      lastActivityAt: null,
      idleTimeoutMs: BROWSER_IDLE_TIMEOUT_MS,
      viewport: { width: BROWSER_VIEWPORT_WIDTH, height: BROWSER_VIEWPORT_HEIGHT },
    };
  }

  return {
    active: true,
    hasSavedProfile: true,
    ...(saved?.lastUrl ? { lastSavedUrl: saved.lastUrl } : {}),
    userId: cleanId,
    url: session.lastUrl,
    title: session.lastTitle,
    awaitingHumanTakeover: session.awaitingHumanTakeover,
    takeoverReason: session.takeoverReason,
    resumePrompt: session.resumePrompt,
    resumeSenderPhone: session.resumeSenderPhone,
    lastActivityAt: session.lastActivityAt,
    idleTimeoutMs: BROWSER_IDLE_TIMEOUT_MS,
    viewport: { width: BROWSER_VIEWPORT_WIDTH, height: BROWSER_VIEWPORT_HEIGHT },
  };
}

export async function browserOpenUrl(
  userId: string,
  url: string
): Promise<{
  ok: boolean;
  url: string;
  title: string;
  textSummary: string;
  interactiveElements?: InteractiveElementInfo[];
  scrollContainers?: ScrollContainerInfo[];
  error?: string;
}> {
  const normalized = normalizeHttpUrl(url);
  if (!normalized.ok) {
    return { ok: false, url: '', title: '', textSummary: '', error: normalized.error };
  }

  try {
    const session = await getOrLaunchSession(userId);
    const page = await ensureActivePage(session);
    resetIdleTimer(session);

    await page.goto(normalized.url, { waitUntil: 'domcontentloaded', timeout: 22_000 });
    await page.waitForLoadState('networkidle', { timeout: 4_500 }).catch(() => {});

    const snap = await capturePageSnapshot(session);
    resetIdleTimer(session);

    return {
      ok: true,
      url: snap.url,
      title: snap.title,
      textSummary: snap.visibleText.slice(0, 4500),
      interactiveElements: snap.interactiveElements.slice(0, 45),
      scrollContainers: snap.scrollContainers,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, url: normalized.url, title: '', textSummary: '', error: message };
  }
}

export async function browserReadPage(userId: string): Promise<BrowserPageSnapshot> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return {
      ok: false,
      url: '',
      title: '',
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: 'No active browser session. Open a URL first.',
    };
  }

  try {
    resetIdleTimer(session);
    return await capturePageSnapshot(session);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: message,
    };
  }
}

async function pickBestVisibleMatch(
  locator: ReturnType<Page['locator']>
): Promise<{ loc: ReturnType<Page['locator']>; inMain: boolean } | null> {
  const total = Math.min(await locator.count().catch(() => 0), 12);
  if (total === 0) return null;

  let fallbackNav: ReturnType<Page['locator']> | null = null;

  for (let i = 0; i < total; i++) {
    const candidate = locator.nth(i);
    const visible = await candidate.isVisible().catch(() => false);
    if (!visible) continue;

    const meta = await candidate
      .evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        if (
          rect.width < 4 ||
          rect.height < 4 ||
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          Number(style.opacity) === 0
        ) {
          return null;
        }
        const inNav = Boolean(el.closest('header, nav, footer')) || rect.top < 110;
        return { inNav };
      })
      .catch(() => null);

    if (!meta) continue;
    if (!meta.inNav) {
      return { loc: candidate, inMain: true };
    }
    if (!fallbackNav) {
      fallbackNav = candidate;
    }
  }

  return fallbackNav ? { loc: fallbackNav, inMain: false } : null;
}

async function clickLocatorReliably(
  page: Page,
  loc: ReturnType<Page['locator']>,
  label: string
): Promise<{ ok: true; clicked: string } | null> {
  await loc.scrollIntoViewIfNeeded({ timeout: 2500 }).catch(() => {});
  try {
    await loc.click({ timeout: 2500 });
    return { ok: true, clicked: label };
  } catch {
    const box = await loc.boundingBox().catch(() => null);
    if (box && box.width >= 4 && box.height >= 4) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      return { ok: true, clicked: `${label}:box` };
    }
    return null;
  }
}

async function performSmartClickOnPage(
  page: Page,
  cleanTarget: string,
  coords?: { x?: number; y?: number }
): Promise<{ ok: boolean; clicked?: string; error?: string }> {
  if (typeof coords?.x === 'number' && typeof coords?.y === 'number') {
    const cx = Math.max(0, Math.min(BROWSER_VIEWPORT_WIDTH, Math.round(coords.x)));
    const cy = Math.max(0, Math.min(BROWSER_VIEWPORT_HEIGHT, Math.round(coords.y)));
    await page.mouse.click(cx, cy);
    return { ok: true, clicked: `coords(${cx},${cy})` };
  }

  // Normalize Indian phone variants so "+918073462013" or "91 8073462013" also matches "8073462013" on Jio/Airtel!
  const targetVariants: string[] = [cleanTarget];
  const digitsOnly = cleanTarget.replace(/\D/g, '');
  if (digitsOnly.length === 12 && digitsOnly.startsWith('91')) {
    targetVariants.push(digitsOnly.slice(2));
  } else if (digitsOnly.length >= 10 && digitsOnly !== cleanTarget) {
    targetVariants.push(digitsOnly.slice(-10));
  }

  for (const variant of targetVariants) {
    const strategies: Array<{ label: string; find: () => ReturnType<Page['locator']> }> = [
      { label: `radio["${variant}"]`, find: () => page.getByRole('radio', { name: variant }) },
      { label: `tab["${variant}"]`, find: () => page.getByRole('tab', { name: variant }) },
      { label: `button[exact="${variant}"]`, find: () => page.getByRole('button', { name: variant, exact: true }) },
      { label: `link[exact="${variant}"]`, find: () => page.getByRole('link', { name: variant, exact: true }) },
      { label: `text[exact="${variant}"]`, find: () => page.getByText(variant, { exact: true }) },
      { label: `button["${variant}"]`, find: () => page.getByRole('button', { name: variant }) },
      { label: `link["${variant}"]`, find: () => page.getByRole('link', { name: variant }) },
      { label: `text["${variant}"]`, find: () => page.getByText(variant) },
      { label: `selector(${variant})`, find: () => page.locator(variant) },
    ];

    let navFallback: { loc: ReturnType<Page['locator']>; label: string } | null = null;

    // Pass 1: Prefer VISIBLE matches inside main content/sidebar (skips hidden mobile DOM clones & top header links!)
    for (const strategy of strategies) {
      try {
        const picked = await pickBestVisibleMatch(strategy.find());
        if (!picked) continue;
        if (picked.inMain) {
          const clicked = await clickLocatorReliably(page, picked.loc, strategy.label);
          if (clicked) return clicked;
        } else if (!navFallback) {
          navFallback = { loc: picked.loc, label: strategy.label };
        }
      } catch {
        // try next strategy
      }
    }

    // Pass 2: DOM fallback for visible SPA cards/radio items in main content (skips hidden elements!)
    const domClicked = await page
      .evaluate((needle: string) => {
        const lower = needle.toLowerCase();
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
        let bestMain: HTMLElement | null = null;
        let bestMainLen = Infinity;
        let bestNav: HTMLElement | null = null;
        let bestNavLen = Infinity;

        while (walker.nextNode()) {
          const el = walker.currentNode as HTMLElement;
          const rect = el.getBoundingClientRect();
          if (rect.width < 4 || rect.height < 4) continue;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
            continue;
          }
          const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
          if (!txt || txt.length > 260) continue;
          if (!txt.toLowerCase().includes(lower)) continue;

          const inNav = Boolean(el.closest('header, nav, footer')) || rect.top < 110;
          if (!inNav && txt.length < bestMainLen) {
            bestMain = el;
            bestMainLen = txt.length;
          } else if (inNav && txt.length < bestNavLen) {
            bestNav = el;
            bestNavLen = txt.length;
          }
        }

        const best = bestMain || bestNav;
        if (!best) return null;

        // Walk up up to 6 ancestors looking for a visible radio/button/pointer card
        let clickable: HTMLElement = best;
        let cur: HTMLElement | null = best;
        for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
          const role = cur.getAttribute('role') || '';
          const tag = cur.tagName.toLowerCase();
          const cursor = window.getComputedStyle(cur).cursor;
          const radioInside = cur.querySelector('input[type="radio"], [role="radio"]') as HTMLElement | null;
          if (radioInside) {
            const rr = radioInside.getBoundingClientRect();
            if (rr.width >= 4 && rr.height >= 4) {
              clickable = radioInside;
              break;
            }
          }
          if (
            tag === 'button' ||
            tag === 'a' ||
            tag === 'label' ||
            role === 'radio' ||
            role === 'button' ||
            role === 'tab' ||
            cursor === 'pointer'
          ) {
            clickable = cur;
          }
          cur = cur.parentElement;
        }
        clickable.scrollIntoView({ block: 'center', inline: 'nearest' });
        clickable.click();
        const r = clickable.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      }, variant)
      .catch(() => null);

    if (domClicked) {
      if (domClicked.x > 0 && domClicked.y > 0) {
        await page.mouse.click(domClicked.x, domClicked.y).catch(() => {});
      }
      return { ok: true, clicked: `dom_card("${variant}")` };
    }

    // Pass 3: Fall back to visible navbar/footer match only if nothing matched in main content
    if (navFallback) {
      const clicked = await clickLocatorReliably(page, navFallback.loc, `${navFallback.label}:nav`);
      if (clicked) return clicked;
    }
  }

  return { ok: false, error: `Could not find clickable element matching "${cleanTarget}".` };
}

export async function browserClickByTextOrSelector(
  userId: string,
  target: string,
  opts?: { x?: number; y?: number; waitForChangeMs?: number }
): Promise<BrowserPageSnapshot & { clicked?: string; pageChanged?: boolean }> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return {
      ok: false,
      url: '',
      title: '',
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: 'No active browser session. Open a URL first.',
    };
  }

  const cleanTarget = String(target || '').trim();
  if (!cleanTarget && (typeof opts?.x !== 'number' || typeof opts?.y !== 'number')) {
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: 'Click target or (x, y) coordinates are required.',
    };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);

    const beforeUrl = page.url();
    const beforeText = await extractVisibleText(page, 6000);

    const clickRes = await performSmartClickOnPage(page, cleanTarget, { x: opts?.x, y: opts?.y });
    if (!clickRes.ok) {
      const snap = await capturePageSnapshot(session);
      return { ...snap, ok: false, error: clickRes.error };
    }

    const waitMs = Math.max(800, Math.min(6000, Number(opts?.waitForChangeMs) || 3600));
    const { pageChanged } = await waitForPageUpdateAfterAction(page, beforeText, beforeUrl, waitMs);

    // If first click landed on text inside a custom radio card and didn't change DOM, try clicking the radio circle/card via DOM!
    let finalChanged = pageChanged;
    if (!pageChanged && cleanTarget && typeof opts?.x !== 'number') {
      const retryDigits = cleanTarget.replace(/\D/g, '');
      const needle = retryDigits.length >= 10 ? retryDigits.slice(-10) : cleanTarget;
      const retried = await page
        .evaluate((term: string) => {
          const all = Array.from(document.querySelectorAll('div, li, label, section, article'));
          const card = all.find((el) => {
            const txt = ((el as HTMLElement).innerText || '').trim();
            const r = el.getBoundingClientRect();
            return (
              txt.toLowerCase().includes(term.toLowerCase()) &&
              txt.length <= 160 &&
              r.width >= 100 &&
              r.width <= 460 &&
              r.height >= 40 &&
              r.height <= 180
            );
          });
          if (!card) return null;
          card.scrollIntoView({ block: 'center' });
          const radio = card.querySelector('input[type="radio"], [role="radio"], svg, span[class*="radio" i]') as HTMLElement | null;
          const targetEl = radio || (card as HTMLElement);
          const rect = targetEl.getBoundingClientRect();
          targetEl.click();
          return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
        }, needle)
        .catch(() => null);

      if (retried && retried.x > 0 && retried.y > 0) {
        await page.mouse.click(retried.x, retried.y).catch(() => {});
        const secondWait = await waitForPageUpdateAfterAction(page, beforeText, beforeUrl, 2800);
        finalChanged = secondWait.pageChanged;
      }
    }

    const snap = await capturePageSnapshot(session);
    resetIdleTimer(session);

    return {
      ...snap,
      ok: true,
      clicked: clickRes.clicked,
      pageChanged: finalChanged,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: message,
    };
  }
}

/**
 * High-speed sequential SPA crawler: clicks through a list of items (e.g. linked Jio/Airtel numbers,
 * tabs, orders, accounts), waits for the dashboard panel to update for EACH item, optionally clicks
 * a sub-action (like "View plan"), and returns every item's fresh view in a single tool call!
 */
export async function browserClickEachAndRead(
  userId: string,
  targets: string[],
  opts?: { waitForChangeMs?: number; subClickText?: string }
): Promise<{
  ok: boolean;
  url: string;
  title: string;
  results: Array<{
    target: string;
    ok: boolean;
    clicked?: string;
    pageChanged?: boolean;
    url: string;
    visibleText: string;
    subClickText?: string;
    subVisibleText?: string;
    error?: string;
  }>;
  error?: string;
}> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return {
      ok: false,
      url: '',
      title: '',
      results: [],
      error: 'No active browser session. Open a URL first.',
    };
  }

  const cleanTargets = (targets || [])
    .map((t) => String(t || '').trim())
    .filter(Boolean)
    .slice(0, 12);

  if (cleanTargets.length === 0) {
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      results: [],
      error: 'At least one target item is required.',
    };
  }

  const waitMs = Math.max(1200, Math.min(5000, Number(opts?.waitForChangeMs) || 3500));
  const subClick = String(opts?.subClickText || '').trim();
  const results: Array<{
    target: string;
    ok: boolean;
    clicked?: string;
    pageChanged?: boolean;
    url: string;
    visibleText: string;
    subClickText?: string;
    subVisibleText?: string;
    error?: string;
  }> = [];

  for (const target of cleanTargets) {
    const res = await browserClickByTextOrSelector(userId, target, { waitForChangeMs: waitMs });
    let subVisibleText: string | undefined;

    if (res.ok && subClick) {
      const preSubUrl = res.url;
      const subRes = await browserClickByTextOrSelector(userId, subClick, { waitForChangeMs: 2800 });
      if (subRes.ok) {
        subVisibleText = subRes.visibleText.slice(0, 2600);
        // Navigate back if sub-click changed URL so the next item in the sidebar is reachable again
        if (subRes.url && subRes.url !== preSubUrl) {
          await browserGoBack(userId);
          await new Promise((r) => setTimeout(r, 700));
        }
      }
    }

    results.push({
      target,
      ok: res.ok,
      clicked: res.clicked,
      pageChanged: res.pageChanged,
      url: res.url,
      visibleText: res.visibleText.slice(0, 3200),
      ...(subClick && subVisibleText ? { subClickText: subClick, subVisibleText } : {}),
      ...(res.error ? { error: res.error } : {}),
    });
  }

  const meta = await syncSessionMeta(session);
  return {
    ok: true,
    url: meta.url,
    title: meta.title,
    results,
  };
}

export async function browserFillField(
  userId: string,
  labelOrSelector: string,
  value: string
): Promise<{ ok: boolean; url: string; title: string; filled?: string; error?: string }> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return { ok: false, url: '', title: '', error: 'No active browser session. Open a URL first.' };
  }

  const target = String(labelOrSelector || '').trim();
  if (!target) {
    return { ok: false, url: session.lastUrl, title: session.lastTitle, error: 'Field label or selector is required.' };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);

    const strategies: Array<{ label: string; find: () => ReturnType<Page['locator']> }> = [
      { label: `label["${target}"]`, find: () => page.getByLabel(target).first() },
      { label: `placeholder["${target}"]`, find: () => page.getByPlaceholder(target).first() },
      { label: `textbox["${target}"]`, find: () => page.getByRole('textbox', { name: target }).first() },
      { label: `selector(${target})`, find: () => page.locator(target).first() },
    ];

    let matchedLabel = '';
    for (const strategy of strategies) {
      try {
        const loc = strategy.find();
        const count = await loc.count();
        if (count > 0) {
          await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
          await loc.click({ timeout: 4000 }).catch(() => {});
          // Never log `value` — may contain OTPs or credentials
          await loc.fill(String(value ?? ''), { timeout: 8000 });
          matchedLabel = strategy.label;
          break;
        }
      } catch {
        // try next strategy
      }
    }

    if (!matchedLabel) {
      return {
        ok: false,
        url: session.lastUrl,
        title: session.lastTitle,
        error: `Could not find input field matching "${target}".`,
      };
    }

    const meta = await syncSessionMeta(session);
    resetIdleTimer(session);
    return { ok: true, url: meta.url, title: meta.title, filled: matchedLabel };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, url: session.lastUrl, title: session.lastTitle, error: message };
  }
}

export async function browserClickCoords(
  userId: string,
  x: number,
  y: number
): Promise<{ ok: boolean; url: string; title: string; error?: string }> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return { ok: false, url: '', title: '', error: 'No active browser session.' };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);

    const clampedX = Math.max(0, Math.min(BROWSER_VIEWPORT_WIDTH, Math.round(Number(x) || 0)));
    const clampedY = Math.max(0, Math.min(BROWSER_VIEWPORT_HEIGHT, Math.round(Number(y) || 0)));

    await page.mouse.click(clampedX, clampedY);
    await page.waitForTimeout(350);
    const meta = await syncSessionMeta(session);
    resetIdleTimer(session);

    return { ok: true, url: meta.url, title: meta.title };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, url: session.lastUrl, title: session.lastTitle, error: message };
  }
}

export async function browserTypeHuman(
  userId: string,
  text: string
): Promise<{ ok: boolean; url: string; title: string; error?: string }> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return { ok: false, url: '', title: '', error: 'No active browser session.' };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);
    // Never log `text` — may contain OTPs or passwords
    const str = String(text ?? '');
    if (str.length > 0) {
      await page.keyboard.type(str, { delay: 18 });
    }
    const meta = await syncSessionMeta(session);
    resetIdleTimer(session);
    return { ok: true, url: meta.url, title: meta.title };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, url: session.lastUrl, title: session.lastTitle, error: message };
  }
}

export async function browserPressKey(
  userId: string,
  key: string
): Promise<BrowserPageSnapshot> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return {
      ok: false,
      url: '',
      title: '',
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: 'No active browser session.',
    };
  }

  const rawKey = String(key || '').trim();
  if (!rawKey) {
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: 'Key is required.',
    };
  }

  const keyAliases: Record<string, string> = {
    enter: 'Enter',
    return: 'Enter',
    backspace: 'Backspace',
    tab: 'Tab',
    escape: 'Escape',
    esc: 'Escape',
    delete: 'Delete',
    space: 'Space',
    ' ': 'Space',
    arrowup: 'ArrowUp',
    arrowdown: 'ArrowDown',
    arrowleft: 'ArrowLeft',
    arrowright: 'ArrowRight',
    home: 'Home',
    end: 'End',
    pageup: 'PageUp',
    pagedown: 'PageDown',
  };
  const resolvedKey = keyAliases[rawKey.toLowerCase()] || rawKey;

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);
    await page.keyboard.press(resolvedKey);
    await page.waitForTimeout(450);
    const snap = await capturePageSnapshot(session);
    resetIdleTimer(session);
    return snap;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: message,
    };
  }
}

export async function browserScroll(
  userId: string,
  deltaY: number,
  opts?: { x?: number; y?: number; containerText?: string }
): Promise<BrowserPageSnapshot> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return {
      ok: false,
      url: '',
      title: '',
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: 'No active browser session.',
    };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);
    const dy = Number.isFinite(Number(deltaY)) ? Number(deltaY) : 500;

    let scrolledContainer = false;
    if (opts?.containerText) {
      const needle = opts.containerText.toLowerCase();
      scrolledContainer = await page
        .evaluate(
          ({ term, amount }) => {
            const nodes = Array.from(document.querySelectorAll('div, aside, section, ul, nav, main'));
            for (const el of nodes) {
              if (el.scrollHeight <= el.clientHeight + 20) continue;
              const txt = ((el as HTMLElement).innerText || '').toLowerCase();
              const aria = (el.getAttribute('aria-label') || '').toLowerCase();
              if (txt.includes(term) || aria.includes(term)) {
                el.scrollBy({ top: amount, behavior: 'instant' as ScrollBehavior });
                return true;
              }
            }
            return false;
          },
          { term: needle, amount: dy }
        )
        .catch(() => false);
    }

    if (!scrolledContainer) {
      if (typeof opts?.x === 'number' && typeof opts?.y === 'number') {
        await page.mouse.move(
          Math.max(0, Math.min(BROWSER_VIEWPORT_WIDTH, Math.round(opts.x))),
          Math.max(0, Math.min(BROWSER_VIEWPORT_HEIGHT, Math.round(opts.y)))
        );
      }
      await page.mouse.wheel(0, dy);
    }

    await page.waitForTimeout(400);
    const snap = await capturePageSnapshot(session);
    resetIdleTimer(session);
    return snap;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: message,
    };
  }
}

export async function browserWait(userId: string, ms = 2000): Promise<BrowserPageSnapshot> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return {
      ok: false,
      url: '',
      title: '',
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: 'No active browser session.',
    };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);
    const clamped = Math.max(400, Math.min(6000, Math.round(Number(ms) || 2000)));
    await page.waitForTimeout(clamped);
    await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
    return await capturePageSnapshot(session);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: message,
    };
  }
}

export async function browserGoBack(userId: string): Promise<BrowserPageSnapshot> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return {
      ok: false,
      url: '',
      title: '',
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: 'No active browser session.',
    };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);
    await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
    const snap = await capturePageSnapshot(session);
    resetIdleTimer(session);
    return snap;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: message,
    };
  }
}

export async function browserReload(
  userId: string
): Promise<{ ok: boolean; url: string; title: string; error?: string }> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return { ok: false, url: '', title: '', error: 'No active browser session.' };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20_000 });
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
    const meta = await syncSessionMeta(session);
    resetIdleTimer(session);
    return { ok: true, url: meta.url, title: meta.title };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, url: session.lastUrl, title: session.lastTitle, error: message };
  }
}

export async function browserGetScreenshotJpeg(userId: string): Promise<Buffer | null> {
  const session = getLiveSession(userId);
  if (!session) return null;

  if (session.screenshotInFlight) {
    return session.screenshotInFlight;
  }

  const task = (async () => {
    try {
      const page = await ensureActivePage(session);
      const buf = await page.screenshot({
        type: 'jpeg',
        quality: 70,
        timeout: 8000,
      });
      await syncSessionMeta(session);
      return Buffer.from(buf);
    } catch {
      return null;
    } finally {
      session.screenshotInFlight = undefined;
    }
  })();

  session.screenshotInFlight = task;
  return task;
}

export async function browserInspectWithVision(
  userId: string,
  question: string,
  openaiApiKey: string
): Promise<{ ok: boolean; url: string; title: string; analysis?: string; error?: string }> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return { ok: false, url: '', title: '', error: 'No active browser session. Open a URL first.' };
  }
  if (!openaiApiKey) {
    return { ok: false, url: session.lastUrl, title: session.lastTitle, error: 'OpenAI API key missing.' };
  }

  try {
    const jpeg = await browserGetScreenshotJpeg(userId);
    if (!jpeg) {
      return { ok: false, url: session.lastUrl, title: session.lastTitle, error: 'Failed to capture browser screenshot.' };
    }

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiApiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o',
        temperature: 0.1,
        max_tokens: 700,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `You are inspecting a live 1280x800 browser screenshot for Qone. Be 100% factual and precise — identify which account/tab/radio button is currently selected vs unselected, list all visible clickable elements/numbers/buttons, and answer:\n${question || 'Describe what is on screen, which account/item is currently selected, and what clickable items are visible.'}`,
              },
              {
                type: 'image_url',
                image_url: { url: `data:image/jpeg;base64,${jpeg.toString('base64')}` },
              },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      return {
        ok: false,
        url: session.lastUrl,
        title: session.lastTitle,
        error: `Vision HTTP ${res.status}`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const analysis = data.choices?.[0]?.message?.content?.trim() || '';
    const meta = await syncSessionMeta(session);
    return { ok: true, url: meta.url, title: meta.title, analysis };
  } catch (err) {
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function browserRequestHumanTakeover(
  userId: string,
  params: { reason: string; resumePrompt: string; senderPhone?: string }
): Promise<{ ok: boolean; status: BrowserSessionStatus; error?: string }> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return {
      ok: false,
      status: getBrowserSessionStatus(userId),
      error: 'No active browser session to hand over. Open a URL first.',
    };
  }

  session.awaitingHumanTakeover = true;
  session.takeoverReason = String(params.reason || 'Please complete login/OTP on the live browser.').trim();
  session.resumePrompt = String(params.resumePrompt || '').trim();
  session.resumeSenderPhone = params.senderPhone ? String(params.senderPhone).trim() : undefined;
  await syncSessionMeta(session);
  resetIdleTimer(session);

  return {
    ok: true,
    status: getBrowserSessionStatus(userId),
  };
}

export async function browserCompleteHumanTakeover(userId: string): Promise<{
  ok: boolean;
  resumePrompt?: string;
  senderPhone?: string;
  url: string;
  title: string;
  visibleText: string;
  error?: string;
}> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return {
      ok: false,
      url: '',
      title: '',
      visibleText: '',
      error: 'No active browser session.',
    };
  }

  const resumePrompt = session.resumePrompt;
  const senderPhone = session.resumeSenderPhone;

  session.awaitingHumanTakeover = false;
  session.takeoverReason = undefined;
  session.resumePrompt = undefined;
  session.resumeSenderPhone = undefined;
  resetIdleTimer(session);

  try {
    const page = await ensureActivePage(session);
    const meta = await syncSessionMeta(session);
    const visibleText = await extractVisibleText(page, 8000);
    return {
      ok: true,
      resumePrompt,
      senderPhone,
      url: meta.url,
      title: meta.title,
      visibleText,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      resumePrompt,
      senderPhone,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      error: message,
    };
  }
}

export async function browserVaultAutofillLogin(
  userId: string,
  vaultEntry: VaultLogin,
  submit = true
): Promise<BrowserPageSnapshot & { filledUsername?: boolean; filledPassword?: boolean; submitted?: boolean }> {
  const session = await getOrRestoreSession(userId);
  if (!session) {
    return {
      ok: false,
      url: '',
      title: '',
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: 'No active browser session. Call browser_open_url on the portal login page first.',
    };
  }

  const allowedOrigin = normalizeVaultOrigin(vaultEntry.origin);
  if (!allowedOrigin) {
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: 'Vault entry does not have a valid http(s) origin.',
    };
  }

  const secret = decryptVaultSecret(vaultEntry.passwordEncrypted);
  if (!secret) {
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: 'Vault entry has no encrypted password saved. Re-save it in Qone Settings -> Browser Vault.',
    };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);
    const currentOrigin = normalizeVaultOrigin(page.url());
    if (!currentOrigin || currentOrigin !== allowedOrigin) {
      return {
        ok: false,
        url: page.url(),
        title: session.lastTitle,
        visibleText: '',
        interactiveElements: [],
        scrollContainers: [],
        error: `Origin lock blocked autofill: active page is "${currentOrigin || 'unknown'}", but vault entry "${vaultEntry.alias}" is locked strictly to "${allowedOrigin}".`,
      };
    }

    const beforeUrl = page.url();
    const beforeText = await extractVisibleText(page, 4000);
    let filledUsername = false;
    let filledPassword = false;
    let submitted = false;

    const userSelectors = [
      'input[type="email"]',
      'input[autocomplete="username"]',
      'input[name*="email" i]',
      'input[name*="user" i]',
      'input[name*="login" i]',
      'input[type="tel"]',
      'input[type="text"]',
    ];
    for (const sel of userSelectors) {
      const picked = await pickBestVisibleMatch(page.locator(sel));
      if (picked) {
        await picked.loc.fill(vaultEntry.username, { timeout: 4000 });
        filledUsername = true;
        break;
      }
    }

    const passPicked = await pickBestVisibleMatch(page.locator('input[type="password"]'));
    if (passPicked) {
      // Filled strictly in server memory — NEVER logged or returned to LLM!
      await passPicked.loc.fill(secret, { timeout: 4000 });
      filledPassword = true;
    }

    if (submit && (filledUsername || filledPassword)) {
      const submitSelectors = [
        'button[type="submit"]',
        'input[type="submit"]',
        'button:has-text("Sign in")',
        'button:has-text("Log in")',
        'button:has-text("Login")',
        'button:has-text("Continue")',
      ];
      for (const sel of submitSelectors) {
        const picked = await pickBestVisibleMatch(page.locator(sel));
        if (picked) {
          await picked.loc.click({ timeout: 3000 }).catch(() => {});
          submitted = true;
          break;
        }
      }
      if (!submitted) {
        await page.keyboard.press('Enter').catch(() => {});
        submitted = true;
      }
      await waitForPageUpdateAfterAction(page, beforeText, beforeUrl, 4000);
    }

    const snap = await capturePageSnapshot(session);
    resetIdleTimer(session);
    return { ...snap, ok: filledUsername || filledPassword, filledUsername, filledPassword, submitted };
  } catch (err) {
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      interactiveElements: [],
      scrollContainers: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function browserCloseSession(userId: string): Promise<{ ok: boolean }> {
  const cleanId = sanitizeUserId(userId);
  const { sessions } = getStore();
  const session = sessions.get(cleanId);
  if (!session) return { ok: true };

  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
    session.idleTimer = undefined;
  }
  sessions.delete(cleanId);

  try {
    await session.context.close();
  } catch {
    // already closed
  }
  return { ok: true };
}
