import fs from 'fs';
import path from 'path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { sanitizeUserId } from './tenants';

export const BROWSER_VIEWPORT_WIDTH = 1280;
export const BROWSER_VIEWPORT_HEIGHT = 800;
export const BROWSER_IDLE_TIMEOUT_MS = 600_000; // 10 minutes -> 0 MB idle RAM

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
    if (url && url !== 'about:blank') session.lastUrl = url;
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

    const profileDir = path.join(PROFILES_ROOT, cleanId);
    fs.mkdirSync(profileDir, { recursive: true });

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
      newPage.setViewportSize({
        width: BROWSER_VIEWPORT_WIDTH,
        height: BROWSER_VIEWPORT_HEIGHT,
      }).catch(() => {});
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

async function extractInteractiveElements(page: Page, limit = 40): Promise<InteractiveElementInfo[]> {
  try {
    return await page.evaluate((maxItems: number) => {
      const selector = [
        'a[href]',
        'button',
        'input:not([type="hidden"])',
        'textarea',
        'select',
        '[role="button"]',
        '[role="link"]',
        '[role="tab"]',
      ].join(',');

      const nodes = Array.from(document.querySelectorAll(selector));
      const results: InteractiveElementInfo[] = [];
      const seen = new Set<string>();

      for (const el of nodes) {
        if (results.length >= maxItems) break;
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
          .slice(0, 100);
        const placeholder = (el.getAttribute('placeholder') || '').trim().slice(0, 80);
        const ariaLabel = (el.getAttribute('aria-label') || '').trim().slice(0, 80);
        const name = (el.getAttribute('name') || '').trim().slice(0, 60);
        const type = (el.getAttribute('type') || '').trim().slice(0, 30);
        const role = (el.getAttribute('role') || '').trim().slice(0, 30);
        const href = tag === 'a' ? (el.getAttribute('href') || '').trim().slice(0, 140) : '';

        if (!text && !placeholder && !ariaLabel && !name) continue;
        const dedupeKey = `${tag}|${text}|${placeholder}|${ariaLabel}|${name}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        results.push({
          tag,
          ...(role ? { role } : {}),
          ...(type ? { type } : {}),
          text,
          ...(placeholder ? { placeholder } : {}),
          ...(ariaLabel ? { ariaLabel } : {}),
          ...(name ? { name } : {}),
          ...(href ? { href } : {}),
        });
      }

      return results;
    }, limit);
  } catch {
    return [];
  }
}

export function getBrowserSessionStatus(userId: string): BrowserSessionStatus {
  const cleanId = sanitizeUserId(userId);
  const session = getLiveSession(cleanId);
  if (!session) {
    return {
      active: false,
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
): Promise<{ ok: boolean; url: string; title: string; textSummary: string; error?: string }> {
  const normalized = normalizeHttpUrl(url);
  if (!normalized.ok) {
    return { ok: false, url: '', title: '', textSummary: '', error: normalized.error };
  }

  try {
    const session = await getOrLaunchSession(userId);
    const page = await ensureActivePage(session);
    resetIdleTimer(session);

    await page.goto(normalized.url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => {});

    const meta = await syncSessionMeta(session);
    const textSummary = await extractVisibleText(page, 2500);
    resetIdleTimer(session);

    return {
      ok: true,
      url: meta.url,
      title: meta.title,
      textSummary,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, url: normalized.url, title: '', textSummary: '', error: message };
  }
}

export async function browserReadPage(userId: string): Promise<{
  ok: boolean;
  url: string;
  title: string;
  visibleText: string;
  interactiveElements: InteractiveElementInfo[];
  error?: string;
}> {
  const session = getLiveSession(userId);
  if (!session) {
    return {
      ok: false,
      url: '',
      title: '',
      visibleText: '',
      interactiveElements: [],
      error: 'No active browser session. Open a URL first.',
    };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);
    const meta = await syncSessionMeta(session);
    const [visibleText, interactiveElements] = await Promise.all([
      extractVisibleText(page, 8000),
      extractInteractiveElements(page, 40),
    ]);

    return {
      ok: true,
      url: meta.url,
      title: meta.title,
      visibleText,
      interactiveElements,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      url: session.lastUrl,
      title: session.lastTitle,
      visibleText: '',
      interactiveElements: [],
      error: message,
    };
  }
}

export async function browserClickByTextOrSelector(
  userId: string,
  target: string
): Promise<{ ok: boolean; url: string; title: string; clicked?: string; error?: string }> {
  const session = getLiveSession(userId);
  if (!session) {
    return { ok: false, url: '', title: '', error: 'No active browser session. Open a URL first.' };
  }

  const cleanTarget = String(target || '').trim();
  if (!cleanTarget) {
    return { ok: false, url: session.lastUrl, title: session.lastTitle, error: 'Click target is required.' };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);

    const strategies: Array<{ label: string; find: () => ReturnType<Page['locator']> }> = [
      { label: `button[exact="${cleanTarget}"]`, find: () => page.getByRole('button', { name: cleanTarget, exact: true }).first() },
      { label: `link[exact="${cleanTarget}"]`, find: () => page.getByRole('link', { name: cleanTarget, exact: true }).first() },
      { label: `text[exact="${cleanTarget}"]`, find: () => page.getByText(cleanTarget, { exact: true }).first() },
      { label: `button["${cleanTarget}"]`, find: () => page.getByRole('button', { name: cleanTarget }).first() },
      { label: `link["${cleanTarget}"]`, find: () => page.getByRole('link', { name: cleanTarget }).first() },
      { label: `text["${cleanTarget}"]`, find: () => page.getByText(cleanTarget).first() },
      { label: `selector(${cleanTarget})`, find: () => page.locator(cleanTarget).first() },
    ];

    let matchedLabel = '';
    for (const strategy of strategies) {
      try {
        const loc = strategy.find();
        const count = await loc.count();
        if (count > 0) {
          await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
          await loc.click({ timeout: 8000 });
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
        error: `Could not find clickable element matching "${cleanTarget}".`,
      };
    }

    await page.waitForLoadState('domcontentloaded', { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(500);
    const meta = await syncSessionMeta(session);
    resetIdleTimer(session);

    return { ok: true, url: meta.url, title: meta.title, clicked: matchedLabel };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, url: session.lastUrl, title: session.lastTitle, error: message };
  }
}

export async function browserFillField(
  userId: string,
  labelOrSelector: string,
  value: string
): Promise<{ ok: boolean; url: string; title: string; filled?: string; error?: string }> {
  const session = getLiveSession(userId);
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
  const session = getLiveSession(userId);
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
  const session = getLiveSession(userId);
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
): Promise<{ ok: boolean; url: string; title: string; error?: string }> {
  const session = getLiveSession(userId);
  if (!session) {
    return { ok: false, url: '', title: '', error: 'No active browser session.' };
  }

  const rawKey = String(key || '').trim();
  if (!rawKey) {
    return { ok: false, url: session.lastUrl, title: session.lastTitle, error: 'Key is required.' };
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
    await page.waitForTimeout(250);
    const meta = await syncSessionMeta(session);
    resetIdleTimer(session);
    return { ok: true, url: meta.url, title: meta.title };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, url: session.lastUrl, title: session.lastTitle, error: message };
  }
}

export async function browserScroll(
  userId: string,
  deltaY: number
): Promise<{ ok: boolean; url: string; title: string; error?: string }> {
  const session = getLiveSession(userId);
  if (!session) {
    return { ok: false, url: '', title: '', error: 'No active browser session.' };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);
    const dy = Number.isFinite(Number(deltaY)) ? Number(deltaY) : 320;
    await page.mouse.wheel(0, dy);
    await page.waitForTimeout(150);
    const meta = await syncSessionMeta(session);
    resetIdleTimer(session);
    return { ok: true, url: meta.url, title: meta.title };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, url: session.lastUrl, title: session.lastTitle, error: message };
  }
}

export async function browserGoBack(
  userId: string
): Promise<{ ok: boolean; url: string; title: string; error?: string }> {
  const session = getLiveSession(userId);
  if (!session) {
    return { ok: false, url: '', title: '', error: 'No active browser session.' };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);
    await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
    const meta = await syncSessionMeta(session);
    resetIdleTimer(session);
    return { ok: true, url: meta.url, title: meta.title };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, url: session.lastUrl, title: session.lastTitle, error: message };
  }
}

export async function browserReload(
  userId: string
): Promise<{ ok: boolean; url: string; title: string; error?: string }> {
  const session = getLiveSession(userId);
  if (!session) {
    return { ok: false, url: '', title: '', error: 'No active browser session.' };
  }

  try {
    const page = await ensureActivePage(session);
    resetIdleTimer(session);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20_000 });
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

export async function browserRequestHumanTakeover(
  userId: string,
  params: { reason: string; resumePrompt: string; senderPhone?: string }
): Promise<{ ok: boolean; status: BrowserSessionStatus; error?: string }> {
  const session = getLiveSession(userId);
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
  const session = getLiveSession(userId);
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
