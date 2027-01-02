'use client';

import React, { useMemo, useState } from 'react';
import {
  Bus,
  Car,
  ExternalLink,
  IndianRupee,
  Loader2,
  MapPin,
  Package,
  Phone,
  ShoppingBag,
  Smartphone,
  TrainFront,
  Utensils,
  X,
} from 'lucide-react';
import type { ClawWorkspace, PhoneActionTask } from '@/lib/types';

export interface PhoneTasksBannerProps {
  tasks: PhoneActionTask[];
  onWorkspaceRefresh: (ws?: ClawWorkspace) => void;
}

interface AndroidDeepLinkBridge {
  isAndroidApp?: () => boolean;
  openAppDeepLink?: (deepLinkUrl: string, fallbackWebUrl?: string) => void;
  openExternalUrl?: (url: string) => void;
  hapticFeedback?: (style?: string) => void;
}

const APP_META: Record<
  PhoneActionTask['app'],
  { label: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  redbus: { label: 'RedBus', Icon: Bus },
  abhibus: { label: 'AbhiBus', Icon: Bus },
  swiggy: { label: 'Swiggy', Icon: Utensils },
  zomato: { label: 'Zomato', Icon: Utensils },
  blinkit: { label: 'Blinkit', Icon: ShoppingBag },
  zepto: { label: 'Zepto', Icon: ShoppingBag },
  uber: { label: 'Uber', Icon: Car },
  ola: { label: 'Ola', Icon: Car },
  rapido: { label: 'Rapido', Icon: Car },
  amazon: { label: 'Amazon', Icon: Package },
  irctc: { label: 'IRCTC', Icon: TrainFront },
  makemytrip: { label: 'MakeMyTrip', Icon: Bus },
  maps: { label: 'Maps', Icon: MapPin },
  upi: { label: 'UPI', Icon: IndianRupee },
  dialer: { label: 'Dialer', Icon: Phone },
  web: { label: 'Browser', Icon: ExternalLink },
};

function getAppMeta(app: PhoneActionTask['app']) {
  return APP_META[app] || APP_META.web;
}

function launchPhoneTaskTarget(task: PhoneActionTask): void {
  if (typeof window === 'undefined') return;
  const bridge = window.QoneAndroid as AndroidDeepLinkBridge | undefined;

  if (typeof bridge?.openAppDeepLink === 'function') {
    bridge.hapticFeedback?.('light');
    bridge.openAppDeepLink(task.deepLinkUrl, task.fallbackWebUrl);
    return;
  }

  const targetUrl = task.fallbackWebUrl || task.deepLinkUrl;
  if (!targetUrl) return;

  if (bridge?.isAndroidApp?.() && typeof bridge.openExternalUrl === 'function') {
    bridge.hapticFeedback?.('light');
    bridge.openExternalUrl(targetUrl);
    return;
  }

  window.open(targetUrl, '_blank', 'noopener,noreferrer');
}

export function PhoneTasksBanner({
  tasks,
  onWorkspaceRefresh,
}: PhoneTasksBannerProps) {
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [hiddenTaskIds, setHiddenTaskIds] = useState<Record<string, true>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { visibleTasks, remainingCount } = useMemo(() => {
    const safeList = Array.isArray(tasks) ? tasks : [];
    const pending = safeList.filter(
      (t) => t && t.status === 'pending' && !hiddenTaskIds[t.id]
    );
    return {
      visibleTasks: pending.slice(0, 3),
      remainingCount: Math.max(0, pending.length - 3),
    };
  }, [tasks, hiddenTaskIds]);

  const updateTaskStatus = async (
    taskId: string,
    status: 'opened' | 'dismissed'
  ) => {
    setBusyTaskId(taskId);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_phone_task',
          id: taskId,
          status,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setErrorMsg(data.error || 'Could not update phone action status.');
        return;
      }
      setHiddenTaskIds((prev) => ({ ...prev, [taskId]: true }));
      onWorkspaceRefresh(data.workspace);
    } catch {
      setErrorMsg('Network error updating phone action.');
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleOpenTask = (task: PhoneActionTask) => {
    launchPhoneTaskTarget(task);
    void updateTaskStatus(task.id, 'opened');
  };

  const handleDismissTask = (task: PhoneActionTask) => {
    void updateTaskStatus(task.id, 'dismissed');
  };

  if (visibleTasks.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Pending phone app actions"
      className="rounded-2xl border border-[#1F2937] bg-gradient-to-br from-[#111827] via-[#131C2A] to-[#0D261F] text-white p-3.5 sm:p-4 space-y-2.5 min-w-0 shadow-xs"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="relative flex h-2 w-2 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
          </span>
          <Smartphone className="w-4 h-4 text-emerald-400 shrink-0" />
          <h3 className="text-xs sm:text-sm font-semibold tracking-[-0.01em] text-white truncate">
            Ready on Your Phone
          </h3>
          <span className="inline-flex items-center justify-center h-5 px-2 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-[10px] font-semibold shrink-0">
            {visibleTasks.length + remainingCount} pending
          </span>
        </div>

        {remainingCount > 0 && (
          <span className="text-[11px] text-white/60 shrink-0">
            +{remainingCount} more queued
          </span>
        )}
      </div>

      {/* Inline Error */}
      {errorMsg && (
        <div className="rounded-xl bg-red-500/15 border border-red-400/30 px-3 py-1.5 text-[11px] text-red-200 flex items-center justify-between gap-2">
          <span className="min-w-0 break-words">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Dismiss error"
            className="p-0.5 text-red-200/80 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Pending Action Cards (up to 3) */}
      <div className="space-y-2 min-w-0">
        {visibleTasks.map((task) => {
          const { label, Icon } = getAppMeta(task.app);
          const isBusy = busyTaskId === task.id;

          return (
            <div
              key={task.id}
              className="rounded-xl border border-white/10 bg-white/[0.06] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 flex items-center justify-center shrink-0 mt-0.5">
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="text-xs font-semibold text-white break-words">
                      {task.title || `Open ${label}`}
                    </span>
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-white/10 text-white/80 shrink-0">
                      {label}
                    </span>
                  </div>
                  {task.description && (
                    <p className="text-[11px] text-white/70 mt-0.5 leading-relaxed break-words line-clamp-2">
                      {task.description}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleOpenTask(task)}
                  className="flex-1 sm:flex-none h-8 px-3 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#0B1117] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  {isBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ExternalLink className="w-3.5 h-3.5" />
                  )}
                  <span>Open in {label}</span>
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleDismissTask(task)}
                  aria-label={`Dismiss ${task.title || label} phone action`}
                  title="Dismiss"
                  className="h-8 w-8 rounded-lg border border-white/15 bg-white/5 hover:bg-white/15 text-white/75 hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default PhoneTasksBanner;
