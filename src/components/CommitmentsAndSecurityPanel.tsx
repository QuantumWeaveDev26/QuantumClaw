'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { ClawMatter, ClawWorkspace } from '@/lib/types';

export interface CommitmentsAndSecurityPanelProps {
  matters: ClawMatter[];
  onWorkspaceRefresh: (ws?: ClawWorkspace) => void;
  onQuickAskQone: (prompt: string) => void;
}

interface ExposedSecretWarning {
  secretId: string;
  chatName: string;
  phone?: string;
  timestamp?: string;
  secretType: string;
  snippet: string;
}

function formatDueBadge(
  dueAtIso: string | undefined,
  dueLabel: string | undefined,
  nowMs: number
): { label: string; tone: 'overdue' | 'soon' | 'normal' } | null {
  if (!dueAtIso && !dueLabel) return null;
  if (!dueAtIso || nowMs === 0) {
    return dueLabel ? { label: dueLabel, tone: 'normal' } : null;
  }

  const dueMs = Date.parse(dueAtIso);
  if (Number.isNaN(dueMs)) {
    return dueLabel ? { label: dueLabel, tone: 'normal' } : null;
  }

  const diffMs = dueMs - nowMs;
  const absMins = Math.max(1, Math.round(Math.abs(diffMs) / 60_000));

  const formatSpan = (mins: number) => {
    if (mins < 60) return `${mins}m`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hours < 24) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
  };

  if (diffMs < 0) {
    return {
      label: `Overdue ${formatSpan(absMins)}${dueLabel ? ` · ${dueLabel}` : ''}`,
      tone: 'overdue',
    };
  }

  if (diffMs <= 4 * 60 * 60 * 1000) {
    return {
      label: `Due in ${formatSpan(absMins)}`,
      tone: 'soon',
    };
  }

  const shortDate = new Date(dueMs).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  return {
    label: dueLabel || `Due ${shortDate}`,
    tone: 'normal',
  };
}

function formatDatetimeLocalToIsoAndLabel(localValue: string): {
  dueAtIso?: string;
  dueLabel?: string;
} {
  if (!localValue.trim()) return {};
  const parsed = new Date(localValue);
  if (Number.isNaN(parsed.getTime())) return {};
  const dueAtIso = parsed.toISOString();
  const dueLabel = parsed.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return { dueAtIso, dueLabel };
}

function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function CommitmentsAndSecurityPanel({
  matters,
  onWorkspaceRefresh,
  onQuickAskQone,
}: CommitmentsAndSecurityPanelProps) {
  const [nowMs, setNowMs] = useState<number>(0);

  // Exposed-secret scanner state
  const [secrets, setSecrets] = useState<ExposedSecretWarning[]>([]);
  const [loadingSecrets, setLoadingSecrets] = useState<boolean>(true);
  const [dismissingId, setDismissingId] = useState<string | null>(null);
  const [secretError, setSecretError] = useState<string | null>(null);

  // Commitments UI state
  const [filterTab, setFilterTab] = useState<'open' | 'done'>('open');
  const [scanningChats, setScanningChats] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<{
    text: string;
    tone: 'success' | 'error' | 'neutral';
  } | null>(null);
  const [busyMatterId, setBusyMatterId] = useState<string | null>(null);

  // Inline "+ Add" commitment form state
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [newTitle, setNewTitle] = useState<string>('');
  const [newContactName, setNewContactName] = useState<string>('');
  const [newBucket, setNewBucket] = useState<'needs_you' | 'waiting'>('needs_you');
  const [newDueLocal, setNewDueLocal] = useState<string>('');
  const [addingCommitment, setAddingCommitment] = useState<boolean>(false);

  // Client clock for accurate countdowns without SSR hydration mismatch
  useEffect(() => {
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const flashNotice = useCallback((text: string, tone: 'success' | 'error' | 'neutral' = 'neutral') => {
    setStatusNotice({ text, tone });
  }, []);

  useEffect(() => {
    if (!statusNotice) return;
    const t = setTimeout(() => setStatusNotice(null), 4500);
    return () => clearTimeout(t);
  }, [statusNotice]);

  const fetchExposedSecrets = useCallback(async () => {
    setLoadingSecrets(true);
    setSecretError(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list_exposed_secrets' }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        warnings?: ExposedSecretWarning[];
        secrets?: ExposedSecretWarning[];
        findings?: ExposedSecretWarning[];
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setSecretError(data.error || 'Could not scan for exposed secrets.');
        setSecrets([]);
        return;
      }
      const raw = data.warnings ?? data.secrets ?? data.findings ?? [];
      const normalized: ExposedSecretWarning[] = Array.isArray(raw)
        ? raw.map((item) => ({
            secretId:
              item.secretId ||
              `${item.phone || item.chatName}:${item.secretType}:${item.timestamp || ''}`,
            chatName: item.chatName || item.phone || 'Unknown chat',
            phone: item.phone,
            timestamp: item.timestamp,
            secretType: item.secretType || 'Exposed Credential',
            snippet: item.snippet || '[REDACTED_SECRET]',
          }))
        : [];
      setSecrets(normalized);
    } catch {
      setSecretError('Network error while checking exposed secrets.');
    } finally {
      setLoadingSecrets(false);
    }
  }, []);

  useEffect(() => {
    void fetchExposedSecrets();
  }, [fetchExposedSecrets]);

  const handleDismissSecret = async (secretId: string) => {
    setDismissingId(secretId);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'dismiss_exposed_secret', secretId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        warnings?: ExposedSecretWarning[];
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        flashNotice(data.error || 'Could not dismiss alert.', 'error');
        return;
      }
      if (Array.isArray(data.warnings)) {
        setSecrets(data.warnings);
      } else {
        setSecrets((prev) => prev.filter((s) => s.secretId !== secretId));
      }
      flashNotice('Marked credential rotated and dismissed alert.', 'success');
      onWorkspaceRefresh(data.workspace);
    } catch {
      flashNotice('Network error while dismissing secret alert.', 'error');
    } finally {
      setDismissingId(null);
    }
  };

  const handleScanChatsNow = async () => {
    setScanningChats(true);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_commitments', force: true }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        added?: number;
        closed?: number;
        totalOpen?: number;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        flashNotice(data.error || 'Could not scan chats right now.', 'error');
        return;
      }
      const added = Number(data.added || 0);
      const closed = Number(data.closed || 0);
      const summary =
        added > 0 || closed > 0
          ? `Scan complete: ${added} added, ${closed} auto-closed.`
          : 'All commitments are up to date.';
      flashNotice(summary, 'success');
      onWorkspaceRefresh(data.workspace);
      void fetchExposedSecrets();
    } catch {
      flashNotice('Network error during commitment scan.', 'error');
    } finally {
      setScanningChats(false);
    }
  };

  const handleAddCommitment = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;

    setAddingCommitment(true);
    try {
      const { dueAtIso, dueLabel } = formatDatetimeLocalToIsoAndLabel(newDueLocal);
      const contactName = newContactName.trim();
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add_commitment',
          title,
          contactName,
          ...(contactName ? { chatName: contactName } : {}),
          bucket: newBucket,
          ...(dueAtIso ? { dueAtIso } : {}),
          ...(dueLabel ? { dueLabel } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        flashNotice(data.error || 'Could not add commitment.', 'error');
        return;
      }
      setNewTitle('');
      setNewContactName('');
      setNewBucket('needs_you');
      setNewDueLocal('');
      setShowAddForm(false);
      flashNotice(`Added commitment "${title}".`, 'success');
      onWorkspaceRefresh(data.workspace);
    } catch {
      flashNotice('Network error while adding commitment.', 'error');
    } finally {
      setAddingCommitment(false);
    }
  };

  const handleToggleDone = async (matter: ClawMatter) => {
    setBusyMatterId(matter.id);
    try {
      const nextDone = !matter.done;
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'toggle_matter_done',
          matterId: matter.id,
          done: nextDone,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        flashNotice(data.error || 'Could not update commitment.', 'error');
        return;
      }
      flashNotice(nextDone ? 'Marked commitment done.' : 'Reopened commitment.', 'success');
      onWorkspaceRefresh(data.workspace);
    } catch {
      flashNotice('Network error updating commitment.', 'error');
    } finally {
      setBusyMatterId(null);
    }
  };

  const handleSnooze24h = async (matter: ClawMatter) => {
    setBusyMatterId(matter.id);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'snooze_commitment',
          matterId: matter.id,
          id: matter.id,
          hours: 24,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        flashNotice(data.error || 'Could not snooze commitment.', 'error');
        return;
      }
      flashNotice(`Snoozed "${matter.title}" by 24 hours.`, 'success');
      onWorkspaceRefresh(data.workspace);
    } catch {
      flashNotice('Network error snoozing commitment.', 'error');
    } finally {
      setBusyMatterId(null);
    }
  };

  const { openMatters, doneMatters, overdueCount } = useMemo(() => {
    const safeList = Array.isArray(matters) ? matters : [];
    const open = safeList.filter((m) => !m.done);
    const done = safeList.filter((m) => Boolean(m.done));

    const getDueSort = (m: ClawMatter) => {
      if (!m.dueAtIso) return Number.MAX_SAFE_INTEGER;
      const ms = Date.parse(m.dueAtIso);
      return Number.isNaN(ms) ? Number.MAX_SAFE_INTEGER : ms;
    };

    open.sort((a, b) => {
      const da = getDueSort(a);
      const db = getDueSort(b);
      if (da !== db) return da - db;
      if (a.bucket !== b.bucket) return a.bucket === 'needs_you' ? -1 : 1;
      return (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0);
    });

    done.sort(
      (a, b) =>
        (Date.parse(b.resolvedAt || b.updatedAt || '') || 0) -
        (Date.parse(a.resolvedAt || a.updatedAt || '') || 0)
    );

    const overdue =
      nowMs > 0
        ? open.filter((m) => {
            if (!m.dueAtIso) return false;
            const ms = Date.parse(m.dueAtIso);
            return !Number.isNaN(ms) && ms < nowMs;
          }).length
        : 0;

    return { openMatters: open, doneMatters: done, overdueCount: overdue };
  }, [matters, nowMs]);

  const visibleMatters = filterTab === 'open' ? openMatters : doneMatters;

  return (
    <div className="space-y-4 min-w-0">
      {/* 1. PROACTIVE EXPOSED-SECRET SECURITY BANNER */}
      {loadingSecrets ? (
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-[#E5E7EB] bg-white text-[11px] font-medium text-[#6B7280]">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#6B7280]" />
          <span>Scanning chats for exposed secrets…</span>
        </div>
      ) : secrets.length > 0 ? (
        <section
          aria-label="Exposed secret security alerts"
          className="rounded-2xl border border-red-200 bg-gradient-to-br from-red-50/75 via-amber-50/45 to-white p-4 sm:p-5 space-y-3 min-w-0"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-red-100 border border-red-200 text-red-700 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-[#111827] tracking-[-0.01em]">
                    Exposed Secrets Detected
                  </h3>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200">
                    {secrets.length} {secrets.length === 1 ? 'alert' : 'alerts'}
                  </span>
                </div>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Plaintext keys or credentials appeared in recent WhatsApp messages. Rotate them and remove the original messages.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void fetchExposedSecrets()}
              className="h-7 px-2.5 rounded-lg border border-red-200/80 bg-white text-[11px] font-medium text-[#111827] hover:bg-red-50/50 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              Re-scan
            </button>
          </div>

          <div className="space-y-2.5">
            {secrets.map((finding) => {
              const isDismissing = dismissingId === finding.secretId;
              return (
                <div
                  key={finding.secretId}
                  className="rounded-xl border border-red-200/80 bg-white p-3.5 space-y-2.5 min-w-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        {finding.secretType}
                      </span>
                      <span className="text-xs font-medium text-[#111827] truncate">
                        in {finding.chatName}
                      </span>
                    </div>
                    {finding.timestamp && (
                      <span className="text-[10px] text-[#9CA3AF] shrink-0">
                        {new Date(finding.timestamp).toLocaleDateString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          day: 'numeric',
                          month: 'short',
                        })}
                      </span>
                    )}
                  </div>

                  <p className="font-mono text-[11px] leading-relaxed text-[#374151] bg-[#FAFAFA] border border-[#E5E7EB] rounded-lg px-2.5 py-2 break-all">
                    {finding.snippet}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        onQuickAskQone(
                          `Draft a polite, urgent WhatsApp message to ${finding.chatName} asking them to delete the message containing the exposed ${finding.secretType} for everyone and confirm once deleted.`
                        )
                      }
                      className="h-8 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Ask to Delete Msg
                    </button>
                    <button
                      type="button"
                      disabled={isDismissing}
                      onClick={() => void handleDismissSecret(finding.secretId)}
                      className="h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      {isDismissing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      )}
                      I&apos;ve Rotated — Dismiss
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-medium">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
            <span>No exposed secrets detected</span>
          </div>
          {secretError ? (
            <button
              type="button"
              onClick={() => void fetchExposedSecrets()}
              className="text-[11px] text-[#6B7280] hover:text-[#111827] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              Retry security check
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void fetchExposedSecrets()}
              className="text-[11px] text-[#9CA3AF] hover:text-[#111827] inline-flex items-center gap-1 cursor-pointer transition-colors"
              title="Re-scan synced chats for exposed API keys or passwords"
            >
              <RefreshCw className="w-3 h-3" />
              Re-scan
            </button>
          )}
        </div>
      )}

      {/* 2. PERSISTENT CROSS-DAY COMMITMENTS & DEADLINES CARD */}
      <section
        aria-label="Commitments and deadlines"
        className="rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5 space-y-4 min-w-0"
      >
        {/* Header Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h2 className="text-sm font-semibold text-[#111827] tracking-[-0.01em]">
              Commitments &amp; Deadlines
            </h2>
            <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full bg-[#111827] text-white text-[11px] font-semibold">
              {openMatters.length}
            </span>
            {overdueCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-red-700 text-[10px] font-semibold">
                <Clock className="w-3 h-3" />
                {overdueCount} overdue
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Filter Tabs */}
            <div
              role="tablist"
              aria-label="Commitment status filter"
              className="inline-flex items-center rounded-xl bg-[#F4F4F6] p-0.5 border border-[#E5E7EB]/60"
            >
              <button
                type="button"
                role="tab"
                aria-selected={filterTab === 'open'}
                onClick={() => setFilterTab('open')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                  filterTab === 'open'
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Open ({openMatters.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filterTab === 'done'}
                onClick={() => setFilterTab('done')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                  filterTab === 'done'
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Done ({doneMatters.length})
              </button>
            </div>

            <button
              type="button"
              disabled={scanningChats}
              onClick={() => void handleScanChatsNow()}
              className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
            >
              <Sparkles className={`w-3.5 h-3.5 text-emerald-600 ${scanningChats ? 'animate-spin' : ''}`} />
              <span>{scanningChats ? 'Scanning…' : 'Scan Chats Now'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                showAddForm
                  ? 'border border-[#E5E7EB] bg-[#F4F4F6] text-[#111827]'
                  : 'bg-[#111827] text-white hover:bg-[#1F2937]'
              }`}
            >
              {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{showAddForm ? 'Close' : 'Add'}</span>
            </button>
          </div>
        </div>

        {/* Inline Feedback Notice */}
        {statusNotice && (
          <div
            className={`rounded-xl px-3 py-2 text-xs font-medium flex items-center justify-between gap-2 border ${
              statusNotice.tone === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : statusNotice.tone === 'error'
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-[#F8F9FA] border-[#E5E7EB] text-[#374151]'
            }`}
          >
            <span className="min-w-0 break-words">{statusNotice.text}</span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              aria-label="Dismiss notice"
              className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Inline "+ Add" Commitment Form */}
        {showAddForm && (
          <form
            onSubmit={handleAddCommitment}
            className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-medium text-[#4B5563]" htmlFor="qone-cmt-title">
                  Commitment / Deliverable *
                </label>
                <input
                  id="qone-cmt-title"
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Send revised proposal PDF"
                  className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-medium text-[#4B5563]" htmlFor="qone-cmt-contact">
                  Contact / Chat Name
                </label>
                <input
                  id="qone-cmt-contact"
                  type="text"
                  value={newContactName}
                  onChange={(e) => setNewContactName(e.target.value)}
                  placeholder="e.g. Rahul Sharma"
                  className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
              <div className="space-y-1 min-w-0">
                <span className="block text-[11px] font-medium text-[#4B5563]">Ownership</span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewBucket('needs_you')}
                    className={`h-9 px-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      newBucket === 'needs_you'
                        ? 'bg-[#111827] border-[#111827] text-white'
                        : 'bg-white border-[#E5E7EB] text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    You Owe
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewBucket('waiting')}
                    className={`h-9 px-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      newBucket === 'waiting'
                        ? 'bg-[#111827] border-[#111827] text-white'
                        : 'bg-white border-[#E5E7EB] text-[#4B5563] hover:text-[#111827]'
                    }`}
                  >
                    Waiting On
                  </button>
                </div>
              </div>

              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-medium text-[#4B5563]" htmlFor="qone-cmt-due">
                  Deadline (Optional)
                </label>
                <input
                  id="qone-cmt-due"
                  type="datetime-local"
                  value={newDueLocal}
                  onChange={(e) => setNewDueLocal(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827] focus:outline-none focus:border-[#111827]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={addingCommitment || !newTitle.trim()}
                className="h-8 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {addingCommitment ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                Save Commitment
              </button>
            </div>
          </form>
        )}

        {/* Commitments List */}
        {visibleMatters.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#FAFAFA] px-4 py-8 text-center space-y-2">
            <p className="text-xs font-medium text-[#111827]">
              {filterTab === 'open'
                ? 'No open commitments or deadlines tracked yet.'
                : 'No completed commitments yet.'}
            </p>
            <p className="text-[11px] text-[#6B7280] max-w-sm mx-auto">
              {filterTab === 'open'
                ? 'Click "Scan Chats Now" to pull pending promises from recent WhatsApp threads, or add one manually.'
                : 'Completed items will appear here once you mark them done or reply in WhatsApp.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleMatters.map((matter) => {
              const due = formatDueBadge(matter.dueAtIso, matter.dueLabel, nowMs);
              const isBusy = busyMatterId === matter.id;
              const isWaiting = matter.bucket === 'waiting';

              return (
                <div
                  key={matter.id}
                  className="rounded-xl border border-[#E5E7EB] bg-white hover:border-[#D1D5DB] p-3.5 transition-colors space-y-2.5 min-w-0"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <span
                        aria-hidden="true"
                        className="w-7 h-7 rounded-full bg-[#F4F4F6] border border-[#E5E7EB] text-[10px] font-semibold text-[#111827] flex items-center justify-center shrink-0 mt-0.5"
                      >
                        {getInitials(matter.chatName)}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-[#4B5563] truncate max-w-[180px]">
                            {matter.chatName || 'General'}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                              isWaiting
                                ? 'bg-[#F4F4F6] text-[#4B5563] border-[#E5E7EB]'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}
                          >
                            {isWaiting ? 'Waiting On' : 'You Owe'}
                          </span>
                          {due && !matter.done && (
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                                due.tone === 'overdue'
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : due.tone === 'soon'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-[#F8F9FA] text-[#4B5563] border-[#E5E7EB]'
                              }`}
                            >
                              <Clock className="w-2.5 h-2.5 shrink-0" />
                              {due.label}
                            </span>
                          )}
                        </div>

                        <p
                          className={`text-[13px] font-semibold leading-snug break-words ${
                            matter.done ? 'line-through text-[#9CA3AF]' : 'text-[#111827]'
                          }`}
                        >
                          {matter.title}
                        </p>

                        {matter.summary && matter.summary.trim() !== matter.title.trim() && (
                          <p className="text-xs text-[#6B7280] leading-relaxed line-clamp-2 break-words">
                            {matter.summary}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Action Row */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#F3F4F6]">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleDone(matter)}
                      className="h-7 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-[11px] font-medium text-[#111827] hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-800 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : matter.done ? (
                        <RotateCcw className="w-3 h-3" />
                      ) : (
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                      )}
                      {matter.done ? 'Reopen' : 'Mark Done'}
                    </button>

                    {!matter.done && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSnooze24h(matter)}
                        className="h-7 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-[11px] font-medium text-[#4B5563] hover:text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        <Clock className="w-3 h-3" />
                        Snooze +24h
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        onQuickAskQone(
                          `Draft a crisp WhatsApp follow-up message to ${matter.chatName} regarding "${matter.title}"${matter.dueLabel ? ` (deadline: ${matter.dueLabel})` : ''}. Stage it for my approval.`
                        )
                      }
                      className="h-7 px-2.5 rounded-lg bg-[#111827] text-white text-[11px] font-medium hover:bg-[#1F2937] inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <MessageSquare className="w-3 h-3" />
                      Draft Follow-Up
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

export default CommitmentsAndSecurityPanel;
