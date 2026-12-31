'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  Download,
  Fingerprint,
  Globe,
  Inbox,
  Layers,
  Loader2,
  Mic,
  Moon,
  Settings,
  Smartphone,
  Sun,
  Trash2,
} from 'lucide-react';
import type { ClawWorkspace, MobileAppPrefs } from '@/lib/types';

export interface QoneAndroidBridgeInterface {
  isAndroidApp?: () => boolean;
  getAppVersion?: () => string;
  isBiometricLocked?: () => boolean;
  setBiometricLock?: (enabled: boolean) => void;
  triggerVoiceInput?: () => void;
  requestVoiceInput?: () => void;
  hapticFeedback?: (style?: string) => void;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
}

declare global {
  interface Window {
    QoneAndroid?: QoneAndroidBridgeInterface;
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  }
}

export type MobileBridgeTab = 'today' | 'inbox' | 'work' | 'browser' | 'settings' | 'apps' | 'mcp';

export interface QoneAndroidBridgeHandlers {
  onNavigate?: (tab: MobileBridgeTab) => void;
  onVoiceCommand?: (text: string) => void;
  onSharedText?: (text: string) => void;
  onShortcutAction?: (action: 'briefing' | 'ask' | string) => void;
}

export interface QoneAndroidBridgeResult {
  isAndroidApp: boolean;
  appVersion: string | null;
  biometricLocked: boolean;
  canInstallPwa: boolean;
  triggerVoiceInput: () => void;
  toggleBiometricLock: (enabled?: boolean) => boolean;
  promptPwaInstall: () => Promise<boolean>;
}

/**
 * Bridges Qone's web dashboard with the native Android WebView wrapper (`window.QoneAndroid`),
 * PWA service worker (`/sw.js`), Android Share Sheet (`?shared=...`), and App Shortcuts (`?action=briefing|ask`).
 */
export function useQoneAndroidBridge(
  handlers: QoneAndroidBridgeHandlers = {}
): QoneAndroidBridgeResult {
  const [isAndroidApp, setIsAndroidApp] = useState<boolean>(false);
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [biometricLocked, setBiometricLocked] = useState<boolean>(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  const handlersRef = useRef<QoneAndroidBridgeHandlers>(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const bridge = window.QoneAndroid;
    const inAndroid = Boolean(bridge?.isAndroidApp?.());
    setIsAndroidApp(inAndroid);

    if (inAndroid) {
      const version = bridge?.getAppVersion?.();
      if (version) setAppVersion(String(version));
      if (typeof bridge?.isBiometricLocked === 'function') {
        setBiometricLocked(Boolean(bridge.isBiometricLocked()));
      }
    } else if ('serviceWorker' in navigator) {
      // Register PWA Service Worker safely in standard web browsers (skip inside Android WebView)
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    // Listen for PWA install prompt in mobile browsers
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    // Native Android custom navigation & voice events
    const handleNavigateEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: string }>).detail;
      const tab = detail?.tab?.trim();
      if (!tab) return;
      handlersRef.current.onNavigate?.(tab as MobileBridgeTab);
    };

    const handleVoiceEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ text?: string }>).detail;
      const text = detail?.text?.trim();
      if (!text) return;
      handlersRef.current.onVoiceCommand?.(text);
    };

    window.addEventListener('qone:navigate', handleNavigateEvent);
    window.addEventListener('qone:voice-command', handleVoiceEvent);

    // Handle Android Share Sheet (?shared=...), App Shortcuts (?action=briefing|ask), & deep links (?tab=...)
    const params = new URLSearchParams(window.location.search);
    const shared = (params.get('shared') || '').trim();
    const action = (params.get('action') || '').trim().toLowerCase();
    const tabParam = (params.get('tab') || '').trim().toLowerCase();
    let consumedParams = false;

    if (tabParam) {
      consumedParams = true;
      handlersRef.current.onNavigate?.(tabParam as MobileBridgeTab);
    }

    if (shared) {
      consumedParams = true;
      if (handlersRef.current.onSharedText) {
        handlersRef.current.onSharedText(shared);
      } else {
        handlersRef.current.onVoiceCommand?.(shared);
      }
    }

    if (action) {
      consumedParams = true;
      if (handlersRef.current.onShortcutAction) {
        handlersRef.current.onShortcutAction(action);
      } else if (action === 'briefing') {
        handlersRef.current.onVoiceCommand?.('Give me my briefing right now');
      }
    }

    if (consumedParams) {
      params.delete('shared');
      params.delete('action');
      params.delete('tab');
      params.delete('section');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('qone:navigate', handleNavigateEvent);
      window.removeEventListener('qone:voice-command', handleVoiceEvent);
    };
  }, []);

  const triggerVoiceInput = useCallback(() => {
    if (typeof window === 'undefined') return;
    const bridge = window.QoneAndroid;
    if (bridge?.isAndroidApp?.()) {
      if (typeof bridge.triggerVoiceInput === 'function') {
        bridge.triggerVoiceInput();
        return;
      }
      if (typeof bridge.requestVoiceInput === 'function') {
        bridge.requestVoiceInput();
        return;
      }
    }

    // Fallback to browser Web Speech API when available
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = 'en-IN';
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        rec.onresult = (ev) => {
          const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
          if (transcript) {
            handlersRef.current.onVoiceCommand?.(transcript);
          }
        };
        rec.onerror = () => {
          handlersRef.current.onShortcutAction?.('ask');
        };
        rec.start();
        return;
      } catch {
        // Fall through to opening Ask Qone
      }
    }

    handlersRef.current.onShortcutAction?.('ask');
  }, []);

  const toggleBiometricLock = useCallback((enabled?: boolean) => {
    let nextValue = false;
    setBiometricLocked((prev) => {
      nextValue = typeof enabled === 'boolean' ? enabled : !prev;
      if (typeof window !== 'undefined') {
        window.QoneAndroid?.setBiometricLock?.(nextValue);
      }
      return nextValue;
    });
    return nextValue;
  }, []);

  const promptPwaInstall = useCallback(async () => {
    if (!installPrompt) return false;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setInstallPrompt(null);
        return true;
      }
    } catch {
      // ignore install dismissal errors
    }
    return false;
  }, [installPrompt]);

  return {
    isAndroidApp,
    appVersion,
    biometricLocked,
    canInstallPwa: Boolean(installPrompt) && !isAndroidApp,
    triggerVoiceInput,
    toggleBiometricLock,
    promptPwaInstall,
  };
}

// ---------------------------------------------------------------------------
// MOBILE BOTTOM NAVIGATION BAR + FLOATING VOICE / ASK QONE BUTTON
// ---------------------------------------------------------------------------

export interface MobileBottomNavProps {
  activeTab: string;
  onSelectTab: (tab: 'today' | 'inbox' | 'work' | 'settings') => void;
  pendingApprovalsCount?: number;
  onVoiceOrAsk: () => void;
  browserHref?: string;
  hideWhenAndroidNative?: boolean;
}

export function MobileBottomNav({
  activeTab,
  onSelectTab,
  pendingApprovalsCount = 0,
  onVoiceOrAsk,
  browserHref = '/browser',
  hideWhenAndroidNative = false,
}: MobileBottomNavProps) {
  useEffect(() => {
    if (typeof window !== 'undefined' && hideWhenAndroidNative) {
      (
        window.QoneAndroid as ({ onActiveTabChanged?: (t: string) => void } | undefined)
      )?.onActiveTabChanged?.(activeTab);
    }
  }, [activeTab, hideWhenAndroidNative]);

  if (hideWhenAndroidNative) return null;
  const navTabs: Array<{
    id: 'today' | 'inbox' | 'work' | 'browser' | 'settings';
    label: string;
    icon: React.ReactNode;
    isLink?: boolean;
  }> = [
    { id: 'today', label: 'Today', icon: <Sun className="w-[18px] h-[18px]" /> },
    { id: 'inbox', label: 'Inbox', icon: <Inbox className="w-[18px] h-[18px]" /> },
    { id: 'work', label: 'Work', icon: <Layers className="w-[18px] h-[18px]" /> },
    { id: 'browser', label: 'Browser', icon: <Globe className="w-[18px] h-[18px]" />, isLink: true },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-[18px] h-[18px]" /> },
  ];

  return (
    <>
      {/* Crisp Floating Voice / Ask Qone Action Pill */}
      <button
        type="button"
        onClick={onVoiceOrAsk}
        aria-label="Voice or Ask Qone"
        className="md:hidden fixed right-3.5 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 h-11 px-3.5 rounded-full bg-[#111827] text-white shadow-lg border border-white/15 hover:bg-[#1F2937] active:scale-95 transition-all inline-flex items-center gap-2 cursor-pointer"
      >
        <span className="relative flex h-2 w-2 shrink-0">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
        </span>
        <Mic className="w-4 h-4 text-emerald-400 shrink-0" />
        <span className="text-xs font-medium tracking-[-0.01em] whitespace-nowrap">Ask Qone</span>
      </button>

      {/* Fixed Bottom Navigation Bar (5 Thumb-Friendly Tabs) */}
      <nav
        aria-label="Mobile primary navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-50 bg-white/95 backdrop-blur-md border-t border-[#E5E7EB] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-14 max-w-screen-md mx-auto">
          {navTabs.map((item) => {
            const isActive = activeTab === item.id;
            const showApprovalDot = item.id === 'today' && pendingApprovalsCount > 0;

            if (item.isLink) {
              return (
                <a
                  key={item.id}
                  href={browserHref}
                  className="relative flex flex-col items-center justify-center gap-1 min-w-0 text-[#6B7280] hover:text-[#111827] transition-colors"
                >
                  {item.icon}
                  <span className="text-[10px] font-medium leading-none truncate">
                    {item.label}
                  </span>
                </a>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id as 'today' | 'inbox' | 'work' | 'settings')}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-1 min-w-0 cursor-pointer transition-colors ${
                  isActive ? 'text-[#111827] font-semibold' : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-4 h-0.5 rounded-b-full bg-[#111827]"
                  />
                )}
                <span className="relative inline-flex items-center justify-center">
                  {item.icon}
                  {showApprovalDot && (
                    <span
                      aria-label={`${pendingApprovalsCount} pending approvals`}
                      className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-red-600 text-white text-[9px] font-bold flex items-center justify-center ring-2 ring-white"
                    >
                      {pendingApprovalsCount > 9 ? '9+' : pendingApprovalsCount}
                    </span>
                  )}
                </span>
                <span className="text-[10px] leading-none truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}

// ---------------------------------------------------------------------------
// MOBILE APP & GOOGLE PLAY SETTINGS CARD
// ---------------------------------------------------------------------------

export interface MobileAppSettingsCardProps {
  mobilePrefs?: MobileAppPrefs;
  isAndroidApp?: boolean;
  appVersion?: string | null;
  canInstallPwa?: boolean;
  onPromptPwaInstall?: () => Promise<boolean> | void;
  onToggleNativeBiometric?: (enabled: boolean) => void;
  onWorkspaceRefresh: (ws?: ClawWorkspace) => void;
}

export function MobileAppSettingsCard({
  mobilePrefs,
  isAndroidApp: isAndroidAppProp,
  appVersion: appVersionProp,
  canInstallPwa = false,
  onPromptPwaInstall,
  onToggleNativeBiometric,
  onWorkspaceRefresh,
}: MobileAppSettingsCardProps) {
  const [detectedAndroid, setDetectedAndroid] = useState<boolean>(false);
  const [detectedVersion, setDetectedVersion] = useState<string | null>(null);

  // Synced mobile preferences state
  const [biometricLockEnabled, setBiometricLockEnabled] = useState<boolean>(
    Boolean(mobilePrefs?.biometricLockEnabled)
  );
  const [notifyApprovals, setNotifyApprovals] = useState<boolean>(
    mobilePrefs?.notifyApprovals !== false
  );
  const [notifyDeadlines, setNotifyDeadlines] = useState<boolean>(
    mobilePrefs?.notifyDeadlines !== false
  );
  const [notifySecrets, setNotifySecrets] = useState<boolean>(
    mobilePrefs?.notifySecrets !== false
  );
  const [notifyUrgentChats, setNotifyUrgentChats] = useState<boolean>(
    mobilePrefs?.notifyUrgentChats !== false
  );
  const [quietHoursStartIst, setQuietHoursStartIst] = useState<string>(
    mobilePrefs?.quietHoursStartIst || '22:00'
  );
  const [quietHoursEndIst, setQuietHoursEndIst] = useState<string>(
    mobilePrefs?.quietHoursEndIst || '07:30'
  );

  const [savingPrefs, setSavingPrefs] = useState<boolean>(false);
  const [prefsNotice, setPrefsNotice] = useState<{
    text: string;
    tone: 'success' | 'error';
  } | null>(null);

  // Account & Data deletion danger zone state
  const [deleteConfirmText, setDeleteConfirmText] = useState<string>('');
  const [deletingAccount, setDeletingAccount] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const bridge = window.QoneAndroid;
    if (bridge?.isAndroidApp?.()) {
      setDetectedAndroid(true);
      const ver = bridge.getAppVersion?.();
      if (ver) setDetectedVersion(String(ver));
    }
  }, []);

  useEffect(() => {
    if (!mobilePrefs) return;
    setBiometricLockEnabled(Boolean(mobilePrefs.biometricLockEnabled));
    setNotifyApprovals(mobilePrefs.notifyApprovals !== false);
    setNotifyDeadlines(mobilePrefs.notifyDeadlines !== false);
    setNotifySecrets(mobilePrefs.notifySecrets !== false);
    setNotifyUrgentChats(mobilePrefs.notifyUrgentChats !== false);
    if (mobilePrefs.quietHoursStartIst) setQuietHoursStartIst(mobilePrefs.quietHoursStartIst);
    if (mobilePrefs.quietHoursEndIst) setQuietHoursEndIst(mobilePrefs.quietHoursEndIst);
  }, [mobilePrefs]);

  const effectiveIsAndroid =
    typeof isAndroidAppProp === 'boolean' ? isAndroidAppProp : detectedAndroid;
  const effectiveVersion = appVersionProp ?? detectedVersion;

  const persistPrefs = async (nextPrefs: MobileAppPrefs, successLabel = 'Mobile preferences saved.') => {
    setSavingPrefs(true);
    setPrefsNotice(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_mobile_prefs',
          prefs: nextPrefs,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setPrefsNotice({
          text: data.error || 'Could not save mobile preferences.',
          tone: 'error',
        });
        return;
      }
      setPrefsNotice({ text: successLabel, tone: 'success' });
      onWorkspaceRefresh(data.workspace);
    } catch {
      setPrefsNotice({ text: 'Network error saving preferences.', tone: 'error' });
    } finally {
      setSavingPrefs(false);
    }
  };

  const buildPrefsPayload = (overrides: Partial<MobileAppPrefs> = {}): MobileAppPrefs => ({
    biometricLockEnabled,
    notifyApprovals,
    notifyDeadlines,
    notifySecrets,
    notifyUrgentChats,
    quietHoursStartIst,
    quietHoursEndIst,
    ...overrides,
  });

  const handleToggleBiometric = () => {
    const next = !biometricLockEnabled;
    setBiometricLockEnabled(next);
    if (effectiveIsAndroid) {
      onToggleNativeBiometric?.(next);
      if (typeof window !== 'undefined') {
        window.QoneAndroid?.setBiometricLock?.(next);
      }
    }
    void persistPrefs(
      buildPrefsPayload({ biometricLockEnabled: next }),
      next ? 'Biometric App Lock enabled.' : 'Biometric App Lock disabled.'
    );
  };

  const handleToggleNotification = (
    key: 'notifyApprovals' | 'notifyDeadlines' | 'notifySecrets' | 'notifyUrgentChats',
    nextVal: boolean
  ) => {
    if (key === 'notifyApprovals') setNotifyApprovals(nextVal);
    if (key === 'notifyDeadlines') setNotifyDeadlines(nextVal);
    if (key === 'notifySecrets') setNotifySecrets(nextVal);
    if (key === 'notifyUrgentChats') setNotifyUrgentChats(nextVal);
    void persistPrefs(buildPrefsPayload({ [key]: nextVal }));
  };

  const handleSaveQuietHours = (e: React.FormEvent) => {
    e.preventDefault();
    void persistPrefs(buildPrefsPayload(), 'Quiet hours updated.');
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deleteConfirmText.trim() !== 'DELETE' || deletingAccount) return;

    setDeletingAccount(true);
    setDeleteError(null);
    try {
      const res = await fetch('/api/mobile/account-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE_MY_DATA' }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setDeleteError(data.error || 'Account deletion failed. Please try again.');
        return;
      }
      window.location.href = '/login';
    } catch {
      setDeleteError('Network error during account deletion.');
    } finally {
      setDeletingAccount(false);
    }
  };

  const notificationRows: Array<{
    key: 'notifyApprovals' | 'notifyDeadlines' | 'notifySecrets' | 'notifyUrgentChats';
    label: string;
    description: string;
    checked: boolean;
  }> = [
    {
      key: 'notifyApprovals',
      label: 'Pending Approvals',
      description: 'Alert when Qone drafts a WhatsApp message, status, or email awaiting your approval.',
      checked: notifyApprovals,
    },
    {
      key: 'notifyDeadlines',
      label: 'Approaching Deadlines',
      description: 'Remind before cross-day commitments or client deliverables come due.',
      checked: notifyDeadlines,
    },
    {
      key: 'notifySecrets',
      label: 'Exposed Secret Alerts',
      description: 'Immediate security ping if API keys or plaintext passwords appear in chats.',
      checked: notifySecrets,
    },
    {
      key: 'notifyUrgentChats',
      label: 'Urgent Needs-You Replies',
      description: 'Notify on high-priority human messages requiring your personal attention.',
      checked: notifyUrgentChats,
    },
  ];

  return (
    <div className="space-y-4 min-w-0">
      {/* 1. QONE ANDROID APP (GOOGLE PLAY READY) STATUS CARD */}
      <section className="rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5 space-y-3.5 min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#F4F4F6] border border-[#E5E7EB] text-[#111827] flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-[#111827] tracking-[-0.01em]">
                  Qone Android App
                </h3>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {effectiveIsAndroid
                    ? `Active${effectiveVersion ? ` · v${effectiveVersion}` : ''}`
                    : 'Google Play Ready'}
                </span>
              </div>
              <p className="text-xs text-[#6B7280] mt-0.5 leading-relaxed">
                {effectiveIsAndroid
                  ? 'You are running inside the native Qone Android wrapper with biometric lock, Share Sheet capture, and voice shortcuts enabled.'
                  : 'Install Qone on your phone for one-tap voice commands, share-to-Qone capture, and mobile push alerts.'}
              </p>
            </div>
          </div>

          {!effectiveIsAndroid && canInstallPwa && onPromptPwaInstall && (
            <button
              type="button"
              onClick={() => void onPromptPwaInstall()}
              className="h-8 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              Install App
            </button>
          )}
        </div>

        {!effectiveIsAndroid && !canInstallPwa && (
          <div className="rounded-xl bg-[#FAFAFA] border border-[#E5E7EB] px-3.5 py-2.5 text-[11px] text-[#6B7280] leading-relaxed">
            On Android Chrome, tap <span className="font-semibold text-[#111827]">⋮ → Install app</span> (or install the Google Play release) to pin Qone to your home screen with offline shell support.
          </div>
        )}

        {/* Biometric App Lock Row */}
        <div className="pt-3 border-t border-[#F3F4F6] flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Fingerprint className="w-4 h-4 text-[#111827] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#111827]">Biometric App Lock</div>
              <p className="text-[11px] text-[#6B7280] mt-0.5">
                Require fingerprint or face unlock before opening Qone on Android devices.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={biometricLockEnabled}
            aria-label="Toggle Biometric App Lock"
            disabled={savingPrefs}
            onClick={handleToggleBiometric}
            className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 disabled:opacity-50 ${
              biometricLockEnabled ? 'bg-[#111827]' : 'bg-[#E5E7EB]'
            }`}
          >
            <span
              className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                biometricLockEnabled ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </section>

      {/* 2. MOBILE PUSH NOTIFICATIONS & QUIET HOURS (IST) */}
      <section className="rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5 space-y-4 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Bell className="w-4 h-4 text-[#111827] shrink-0" />
            <h3 className="text-sm font-semibold text-[#111827] tracking-[-0.01em]">
              Mobile Push Notifications
            </h3>
          </div>
          {savingPrefs && (
            <span className="inline-flex items-center gap-1 text-[11px] text-[#6B7280]">
              <Loader2 className="w-3 h-3 animate-spin" />
              Saving…
            </span>
          )}
        </div>

        <div className="divide-y divide-[#F3F4F6]">
          {notificationRows.map((row) => (
            <div
              key={row.key}
              className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#111827]">{row.label}</div>
                <p className="text-[11px] text-[#6B7280] mt-0.5">{row.description}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={row.checked}
                aria-label={`Toggle ${row.label}`}
                disabled={savingPrefs}
                onClick={() => handleToggleNotification(row.key, !row.checked)}
                className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 disabled:opacity-50 ${
                  row.checked ? 'bg-[#111827]' : 'bg-[#E5E7EB]'
                }`}
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                    row.checked ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          ))}
        </div>

        {/* Quiet Hours IST */}
        <form
          onSubmit={handleSaveQuietHours}
          className="pt-3 border-t border-[#F3F4F6] space-y-2.5"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111827]">
            <Moon className="w-3.5 h-3.5 text-[#6B7280]" />
            <span>Quiet Hours (IST)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
            <div className="space-y-1 min-w-0">
              <label
                htmlFor="qone-quiet-start"
                className="text-[11px] font-medium text-[#4B5563]"
              >
                Start (IST)
              </label>
              <input
                id="qone-quiet-start"
                type="time"
                value={quietHoursStartIst}
                onChange={(e) => setQuietHoursStartIst(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] text-xs text-[#111827] focus:bg-white focus:outline-none focus:border-[#111827]"
              />
            </div>

            <div className="space-y-1 min-w-0">
              <label
                htmlFor="qone-quiet-end"
                className="text-[11px] font-medium text-[#4B5563]"
              >
                End (IST)
              </label>
              <input
                id="qone-quiet-end"
                type="time"
                value={quietHoursEndIst}
                onChange={(e) => setQuietHoursEndIst(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] text-xs text-[#111827] focus:bg-white focus:outline-none focus:border-[#111827]"
              />
            </div>

            <button
              type="submit"
              disabled={savingPrefs}
              className="h-9 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              Save Quiet Hours
            </button>
          </div>
        </form>

        {prefsNotice && (
          <div
            className={`rounded-xl px-3 py-2 text-xs font-medium border ${
              prefsNotice.tone === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {prefsNotice.text}
          </div>
        )}
      </section>

      {/* 3. PLAY STORE MANDATORY SELF-SERVICE ACCOUNT & DATA DELETION */}
      <section
        aria-label="Account and data deletion"
        className="rounded-2xl border border-red-200 bg-red-50/40 p-4 sm:p-5 space-y-3 min-w-0"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-red-100 border border-red-200 text-red-700 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-red-900 tracking-[-0.01em]">
              Delete Account &amp; Workspace Data
            </h3>
            <p className="text-xs text-red-800/80 mt-0.5 leading-relaxed">
              Permanently erase your Qone account, synced chat history, commitments, approvals, watch rules, and encrypted vault entries. This action cannot be undone.
            </p>
          </div>
        </div>

        <form onSubmit={handleDeleteAccount} className="space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder='Type "DELETE" to confirm'
              aria-label="Type DELETE to confirm account deletion"
              className="flex-1 h-9 px-3 rounded-lg border border-red-200 bg-white text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-red-600"
            />
            <button
              type="submit"
              disabled={deleteConfirmText.trim() !== 'DELETE' || deletingAccount}
              className="h-9 px-3.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-40 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              {deletingAccount ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              Delete My Account &amp; Data
            </button>
          </div>

          {deleteError && (
            <p className="text-xs font-medium text-red-700">{deleteError}</p>
          )}
        </form>
      </section>
    </div>
  );
}

export default MobileBottomNav;
