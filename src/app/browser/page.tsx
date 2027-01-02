'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  CornerDownLeft,
  Delete,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Keyboard,
  Loader2,
  Lock,
  Monitor,
  Power,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';

interface BrowserStatus {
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

interface VaultLoginItem {
  id: string;
  alias: string;
  origin: string;
  username: string;
  passwordMasked: string;
  hasEncryptedSecret: boolean;
  createdAt: string;
}

interface ClickRipple {
  id: number;
  pctX: number;
  pctY: number;
}

const VIEWPORT_W = 1280;
const VIEWPORT_H = 800;

const EVERYDAY_APPS_PORTALS = [
  {
    name: 'AbhiBus',
    url: 'https://www.abhibus.com',
    subtitle: 'Bus tickets & live tracking',
  },
  {
    name: 'RedBus',
    url: 'https://www.redbus.in',
    subtitle: 'Bus tickets & RedCare',
  },
  {
    name: 'Swiggy',
    url: 'https://www.swiggy.com',
    subtitle: 'Food & Instamart',
  },
  {
    name: 'Zomato',
    url: 'https://www.zomato.com',
    subtitle: 'Delivery & dining',
  },
  {
    name: 'Blinkit',
    url: 'https://blinkit.com',
    subtitle: '10-min groceries',
  },
  {
    name: 'Amazon',
    url: 'https://www.amazon.in/gp/css/order-history',
    subtitle: 'Orders & returns',
  },
  {
    name: 'IRCTC',
    url: 'https://www.irctc.co.in',
    subtitle: 'Rail bookings & PNR',
  },
  {
    name: 'MakeMyTrip',
    url: 'https://www.makemytrip.com',
    subtitle: 'Flights & hotels',
  },
  {
    name: 'Uber',
    url: 'https://m.uber.com',
    subtitle: 'Rides & receipts',
  },
];

const TELECOM_PORTALS = [
  {
    name: 'MyJio',
    url: 'https://www.jio.com/selfcare/login/',
    subtitle: 'Mobile & JioFiber',
  },
  {
    name: 'Airtel',
    url: 'https://www.airtel.in/myaccount/',
    subtitle: 'Postpaid & broadband',
  },
  {
    name: 'Vi',
    url: 'https://www.myvi.in/account',
    subtitle: 'Plans & recharge',
  },
  {
    name: 'BSNL',
    url: 'https://portal.bsnl.in/',
    subtitle: 'Bharat Fiber & bills',
  },
  {
    name: 'ACT Fibernet',
    url: 'https://www.actcorp.in/my-account',
    subtitle: 'Broadband account',
  },
  {
    name: 'Tata Play',
    url: 'https://www.tataplay.com/my-account',
    subtitle: 'DTH packs & Binge',
  },
];

const WORK_PORTALS = [
  {
    name: 'Zoho',
    url: 'https://accounts.zoho.com/signin',
    subtitle: 'CRM, Books & billing',
  },
  {
    name: 'AWS Console',
    url: 'https://console.aws.amazon.com/',
    subtitle: 'Cloud & billing portal',
  },
  {
    name: 'LinkedIn',
    url: 'https://www.linkedin.com/login',
    subtitle: 'Leads & outreach',
  },
];

function normalizeOrigin(raw?: string | null): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export default function LiveBrowserPage() {
  const [status, setStatus] = useState<BrowserStatus | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [customLaunchUrl, setCustomLaunchUrl] = useState('');
  const [quickTypeText, setQuickTypeText] = useState('');
  const [maskInput, setMaskInput] = useState(false);

  const [vaultLogins, setVaultLogins] = useState<VaultLoginItem[]>([]);
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false);
  const [vaultBusyId, setVaultBusyId] = useState<string | null>(null);
  const [vaultFeedback, setVaultFeedback] = useState<{
    ok: boolean;
    alias: string;
    origin: string;
    message: string;
  } | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [handbackResult, setHandbackResult] = useState<{
    reply: string | null;
    sentToWhatsApp: boolean;
    message: string;
  } | null>(null);

  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  const [viewportFocused, setViewportFocused] = useState(false);
  const [ripples, setRipples] = useState<ClickRipple[]>([]);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const vaultMenuRef = useRef<HTMLDivElement | null>(null);
  const urlFocusedRef = useRef(false);
  const lastWheelAtRef = useRef(0);
  const lastObjectUrlRef = useRef<string | null>(null);
  const frameInFlightRef = useRef(false);

  const fetchVaultLogins = useCallback(async () => {
    try {
      const res = await fetch('/api/workspace', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        workspace?: { vaultLogins?: VaultLoginItem[] };
      };
      if (data.ok && Array.isArray(data.workspace?.vaultLogins)) {
        setVaultLogins(data.workspace.vaultLogins);
      }
    } catch {
      // transient network error; ignore silently
    }
  }, []);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/browser', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { ok?: boolean; status?: BrowserStatus };
      if (data.ok && data.status) {
        setStatus(data.status);
        if (!urlFocusedRef.current && data.status.url) {
          setUrlInput(data.status.url);
        }
        if (!data.status.active) {
          setFrameSrc(null);
        }
      }
    } catch {
      // transient network error; next poll will retry
    }
  }, []);

  const fetchFrame = useCallback(async () => {
    if (frameInFlightRef.current) return;
    frameInFlightRef.current = true;
    try {
      const res = await fetch(`/api/browser?screenshot=1&t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) {
        if (res.status === 404) {
          setFrameSrc(null);
        }
        return;
      }
      const blob = await res.blob();
      const nextUrl = URL.createObjectURL(blob);
      const prevUrl = lastObjectUrlRef.current;
      lastObjectUrlRef.current = nextUrl;
      setFrameSrc(nextUrl);
      if (prevUrl) {
        setTimeout(() => URL.revokeObjectURL(prevUrl), 1500);
      }
    } catch {
      // ignore transient poll failures
    } finally {
      frameInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
    void fetchVaultLogins();
    const statusTimer = setInterval(() => {
      void fetchStatus();
    }, 3000);
    return () => clearInterval(statusTimer);
  }, [fetchStatus, fetchVaultLogins]);

  useEffect(() => {
    if (!status?.active) return;
    void fetchFrame();
    const frameTimer = setInterval(() => {
      void fetchFrame();
    }, 900);
    return () => clearInterval(frameTimer);
  }, [status?.active, fetchFrame]);

  useEffect(() => {
    return () => {
      if (lastObjectUrlRef.current) {
        URL.revokeObjectURL(lastObjectUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!vaultMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (vaultMenuRef.current && !vaultMenuRef.current.contains(e.target as Node)) {
        setVaultMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setVaultMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [vaultMenuOpen]);

  const postAction = useCallback(
    async (payload: Record<string, unknown>, actionLabel?: string) => {
      setErrorMsg(null);
      if (actionLabel) setBusyAction(actionLabel);
      try {
        const res = await fetch('/api/browser', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          status?: BrowserStatus;
          reply?: string | null;
          sentToWhatsApp?: boolean;
          handedBack?: boolean;
        };
        if (data.status) {
          setStatus(data.status);
          if (!urlFocusedRef.current && data.status.url) {
            setUrlInput(data.status.url);
          }
        }
        if (!res.ok || data.ok === false) {
          setErrorMsg(data.error || 'Browser action failed.');
          return data;
        }
        if (payload.action === 'close') {
          setFrameSrc(null);
          setUrlInput('');
          setVaultFeedback(null);
        } else if (data.status?.active) {
          setTimeout(() => {
            void fetchFrame();
          }, 180);
        }
        return data;
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Network error');
        return null;
      } finally {
        if (actionLabel) setBusyAction(null);
      }
    },
    [fetchFrame]
  );

  const handleOpenUrl = async (targetUrl: string) => {
    const clean = targetUrl.trim();
    if (!clean) return;
    setHandbackResult(null);
    setVaultFeedback(null);
    setVaultMenuOpen(false);
    await postAction({ action: 'open', url: clean }, 'open');
  };

  const handleVaultAutofill = async (entry: VaultLoginItem) => {
    if (vaultBusyId) return;
    setErrorMsg(null);
    setVaultFeedback(null);
    setVaultBusyId(entry.id);
    setVaultMenuOpen(false);

    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: `Use browser_vault_login to sign in with my saved vault login "${entry.alias}"`,
          source: 'web_agent',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reply?: string;
        error?: string;
      };

      if (!res.ok || data.ok === false) {
        setVaultFeedback({
          ok: false,
          alias: entry.alias,
          origin: entry.origin,
          message: data.error || 'Vault autofill could not complete. Verify you are on the exact login origin.',
        });
      } else {
        setVaultFeedback({
          ok: true,
          alias: entry.alias,
          origin: entry.origin,
          message:
            data.reply ||
            `Vault credentials for "${entry.alias}" were decrypted in server memory and autofilled.`,
        });
      }

      void fetchStatus();
      void fetchFrame();
      setTimeout(() => {
        void fetchStatus();
        void fetchFrame();
      }, 850);
    } catch (err) {
      setVaultFeedback({
        ok: false,
        alias: entry.alias,
        origin: entry.origin,
        message: err instanceof Error ? err.message : 'Network error during Vault autofill.',
      });
    } finally {
      setVaultBusyId(null);
    }
  };

  const handleViewportClick = async (e: React.MouseEvent<HTMLDivElement>) => {
    if (!status?.active || !imgRef.current) return;
    viewportRef.current?.focus();

    const rect = imgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const relY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const x = Math.round(relX * (status.viewport?.width || VIEWPORT_W));
    const y = Math.round(relY * (status.viewport?.height || VIEWPORT_H));

    const rippleId = Date.now() + Math.random();
    setRipples((prev) => [...prev.slice(-3), { id: rippleId, pctX: relX * 100, pctY: relY * 100 }]);
    setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== rippleId));
    }, 550);

    await postAction({ action: 'click', x, y });
  };

  const handleViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!status?.active) return;
    const now = Date.now();
    if (now - lastWheelAtRef.current < 160) return;
    lastWheelAtRef.current = now;
    const dy = Math.max(-700, Math.min(700, Math.round(e.deltaY)));
    if (dy !== 0) {
      void postAction({ action: 'scroll', deltaY: dy });
    }
  };

  const handleViewportKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!status?.active) return;
    if (e.metaKey) return;

    const specialKeys = new Set([
      'Enter',
      'Backspace',
      'Tab',
      'Escape',
      'Delete',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Home',
      'End',
      'PageUp',
      'PageDown',
    ]);

    if (e.ctrlKey && e.key.length === 1) {
      e.preventDefault();
      void postAction({ action: 'key', key: `Control+${e.key.toLowerCase()}` });
      return;
    }

    if (specialKeys.has(e.key)) {
      e.preventDefault();
      void postAction({ action: 'key', key: e.key });
      return;
    }

    if (e.key === ' ') {
      e.preventDefault();
      void postAction({ action: 'key', key: 'Space' });
      return;
    }

    if (e.key.length === 1 && !e.altKey) {
      e.preventDefault();
      void postAction({ action: 'type', text: e.key });
    }
  };

  const handleQuickTypeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTypeText || !status?.active) return;
    const toSend = quickTypeText;
    setQuickTypeText('');
    await postAction({ action: 'type', text: toSend }, 'type');
  };

  const handleHandBack = async () => {
    setHandbackResult(null);
    const data = await postAction({ action: 'handback' }, 'handback');
    if (data && data.ok !== false) {
      setHandbackResult({
        reply: data.reply ?? null,
        sentToWhatsApp: Boolean(data.sentToWhatsApp),
        message: data.reply
          ? data.sentToWhatsApp
            ? 'Handed back to Qone — answer sent to your WhatsApp!'
            : 'Handed back to Qone — task completed below.'
          : 'Control handed back to Qone.',
      });
    }
  };

  const isTakeover = Boolean(status?.awaitingHumanTakeover);
  const isActive = Boolean(status?.active);
  const currentOrigin = useMemo(() => normalizeOrigin(status?.url), [status?.url]);

  const sortedVaultEntries = useMemo(() => {
    return [...vaultLogins]
      .map((entry) => {
        const entryOrigin = normalizeOrigin(entry.origin);
        const originMatched = Boolean(
          isActive && currentOrigin && entryOrigin && entryOrigin === currentOrigin
        );
        return { entry, entryOrigin, originMatched };
      })
      .sort((a, b) => Number(b.originMatched) - Number(a.originMatched));
  }, [vaultLogins, isActive, currentOrigin]);

  const matchedVaultEntries = useMemo(
    () => sortedVaultEntries.filter((item) => item.originMatched),
    [sortedVaultEntries]
  );

  return (
    <div className="min-h-[100dvh] bg-[#FAFAFA] text-[#111827] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#E5E7EB] pt-[env(safe-area-inset-top)]">
        <div className="max-w-[1400px] mx-auto px-3 sm:px-5 py-2.5 flex flex-wrap items-center gap-2 sm:gap-2.5">
          {/* Back to /today */}
          <Link
            href="/today"
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] border border-[#E5E7EB] transition-colors shrink-0"
          >
            <ArrowLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            <span className="hidden sm:inline">Today</span>
          </Link>

          {/* Brand & Live Badge */}
          <div className="flex items-center gap-2 pr-1 shrink-0">
            <div className="w-8 h-8 sm:w-7 sm:h-7 rounded-lg bg-[#111827] text-white flex items-center justify-center shadow-xs">
              <Monitor className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="leading-tight hidden md:block">
              <div className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
                Qone Live Browser
                <span
                  className={`inline-block w-2 h-2 rounded-full ${
                    isActive ? 'bg-emerald-500' : 'bg-gray-300'
                  }`}
                />
              </div>
              <div className="text-[11px] text-[#6B7280]">
                {isActive ? 'Interactive cloud session' : 'Idle · 0 MB RAM'}
              </div>
            </div>
          </div>

          {/* Nav Controls (Back / Reload) */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void postAction({ action: 'back' }, 'back')}
              disabled={!isActive || busyAction !== null}
              title="Back"
              aria-label="Go back"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void postAction({ action: 'reload' }, 'reload')}
              disabled={!isActive || busyAction !== null}
              title="Reload"
              aria-label="Reload page"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] text-[#374151] hover:bg-[#F3F4F6] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${busyAction === 'reload' ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* URL Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleOpenUrl(urlInput);
            }}
            className="flex-1 min-w-[210px] flex items-center gap-1.5 order-last sm:order-none w-full sm:w-auto"
          >
            <div className="relative flex-1 min-w-0">
              <Lock className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                value={urlInput}
                onFocus={() => {
                  urlFocusedRef.current = true;
                }}
                onBlur={() => {
                  urlFocusedRef.current = false;
                }}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Enter URL (redbus.in, swiggy.com, myjio.com, zoho.com)..."
                className="w-full min-h-[40px] pl-8 pr-3 py-1.5 text-base sm:text-sm bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg focus:outline-none focus:bg-white focus:border-[#111827] transition-colors"
              />
            </div>
            <button
              type="submit"
              disabled={!urlInput.trim() || busyAction === 'open'}
              className="min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#111827] text-white hover:bg-[#1F2937] disabled:opacity-40 transition-colors shrink-0 inline-flex items-center gap-1.5"
            >
              {busyAction === 'open' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              Go
            </button>
          </form>

          {/* AES-256 Origin-Locked Vault Autofill Dropdown */}
          {vaultLogins.length > 0 && (
            <div ref={vaultMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  setVaultMenuOpen((open) => {
                    const next = !open;
                    if (next) void fetchVaultLogins();
                    return next;
                  });
                }}
                disabled={vaultBusyId !== null}
                aria-expanded={vaultMenuOpen}
                aria-haspopup="menu"
                className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all disabled:opacity-50 ${
                  matchedVaultEntries.length > 0
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100 shadow-2xs'
                    : 'bg-[#F8F9FA] border-[#E5E7EB] text-[#111827] hover:bg-[#F3F4F6]'
                }`}
              >
                {vaultBusyId ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                ) : (
                  <KeyRound
                    className={`w-3.5 h-3.5 ${
                      matchedVaultEntries.length > 0 ? 'text-emerald-600' : 'text-[#4B5563]'
                    }`}
                  />
                )}
                <span>Vault Autofill</span>
                {matchedVaultEntries.length > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {matchedVaultEntries.length}
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full bg-[#E5E7EB] px-1.5 py-0.5 text-[10px] font-semibold text-[#374151]">
                    {vaultLogins.length}
                  </span>
                )}
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${vaultMenuOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {vaultMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-[min(360px,calc(100vw-24px))] rounded-2xl border border-[#E5E7EB] bg-white shadow-xl z-40 overflow-hidden"
                >
                  <div className="px-3.5 py-2.5 bg-[#111827] text-white flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">AES-256 Browser Vault</div>
                        <div className="text-[10px] text-slate-300 truncate">
                          Origin-locked · decrypted only in server memory
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-emerald-500/20 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                      {matchedVaultEntries.length > 0
                        ? `${matchedVaultEntries.length} Matched`
                        : 'Locked'}
                    </span>
                  </div>

                  {currentOrigin && (
                    <div className="px-3.5 py-2 bg-[#F8F9FA] border-b border-[#E5E7EB] text-[11px] text-[#4B5563] flex items-center gap-1.5">
                      <Lock className="w-3 h-3 text-[#6B7280] shrink-0" />
                      <span className="truncate">
                        Active origin: <strong className="text-[#111827]">{currentOrigin}</strong>
                      </span>
                    </div>
                  )}

                  <div className="max-h-[320px] overflow-y-auto divide-y divide-[#F3F4F6]">
                    {sortedVaultEntries.map(({ entry, originMatched }) => {
                      const isRowBusy = vaultBusyId === entry.id;
                      const canAutofill = originMatched && entry.hasEncryptedSecret;
                      return (
                        <div
                          key={entry.id}
                          className={`p-3 flex items-center justify-between gap-2.5 transition-colors ${
                            originMatched ? 'bg-emerald-50/45' : 'bg-white hover:bg-[#FAFAFA]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-semibold text-[#111827] truncate">
                                {entry.alias}
                              </span>
                              {originMatched ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                  Origin Matched
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] border border-[#E5E7EB] px-2 py-0.5 text-[10px] font-medium text-[#6B7280]">
                                  Origin Locked
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#6B7280] truncate mt-0.5">
                              {entry.origin}
                            </div>
                            <div className="text-[11px] text-[#4B5563] truncate mt-0.5">
                              {entry.username} · <span className="font-mono">{entry.passwordMasked}</span>
                            </div>
                          </div>

                          <div className="shrink-0 flex items-center gap-1.5">
                            {originMatched ? (
                              <button
                                type="button"
                                disabled={!canAutofill || vaultBusyId !== null}
                                onClick={() => void handleVaultAutofill(entry)}
                                title={
                                  entry.hasEncryptedSecret
                                    ? `Autofill ${entry.alias} securely on ${entry.origin}`
                                    : 'No encrypted password stored for this entry'
                                }
                                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-45 disabled:cursor-not-allowed transition-colors shadow-2xs"
                              >
                                {isRowBusy ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <KeyRound className="w-3.5 h-3.5" />
                                )}
                                <span>{entry.hasEncryptedSecret ? 'Autofill' : 'No Secret'}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyAction === 'open'}
                                onClick={() => void handleOpenUrl(entry.origin)}
                                title={`Navigate to ${entry.origin} to unlock Origin-Locked Vault Autofill`}
                                className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] text-[#111827] disabled:opacity-40 transition-colors"
                              >
                                <ExternalLink className="w-3 h-3 text-[#6B7280]" />
                                <span>Open</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="px-3.5 py-2 bg-[#FAFAFA] border-t border-[#E5E7EB] flex items-center justify-between text-[11px] text-[#6B7280]">
                    <span>Passwords never enter chat or LLM logs.</span>
                    <Link
                      href="/today"
                      onClick={() => setVaultMenuOpen(false)}
                      className="font-semibold text-[#111827] hover:text-emerald-700 underline shrink-0 ml-2"
                    >
                      Manage
                    </Link>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Hand Back + Close Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 ml-auto sm:ml-0 shrink-0">
            <button
              type="button"
              onClick={() => void handleHandBack()}
              disabled={!isActive || busyAction === 'handback'}
              className={`min-h-[40px] relative inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                isTakeover
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-md shadow-emerald-600/30 ring-2 ring-emerald-400/70 animate-pulse'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
              }`}
            >
              {busyAction === 'handback' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">
                {busyAction === 'handback' ? 'Handing Back...' : 'Done — Hand Back to Qone'}
              </span>
              <span className="sm:hidden">{busyAction === 'handback' ? 'Sending...' : 'Hand Back'}</span>
            </button>

            <button
              type="button"
              onClick={() => void postAction({ action: 'close' }, 'close')}
              disabled={!isActive || busyAction === 'close'}
              title="Close Cloud Browser (0 MB RAM)"
              aria-label="Close cloud browser"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#DC2626] bg-red-50/80 hover:bg-red-100 border border-red-200/80 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <Power className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span className="hidden lg:inline">Close</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1400px] w-full mx-auto px-3 sm:px-5 py-3 sm:py-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex flex-col gap-3">
        {/* Compact 1-Click Vault Autofill Pill Bar when current live URL matches saved Vault origin */}
        {isActive && matchedVaultEntries.length > 0 && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <KeyRound className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-emerald-950 flex items-center gap-1.5 flex-wrap">
                  <span>AES-256 Browser Vault Ready</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-white border border-emerald-300 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    Origin Matched
                  </span>
                </div>
                <div className="text-[11px] text-emerald-800/85 truncate">
                  {currentOrigin} · Password stays encrypted in server memory
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {matchedVaultEntries.map(({ entry }) => {
                const isRowBusy = vaultBusyId === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    disabled={!entry.hasEncryptedSecret || vaultBusyId !== null}
                    onClick={() => void handleVaultAutofill(entry)}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#111827] hover:bg-black text-white disabled:opacity-45 transition-colors shadow-xs"
                  >
                    {isRowBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 text-emerald-400" />
                    )}
                    <span>
                      {isRowBusy ? `Autofilling ${entry.alias}...` : `Autofill ${entry.alias}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Vault Autofill Feedback Banner */}
        {vaultFeedback && (
          <div
            className={`rounded-xl border px-4 py-3 shadow-2xs flex items-start justify-between gap-3 ${
              vaultFeedback.ok
                ? 'border-emerald-200 bg-white text-[#111827]'
                : 'border-amber-200 bg-amber-50 text-amber-950'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {vaultFeedback.ok ? (
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold flex items-center gap-2 flex-wrap">
                  <span>
                    Vault Autofill · {vaultFeedback.alias} ({vaultFeedback.origin})
                  </span>
                </div>
                <p className="mt-1 text-xs sm:text-sm text-[#374151] whitespace-pre-wrap break-words">
                  {vaultFeedback.message}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setVaultFeedback(null)}
              className="p-1.5 rounded-md text-[#6B7280] hover:bg-[#F3F4F6] shrink-0"
              aria-label="Dismiss vault message"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Human Takeover Alert Banner */}
        {isTakeover && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-semibold text-emerald-950 flex items-center gap-2 flex-wrap">
                  <span>Your Turn — Safe OTP / Login Takeover</span>
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-200/80 text-emerald-900">
                    Paused for you
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-emerald-900 mt-0.5">
                  {status?.takeoverReason ||
                    'Enter your OTP, password, or captcha directly on the screen below, then click "Done — Hand Back to Qone".'}
                </p>
                {status?.resumePrompt && (
                  <p className="text-xs text-emerald-800/80 mt-1">
                    Waiting task: <span className="font-medium">&ldquo;{status.resumePrompt}&rdquo;</span>
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleHandBack()}
              disabled={busyAction === 'handback'}
              className="min-h-[40px] shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors"
            >
              {busyAction === 'handback' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              Done — Hand Back to Qone
            </button>
          </div>
        )}

        {/* Handback Result Banner */}
        {handbackResult && (
          <div className="rounded-xl border border-emerald-200 bg-white px-4 py-3 shadow-xs flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Sparkles className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-emerald-800 flex items-center gap-2">
                  <span>{handbackResult.message}</span>
                </div>
                {handbackResult.reply && (
                  <div className="mt-1.5 text-sm text-[#1F2937] whitespace-pre-wrap break-words bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg p-3">
                    {handbackResult.reply}
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setHandbackResult(null)}
              className="p-1.5 rounded-md text-[#6B7280] hover:bg-[#F3F4F6] shrink-0"
              aria-label="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Error Banner */}
        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs sm:text-sm text-red-800 flex items-center justify-between gap-2">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="p-1.5 rounded hover:bg-red-100 text-red-700 shrink-0"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Active Viewport OR Quick Launch Empty State */}
        {isActive ? (
          <div className="flex flex-col gap-3">
            {/* Interactive Live Browser Screen */}
            <div className="rounded-2xl border border-[#E5E7EB] bg-[#0F172A] shadow-sm overflow-hidden">
              {/* Subtle Window Chrome */}
              <div className="px-3.5 py-2 bg-[#1E293B] border-b border-slate-700/80 flex items-center justify-between gap-2 text-xs text-slate-300">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0" />
                  <span className="font-medium text-white truncate">
                    {status?.title || status?.url || 'Live Cloud Tab'}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[11px] text-slate-400">
                  <span className="hidden sm:inline">
                    {viewportFocused ? 'Keyboard active — type directly' : 'Click screen to interact'}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
                    {VIEWPORT_W}×{VIEWPORT_H}
                  </span>
                </div>
              </div>

              {/* Exact 16:10 Interactive Canvas */}
              <div
                ref={viewportRef}
                tabIndex={0}
                onClick={handleViewportClick}
                onWheel={handleViewportWheel}
                onKeyDown={handleViewportKeyDown}
                onFocus={() => setViewportFocused(true)}
                onBlur={() => setViewportFocused(false)}
                className={`relative w-full aspect-[16/10] bg-slate-950 select-none touch-manipulation cursor-crosshair outline-none ${
                  viewportFocused ? 'ring-2 ring-inset ring-emerald-500/70' : ''
                }`}
              >
                {frameSrc ? (
                  <img
                    ref={imgRef}
                    src={frameSrc}
                    alt="Live Qone Cloud Browser viewport"
                    draggable={false}
                    className="w-full h-full block object-fill pointer-events-none"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
                    <span className="text-xs">Streaming live browser view...</span>
                  </div>
                )}

                {/* Click feedback ripples */}
                {ripples.map((r) => (
                  <span
                    key={r.id}
                    style={{ left: `${r.pctX}%`, top: `${r.pctY}%` }}
                    className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full border-2 border-emerald-400 bg-emerald-400/25 animate-ping"
                  />
                ))}
              </div>
            </div>

            {/* Quick Keyboard / Mobile OTP Bar */}
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-3 shadow-2xs flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
              <form onSubmit={handleQuickTypeSubmit} className="flex-1 flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Keyboard className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={maskInput ? 'password' : 'text'}
                    value={quickTypeText}
                    onChange={(e) => setQuickTypeText(e.target.value)}
                    placeholder="Type OTP, password, or text into selected field..."
                    autoComplete="off"
                    className="w-full min-h-[42px] pl-9 pr-10 py-2 text-base sm:text-sm bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg focus:outline-none focus:bg-white focus:border-[#111827]"
                  />
                  <button
                    type="button"
                    onClick={() => setMaskInput((v) => !v)}
                    title={maskInput ? 'Show input' : 'Mask input'}
                    aria-label={maskInput ? 'Show input' : 'Mask input'}
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827]"
                  >
                    {maskInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={!quickTypeText || busyAction === 'type'}
                  className="min-h-[42px] px-4 py-2 rounded-lg text-xs font-semibold bg-[#111827] text-white hover:bg-[#1F2937] disabled:opacity-40 transition-colors inline-flex items-center gap-1.5 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  Type
                </button>
              </form>

              {/* Quick Special Keys + Mobile Scroll */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void postAction({ action: 'key', key: 'Enter' })}
                  className="min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium bg-[#F8F9FA] hover:bg-[#F3F4F6] border border-[#E5E7EB] text-[#111827] inline-flex items-center gap-1"
                >
                  <CornerDownLeft className="w-3.5 h-3.5" />
                  Enter
                </button>
                <button
                  type="button"
                  onClick={() => void postAction({ action: 'key', key: 'Backspace' })}
                  className="min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium bg-[#F8F9FA] hover:bg-[#F3F4F6] border border-[#E5E7EB] text-[#111827] inline-flex items-center gap-1"
                >
                  <Delete className="w-3.5 h-3.5" />
                  Backspace
                </button>
                <button
                  type="button"
                  onClick={() => void postAction({ action: 'key', key: 'Tab' })}
                  className="min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium bg-[#F8F9FA] hover:bg-[#F3F4F6] border border-[#E5E7EB] text-[#111827]"
                >
                  Tab
                </button>
                <button
                  type="button"
                  onClick={() => void postAction({ action: 'key', key: 'Escape' })}
                  className="min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium bg-[#F8F9FA] hover:bg-[#F3F4F6] border border-[#E5E7EB] text-[#111827]"
                >
                  Esc
                </button>
                <div className="w-px h-5 bg-[#E5E7EB] mx-0.5 hidden sm:block" />
                <button
                  type="button"
                  onClick={() => void postAction({ action: 'scroll', deltaY: -360 })}
                  title="Scroll Up"
                  aria-label="Scroll up"
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg bg-[#F8F9FA] hover:bg-[#F3F4F6] border border-[#E5E7EB] text-[#111827]"
                >
                  <ArrowUp className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void postAction({ action: 'scroll', deltaY: 360 })}
                  title="Scroll Down"
                  aria-label="Scroll down"
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg bg-[#F8F9FA] hover:bg-[#F3F4F6] border border-[#E5E7EB] text-[#111827]"
                >
                  <ArrowDown className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/75 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-emerald-950">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                <strong className="font-semibold">Checkout Protected:</strong> Qone prepares bookings
                &amp; carts and ALWAYS hands over to you before payment or UPI confirmation.
              </span>
            </div>

            <div className="text-[11px] text-[#6B7280] flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                Your OTPs &amp; AES-256 Vault credentials go straight into your isolated Chromium session and are never logged.
              </span>
              <span>Auto-closes after 10 minutes of inactivity to keep RAM at 0 MB.</span>
            </div>
          </div>
        ) : (
          /* Inactive / Quick Launch Screen */
          <div className="flex-1 flex items-center justify-center py-4 sm:py-8">
            <div className="w-full max-w-3xl rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-8 shadow-xs">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div className="w-11 h-11 rounded-xl bg-[#111827] text-emerald-400 flex items-center justify-center">
                  <Globe className="w-5 h-5" />
                </div>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-[#F4F4F6] text-[#4B5563]">
                  <span className="w-2 h-2 rounded-full bg-gray-400" />
                  Idle · 0 MB RAM
                </span>
              </div>

              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#111827]">
                Qone On-Demand Cloud Browser
              </h1>
              <p className="text-sm text-[#6B7280] mt-1.5 leading-relaxed">
                Launch a persistent private browser for everyday Indian super-apps, telecom portals, and work
                consoles. Autofill saved AES-256 origin-locked logins in 1 tap or enter OTPs safely yourself,
                then hand control straight back to Qone.
              </p>

              {/* Checkout Protected Payment Safety Badge */}
              <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-3 flex items-start gap-2.5">
                <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <p className="text-xs sm:text-sm text-emerald-950 leading-snug">
                  <strong className="font-semibold">Checkout Protected:</strong> Qone prepares bookings &amp;
                  carts and ALWAYS hands over to you before payment or UPI confirmation.
                </p>
              </div>

              {/* Saved Vault Portals Quick Open */}
              {vaultLogins.length > 0 && (
                <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="text-xs font-semibold text-emerald-950 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
                      Saved AES-256 Vault Portals ({vaultLogins.length})
                    </div>
                    <span className="text-[11px] text-emerald-800/80">Opens origin to unlock autofill</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {vaultLogins.slice(0, 6).map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        disabled={busyAction === 'open'}
                        onClick={() => void handleOpenUrl(entry.origin)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white hover:bg-emerald-50 border border-emerald-200 text-[#111827] disabled:opacity-50 transition-colors shadow-2xs"
                      >
                        <Lock className="w-3 h-3 text-emerald-600" />
                        <span>{entry.alias}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Everyday Apps & Bookings Quick Portals */}
              <div className="mt-6">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                    Everyday Apps &amp; Bookings
                  </div>
                  <span className="text-[11px] font-medium text-emerald-700">
                    Handover before payment
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {EVERYDAY_APPS_PORTALS.map((site) => (
                    <button
                      key={site.name}
                      type="button"
                      disabled={busyAction === 'open'}
                      onClick={() => void handleOpenUrl(site.url)}
                      className="min-h-[68px] text-left p-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] hover:bg-white hover:border-[#111827] transition-all group disabled:opacity-50"
                    >
                      <div className="text-sm font-semibold text-[#111827] flex items-center justify-between gap-1">
                        <span className="truncate">{site.name}</span>
                        {busyAction === 'open' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#6B7280] shrink-0" />
                        ) : (
                          <Globe className="w-3.5 h-3.5 text-[#9CA3AF] group-hover:text-[#111827] shrink-0" />
                        )}
                      </div>
                      <div className="text-[11px] text-[#6B7280] mt-0.5 truncate">{site.subtitle}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Telecom Quick Portals */}
              <div className="mt-5">
                <div className="text-xs font-semibold uppercase tracking-wider text-[#6B7280] mb-2.5">
                  Telecom &amp; Broadband Portals
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {TELECOM_PORTALS.map((site) => (
                    <button
                      key={site.name}
                      type="button"
                      disabled={busyAction === 'open'}
                      onClick={() => void handleOpenUrl(site.url)}
                      className="min-h-[64px] text-left p-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] hover:bg-white hover:border-[#111827] transition-all group disabled:opacity-50"
                    >
                      <div className="text-sm font-semibold text-[#111827] flex items-center justify-between gap-1">
                        <span className="truncate">{site.name}</span>
                        {busyAction === 'open' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#6B7280] shrink-0" />
                        ) : (
                          <Globe className="w-3.5 h-3.5 text-[#9CA3AF] group-hover:text-[#111827] shrink-0" />
                        )}
                      </div>
                      <div className="text-xs text-[#6B7280] mt-0.5 truncate">{site.subtitle}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Work & Cloud Portals */}
              <div className="mt-5">
                <div className="text-xs font-semibold uppercase tracking-wider text-[#6B7280] mb-2.5">
                  Work &amp; Cloud Portals
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {WORK_PORTALS.map((site) => (
                    <button
                      key={site.name}
                      type="button"
                      disabled={busyAction === 'open'}
                      onClick={() => void handleOpenUrl(site.url)}
                      className="min-h-[64px] text-left p-3 rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] hover:bg-white hover:border-[#111827] transition-all group disabled:opacity-50"
                    >
                      <div className="text-sm font-semibold text-[#111827] flex items-center justify-between gap-1">
                        <span className="truncate">{site.name}</span>
                        {busyAction === 'open' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#6B7280] shrink-0" />
                        ) : (
                          <Globe className="w-3.5 h-3.5 text-[#9CA3AF] group-hover:text-[#111827] shrink-0" />
                        )}
                      </div>
                      <div className="text-xs text-[#6B7280] mt-0.5 truncate">{site.subtitle}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Custom URL Launch */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleOpenUrl(customLaunchUrl);
                }}
                className="mt-5 pt-5 border-t border-[#E5E7EB]"
              >
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#6B7280] mb-2">
                  Or Open Any Portal URL
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    inputMode="url"
                    autoCapitalize="none"
                    autoCorrect="off"
                    value={customLaunchUrl}
                    onChange={(e) => setCustomLaunchUrl(e.target.value)}
                    placeholder="https://console.aws.amazon.com"
                    className="flex-1 min-h-[44px] px-3.5 py-2.5 text-base sm:text-sm bg-[#F8F9FA] border border-[#E5E7EB] rounded-xl focus:outline-none focus:bg-white focus:border-[#111827]"
                  />
                  <button
                    type="submit"
                    disabled={!customLaunchUrl.trim() || busyAction === 'open'}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold bg-[#111827] text-white hover:bg-[#1F2937] disabled:opacity-40 transition-colors inline-flex items-center justify-center gap-2 shrink-0"
                  >
                    {busyAction === 'open' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Launching...
                      </>
                    ) : (
                      'Launch Browser'
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
