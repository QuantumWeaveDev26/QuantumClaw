'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Clock,
  Loader2,
  Plus,
  Radio,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type { ClawWorkspace, WatchRule } from '@/lib/types';

export interface WatchRulesAndAutomationsPanelProps {
  watchRules: WatchRule[];
  googleConnected: boolean;
  onWorkspaceRefresh: (ws?: ClawWorkspace) => void;
  onQuickAskQone: (prompt: string) => void;
}

interface CalendarFreeSlot {
  dateIst: string;
  startIso: string;
  endIso: string;
  labelIst: string;
  durationMinutes: number;
}

interface CalendarConflict {
  dateIst: string;
  eventA: string;
  eventB: string;
  overlapStartIst: string;
  overlapEndIst: string;
}

const TRIGGER_LABELS: Record<WatchRule['triggerType'], string> = {
  keyword: 'Keyword Match',
  sender: 'Specific Sender',
  media_document: 'Media / Document',
  any_inbound: 'Any Inbound',
};

const ACTION_LABELS: Record<WatchRule['actionType'], string> = {
  alert_owner: 'Alert Me',
  auto_draft: 'Auto-Draft Reply',
  save_to_wiki: 'Save to Wiki',
  log_to_sheet: 'Log to Sheet',
};

export function WatchRulesAndAutomationsPanel({
  watchRules,
  googleConnected,
  onWorkspaceRefresh,
  onQuickAskQone,
}: WatchRulesAndAutomationsPanelProps) {
  // Watch Rules Manager state
  const [showRuleForm, setShowRuleForm] = useState<boolean>(false);
  const [ruleName, setRuleName] = useState<string>('');
  const [triggerType, setTriggerType] = useState<WatchRule['triggerType']>('keyword');
  const [matchValue, setMatchValue] = useState<string>('');
  const [actionType, setActionType] = useState<WatchRule['actionType']>('alert_owner');
  const [replyHint, setReplyHint] = useState<string>('');
  const [sheetName, setSheetName] = useState<string>('');
  const [savingRule, setSavingRule] = useState<boolean>(false);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);
  const [ruleNotice, setRuleNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(
    null
  );

  // Quick WhatsApp Status Drafter state
  const [statusDraftText, setStatusDraftText] = useState<string>('');
  const [stagingStatus, setStagingStatus] = useState<boolean>(false);
  const [statusFeedback, setStatusFeedback] = useState<{
    text: string;
    tone: 'success' | 'error';
  } | null>(null);

  // Calendar Free Slots & Conflict Finder state
  const [slotDuration, setSlotDuration] = useState<30 | 45 | 60>(30);
  const [slotDays, setSlotDays] = useState<2 | 3>(2);
  const [loadingSlots, setLoadingSlots] = useState<boolean>(false);
  const [slotsLoadedOnce, setSlotsLoadedOnce] = useState<boolean>(false);
  const [freeSlots, setFreeSlots] = useState<CalendarFreeSlot[]>([]);
  const [conflicts, setConflicts] = useState<CalendarConflict[]>([]);
  const [slotsError, setSlotsError] = useState<string | null>(null);

  const safeRules = Array.isArray(watchRules) ? watchRules : [];
  const activeRuleCount = safeRules.filter((r) => r.active).length;

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = ruleName.trim();
    if (!trimmedName) return;
    if (triggerType !== 'any_inbound' && triggerType !== 'media_document' && !matchValue.trim()) {
      setRuleNotice({ text: 'Please enter a keyword or sender match value.', tone: 'error' });
      return;
    }

    setSavingRule(true);
    setRuleNotice(null);
    try {
      const actionConfig: WatchRule['actionConfig'] = {};
      if (replyHint.trim()) actionConfig.replyHint = replyHint.trim();
      if (sheetName.trim()) actionConfig.sheetName = sheetName.trim();

      const rule: WatchRule = {
        id: `watch-${Date.now().toString(36)}`,
        name: trimmedName,
        triggerType,
        matchValue: triggerType === 'any_inbound' ? '*' : matchValue.trim(),
        actionType,
        ...(Object.keys(actionConfig).length > 0 ? { actionConfig } : {}),
        active: true,
        triggerCount: 0,
        createdAt: new Date().toISOString(),
      };

      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_watch_rule', rule }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setRuleNotice({ text: data.error || 'Could not save watch rule.', tone: 'error' });
        return;
      }

      setRuleName('');
      setTriggerType('keyword');
      setMatchValue('');
      setActionType('alert_owner');
      setReplyHint('');
      setSheetName('');
      setShowRuleForm(false);
      setRuleNotice({ text: `Saved watch rule "${trimmedName}".`, tone: 'success' });
      onWorkspaceRefresh(data.workspace);
    } catch {
      setRuleNotice({ text: 'Network error while saving watch rule.', tone: 'error' });
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleRule = async (rule: WatchRule) => {
    setBusyRuleId(rule.id);
    setRuleNotice(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'toggle_watch_rule',
          id: rule.id,
          ruleId: rule.id,
          active: !rule.active,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setRuleNotice({ text: data.error || 'Could not update watch rule.', tone: 'error' });
        return;
      }
      onWorkspaceRefresh(data.workspace);
    } catch {
      setRuleNotice({ text: 'Network error updating watch rule.', tone: 'error' });
    } finally {
      setBusyRuleId(null);
    }
  };

  const handleDeleteRule = async (rule: WatchRule) => {
    setBusyRuleId(rule.id);
    setRuleNotice(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete_watch_rule',
          id: rule.id,
          ruleId: rule.id,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setRuleNotice({ text: data.error || 'Could not delete watch rule.', tone: 'error' });
        return;
      }
      setRuleNotice({ text: `Deleted rule "${rule.name}".`, tone: 'success' });
      onWorkspaceRefresh(data.workspace);
    } catch {
      setRuleNotice({ text: 'Network error deleting watch rule.', tone: 'error' });
    } finally {
      setBusyRuleId(null);
    }
  };

  const handleStageStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = statusDraftText.trim();
    if (!text) return;

    setStagingStatus(true);
    setStatusFeedback(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stage_whatsapp_status', text }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        workspace?: ClawWorkspace;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setStatusFeedback({
          text: data.error || 'Could not stage WhatsApp status draft.',
          tone: 'error',
        });
        return;
      }
      setStatusDraftText('');
      setStatusFeedback({
        text: 'Staged in Pending Approvals — review and tap Approve to publish your 24h status.',
        tone: 'success',
      });
      onWorkspaceRefresh(data.workspace);
    } catch {
      setStatusFeedback({
        text: 'Network error while staging status update.',
        tone: 'error',
      });
    } finally {
      setStagingStatus(false);
    }
  };

  const handleFindFreeSlots = async () => {
    setLoadingSlots(true);
    setSlotsError(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'get_calendar_free_slots',
          durationMinutes: slotDuration,
          daysAhead: slotDays,
          days: slotDays,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        freeSlots?: CalendarFreeSlot[];
        conflicts?: CalendarConflict[];
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        setSlotsError(data.error || 'Could not fetch Google Calendar availability.');
        setFreeSlots([]);
        setConflicts([]);
        return;
      }
      setFreeSlots(Array.isArray(data.freeSlots) ? data.freeSlots : []);
      setConflicts(Array.isArray(data.conflicts) ? data.conflicts : []);
      setSlotsLoadedOnce(true);
    } catch {
      setSlotsError('Network error while checking Google Calendar.');
    } finally {
      setLoadingSlots(false);
    }
  };

  const matchPlaceholder =
    triggerType === 'keyword'
      ? 'e.g. invoice, urgent, quotation'
      : triggerType === 'sender'
        ? 'e.g. Akarsh or 9198XXXXXXXX'
        : triggerType === 'media_document'
          ? 'Optional filter (e.g. pdf, receipt)'
          : 'Matches every inbound human chat';

  return (
    <div className="space-y-5 min-w-0">
      {/* 1. WATCH-AND-ACT REAL-TIME RULES MANAGER */}
      <section
        aria-label="Watch-and-Act Real-Time Rules"
        className="rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5 space-y-4 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Zap className="w-4 h-4 text-emerald-600 shrink-0" />
              <h2 className="text-sm font-semibold text-[#111827] tracking-[-0.01em]">
                Watch-and-Act Rules
              </h2>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                {activeRuleCount} active
              </span>
            </div>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Trigger instant alerts, approval-first drafts, wiki captures, or Google Sheet rows as messages arrive.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowRuleForm((v) => !v)}
            className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors ${
              showRuleForm
                ? 'border border-[#E5E7EB] bg-[#F4F4F6] text-[#111827]'
                : 'bg-[#111827] text-white hover:bg-[#1F2937]'
            }`}
          >
            {showRuleForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{showRuleForm ? 'Close' : 'New Watch Rule'}</span>
          </button>
        </div>

        {ruleNotice && (
          <div
            className={`rounded-xl px-3 py-2 text-xs font-medium flex items-center justify-between gap-2 border ${
              ruleNotice.tone === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <span className="min-w-0 break-words">{ruleNotice.text}</span>
            <button
              type="button"
              onClick={() => setRuleNotice(null)}
              aria-label="Dismiss rule notice"
              className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {showRuleForm && (
          <form
            onSubmit={handleSaveRule}
            className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-medium text-[#4B5563]" htmlFor="qone-rule-name">
                  Rule Name *
                </label>
                <input
                  id="qone-rule-name"
                  type="text"
                  required
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  placeholder="e.g. Urgent Invoice Alert"
                  className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                />
              </div>

              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-medium text-[#4B5563]" htmlFor="qone-rule-trigger">
                  When (Trigger)
                </label>
                <select
                  id="qone-rule-trigger"
                  value={triggerType}
                  onChange={(e) => setTriggerType(e.target.value as WatchRule['triggerType'])}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827] focus:outline-none focus:border-[#111827]"
                >
                  <option value="keyword">Keyword Match</option>
                  <option value="sender">Specific Sender</option>
                  <option value="media_document">Media / Document</option>
                  <option value="any_inbound">Any Inbound Message</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-medium text-[#4B5563]" htmlFor="qone-rule-match">
                  Match Value{triggerType === 'keyword' || triggerType === 'sender' ? ' *' : ''}
                </label>
                <input
                  id="qone-rule-match"
                  type="text"
                  disabled={triggerType === 'any_inbound'}
                  required={triggerType === 'keyword' || triggerType === 'sender'}
                  value={triggerType === 'any_inbound' ? '' : matchValue}
                  onChange={(e) => setMatchValue(e.target.value)}
                  placeholder={matchPlaceholder}
                  className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827] placeholder:text-[#9CA3AF] disabled:bg-[#F4F4F6] disabled:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                />
              </div>

              <div className="space-y-1 min-w-0">
                <label className="text-[11px] font-medium text-[#4B5563]" htmlFor="qone-rule-action">
                  Then (Action)
                </label>
                <select
                  id="qone-rule-action"
                  value={actionType}
                  onChange={(e) => setActionType(e.target.value as WatchRule['actionType'])}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827] focus:outline-none focus:border-[#111827]"
                >
                  <option value="alert_owner">Alert Owner</option>
                  <option value="auto_draft">Auto-Draft Approval Reply</option>
                  <option value="save_to_wiki">Save to Wiki</option>
                  <option value="log_to_sheet">Log to Google Sheet</option>
                </select>
              </div>
            </div>

            {(actionType === 'auto_draft' || actionType === 'log_to_sheet') && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {actionType === 'auto_draft' && (
                  <div className="space-y-1 min-w-0 sm:col-span-2">
                    <label
                      className="text-[11px] font-medium text-[#4B5563]"
                      htmlFor="qone-rule-reply-hint"
                    >
                      Reply Hint (Optional)
                    </label>
                    <input
                      id="qone-rule-reply-hint"
                      type="text"
                      value={replyHint}
                      onChange={(e) => setReplyHint(e.target.value)}
                      placeholder="e.g. Confirm receipt and let them know we'll review by 5 PM IST"
                      className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                    />
                  </div>
                )}
                {actionType === 'log_to_sheet' && (
                  <div className="space-y-1 min-w-0 sm:col-span-2">
                    <label
                      className="text-[11px] font-medium text-[#4B5563]"
                      htmlFor="qone-rule-sheet"
                    >
                      Target Google Sheet Name (Optional)
                    </label>
                    <input
                      id="qone-rule-sheet"
                      type="text"
                      value={sheetName}
                      onChange={(e) => setSheetName(e.target.value)}
                      placeholder="e.g. Qone Inbound Leads"
                      className="w-full h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowRuleForm(false)}
                className="h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#6B7280] hover:text-[#111827] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingRule || !ruleName.trim()}
                className="h-8 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {savingRule ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                Save Rule
              </button>
            </div>
          </form>
        )}

        {safeRules.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#FAFAFA] px-4 py-7 text-center space-y-1.5">
            <p className="text-xs font-medium text-[#111827]">No real-time watch rules yet.</p>
            <p className="text-[11px] text-[#6B7280]">
              Create a rule to monitor keywords, VIP senders, or incoming PDFs automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {safeRules.map((rule) => {
              const isBusy = busyRuleId === rule.id;
              return (
                <div
                  key={rule.id}
                  className="rounded-xl border border-[#E5E7EB] bg-white p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          rule.active ? 'bg-emerald-500' : 'bg-[#D1D5DB]'
                        }`}
                      />
                      <span className="text-[13px] font-semibold text-[#111827] truncate">
                        {rule.name}
                      </span>
                      <span
                        className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${
                          (rule.triggerCount || 0) > 0
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-[#F4F4F6] text-[#6B7280] border-[#E5E7EB]'
                        }`}
                      >
                        Triggered {rule.triggerCount || 0}×
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#4B5563]">
                      <span className="px-2 py-0.5 rounded-md bg-[#F8F9FA] border border-[#E5E7EB]">
                        If {TRIGGER_LABELS[rule.triggerType]}
                        {rule.matchValue && rule.matchValue !== '*' ? `: "${rule.matchValue}"` : ''}
                      </span>
                      <span className="text-[#9CA3AF]">→</span>
                      <span className="px-2 py-0.5 rounded-md bg-[#F4F4F6] border border-[#E5E7EB] font-medium text-[#111827]">
                        {ACTION_LABELS[rule.actionType]}
                        {rule.actionConfig?.sheetName ? ` (${rule.actionConfig.sheetName})` : ''}
                      </span>
                    </div>

                    {rule.actionConfig?.replyHint && (
                      <p className="text-[11px] text-[#6B7280] line-clamp-1">
                        Hint: {rule.actionConfig.replyHint}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={rule.active}
                      aria-label={`Toggle ${rule.name}`}
                      disabled={isBusy}
                      onClick={() => void handleToggleRule(rule)}
                      className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer disabled:opacity-50 ${
                        rule.active ? 'bg-[#111827]' : 'bg-[#E5E7EB]'
                      }`}
                    >
                      <span
                        className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                          rule.active ? 'translate-x-4' : 'translate-x-0'
                        }`}
                      />
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDeleteRule(rule)}
                      aria-label={`Delete ${rule.name}`}
                      title="Delete watch rule"
                      className="h-8 w-8 rounded-lg border border-[#E5E7EB] bg-white text-[#6B7280] hover:text-red-600 hover:border-red-200 flex items-center justify-center cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. QUICK WHATSAPP STATUS DRAFTER (APPROVAL-FIRST) */}
      <section
        aria-label="Quick WhatsApp Status Drafter"
        className="rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5 space-y-3 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Radio className="w-4 h-4 text-emerald-600 shrink-0" />
            <h2 className="text-sm font-semibold text-[#111827] tracking-[-0.01em]">
              WhatsApp Status Drafter
            </h2>
          </div>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
            24h · Approval-First
          </span>
        </div>

        <p className="text-xs text-[#6B7280]">
          Compose a 24-hour WhatsApp Status update. Qone stages it as a pending approval draft so nothing publishes without your tap.
        </p>

        <form onSubmit={handleStageStatus} className="space-y-2.5">
          <textarea
            rows={3}
            maxLength={700}
            value={statusDraftText}
            onChange={(e) => setStatusDraftText(e.target.value)}
            placeholder="Write your 24h WhatsApp Status update…"
            className="w-full rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3 text-xs text-[#111827] placeholder:text-[#9CA3AF] focus:bg-white focus:outline-none focus:border-[#111827] resize-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[#9CA3AF]">
              {statusDraftText.length} / 700 chars
            </span>
            <button
              type="submit"
              disabled={stagingStatus || !statusDraftText.trim()}
              className="h-8 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {stagingStatus ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
              )}
              Stage Status for Approval
            </button>
          </div>
        </form>

        {statusFeedback && (
          <div
            className={`rounded-xl px-3 py-2 text-xs font-medium border ${
              statusFeedback.tone === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {statusFeedback.text}
          </div>
        )}
      </section>

      {/* 3. CALENDAR FREE SLOTS & CONFLICT FINDER WIDGET */}
      <section
        aria-label="Calendar Free Slots and Conflicts"
        className="rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5 space-y-4 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Calendar className="w-4 h-4 text-[#111827] shrink-0" />
            <h2 className="text-sm font-semibold text-[#111827] tracking-[-0.01em]">
              Calendar Free Slots &amp; Conflicts
            </h2>
          </div>
          {googleConnected && (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              Google Calendar Connected
            </span>
          )}
        </div>

        {!googleConnected ? (
          <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <p className="text-xs font-semibold text-[#111827]">
                Connect Google Calendar to find open IST slots
              </p>
              <p className="text-[11px] text-[#6B7280]">
                Detect double-booked meetings automatically and book Google Meet calls in one tap.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onQuickAskQone('connect google')}
              className="h-9 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <Calendar className="w-3.5 h-3.5 text-emerald-400" />
              Connect Google Calendar
            </button>
          </div>
        ) : (
          <div className="space-y-3.5">
            {/* Controls Bar */}
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Meeting duration"
                className="inline-flex items-center rounded-xl bg-[#F4F4F6] p-0.5 border border-[#E5E7EB]/60"
              >
                {([30, 45, 60] as const).map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => setSlotDuration(mins)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                      slotDuration === mins
                        ? 'bg-white text-[#111827] shadow-xs'
                        : 'text-[#6B7280] hover:text-[#111827]'
                    }`}
                  >
                    {mins}m
                  </button>
                ))}
              </div>

              <select
                aria-label="Calendar day range"
                value={slotDays}
                onChange={(e) => setSlotDays(Number(e.target.value) === 3 ? 3 : 2)}
                className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827] focus:outline-none focus:border-[#111827]"
              >
                <option value={2}>Today &amp; Tomorrow</option>
                <option value={3}>Next 3 Days</option>
              </select>

              <button
                type="button"
                disabled={loadingSlots}
                onClick={() => void handleFindFreeSlots()}
                className="h-8 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                {loadingSlots ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-emerald-400" />
                )}
                Find Free Slots
              </button>
            </div>

            {slotsError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words">{slotsError}</span>
                <button
                  type="button"
                  onClick={() => onQuickAskQone('connect google')}
                  className="text-[11px] font-semibold underline cursor-pointer shrink-0"
                >
                  Reconnect Google
                </button>
              </div>
            )}

            {/* Double-Booked Conflicts Banner */}
            {conflicts.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/75 p-3.5 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>
                    {conflicts.length} Double-Booked{' '}
                    {conflicts.length === 1 ? 'Conflict' : 'Conflicts'} Found
                  </span>
                </div>
                <div className="space-y-1.5">
                  {conflicts.map((c, idx) => (
                    <div
                      key={`${c.dateIst}-${c.eventA}-${c.eventB}-${idx}`}
                      className="rounded-lg border border-amber-200/80 bg-white px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0 text-xs text-[#111827]">
                        <span className="font-semibold">{c.eventA}</span>
                        <span className="text-[#6B7280]"> overlaps </span>
                        <span className="font-semibold">{c.eventB}</span>
                        <div className="text-[11px] text-amber-800 mt-0.5">
                          {c.dateIst} · {c.overlapStartIst} – {c.overlapEndIst} IST
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onQuickAskQone(
                            `Help me resolve the calendar conflict on ${c.dateIst} between "${c.eventA}" and "${c.eventB}" (${c.overlapStartIst}–${c.overlapEndIst} IST) and suggest the next open slot.`
                          )
                        }
                        className="h-7 px-2.5 rounded-lg border border-amber-300 bg-amber-50 text-[11px] font-medium text-amber-900 hover:bg-amber-100 cursor-pointer shrink-0 transition-colors"
                      >
                        Resolve
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Clickable Free Slot Chips */}
            {slotsLoadedOnce && freeSlots.length === 0 && !slotsError ? (
              <p className="text-xs text-[#6B7280] bg-[#FAFAFA] border border-[#E5E7EB] rounded-xl px-3.5 py-3">
                No open {slotDuration}-minute slots found in that window. Try a shorter duration or Next 3 Days.
              </p>
            ) : freeSlots.length > 0 ? (
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-[#6B7280]">
                  Tap any free window to schedule a {slotDuration}m Google Meet call:
                </p>
                <div className="flex flex-wrap gap-2">
                  {freeSlots.map((slot) => (
                    <button
                      key={`${slot.startIso}-${slot.endIso}`}
                      type="button"
                      onClick={() =>
                        onQuickAskQone(
                          `Schedule a ${slotDuration}-minute Google Meet call during my open slot ${slot.labelIst} (starting ${slot.startIso}). Ask me who to invite and the meeting title.`
                        )
                      }
                      className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] hover:bg-[#111827] hover:border-[#111827] hover:text-white text-[#111827] px-3 py-2 text-left transition-colors cursor-pointer group min-w-0 max-w-full"
                    >
                      <div className="text-xs font-medium leading-tight break-words">
                        {slot.labelIst}
                      </div>
                      <div className="text-[10px] text-emerald-600 group-hover:text-emerald-300 mt-0.5 font-medium">
                        {slot.durationMinutes}m open · Book Meet →
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}

export default WatchRulesAndAutomationsPanel;
