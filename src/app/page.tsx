'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { ClawWorkspace } from '@/lib/types';

interface BridgeStatus {
  ok: boolean;
  running: boolean;
  waLoggedIn: boolean;
  waState?: string;
}

export default function QuantumClawPairingPage() {
  const [bridge, setBridge] = useState<BridgeStatus>({ ok: false, running: false, waLoggedIn: false });
  const [workspace, setWorkspace] = useState<ClawWorkspace | null>(null);
  const [qrTick, setQrTick] = useState(0);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  // Minimal settings inputs (collapsed by default)
  const [ownerPhone, setOwnerPhone] = useState('');
  const [sarvamKey, setSarvamKey] = useState('');
  const [openaiKey, setOpenaiKey] = useState('');
  const [geminiKey, setGeminiKey] = useState('');
  const [approvalFirst, setApprovalFirst] = useState(true);
  const [excludeGroups, setExcludeGroups] = useState(true);

  const loadAll = useCallback(async () => {
    try {
      const [bRes, wRes] = await Promise.all([
        fetch('/api/wa-bridge', { cache: 'no-store' }),
        fetch('/api/workspace', { cache: 'no-store' }),
      ]);
      const bJson = (await bRes.json()) as BridgeStatus;
      setBridge(bJson);
      const wJson = (await wRes.json()) as { ok?: boolean; workspace?: ClawWorkspace };
      if (wJson.ok && wJson.workspace) {
        setWorkspace(wJson.workspace);
        setOwnerPhone((prev) => prev || wJson.workspace!.settings.ownerPhone || '');
        setApprovalFirst(wJson.workspace.settings.approvalFirstMode);
        setExcludeGroups(wJson.workspace.settings.excludeGroups);
      }
    } catch {
      // ignore transient poll error
    }
  }, []);

  useEffect(() => {
    void loadAll();
    const t = setInterval(() => {
      void loadAll();
      setQrTick((n) => n + 1);
    }, 4500);
    return () => clearInterval(t);
  }, [loadAll]);

  async function resetSession() {
    if (!confirm('Reset WhatsApp Web session and generate a fresh QR code?')) return;
    setBusy(true);
    setNotice('Resetting WhatsApp session — fresh QR loading...');
    try {
      await fetch('/api/wa-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: 'reset-session', payload: {} }),
      });
      setTimeout(() => {
        setQrTick((n) => n + 1);
        void loadAll();
      }, 3500);
    } finally {
      setBusy(false);
    }
  }

  async function saveMinimalSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const patch: Record<string, unknown> = {
        ownerPhone: ownerPhone.replace(/\D/g, ''),
        approvalFirstMode: approvalFirst,
        excludeGroups,
      };
      if (sarvamKey.trim()) patch.sarvamApiKey = sarvamKey.trim();
      if (openaiKey.trim()) patch.openaiApiKey = openaiKey.trim();
      if (geminiKey.trim()) patch.geminiApiKey = geminiKey.trim();

      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_settings', payload: patch }),
      });
      const json = await res.json();
      if (json.ok) {
        setNotice('Saved! You can close this page and use QuantumClaw directly on WhatsApp.');
        setSarvamKey('');
        setOpenaiKey('');
        setGeminiKey('');
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0b1117] text-slate-100 flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-xl space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-semibold text-emerald-300">
            <Sparkles className="h-3.5 w-3.5" /> 100% WhatsApp-Native · 1,010+ AI Skills Auto-Loaded
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-white">QuantumClaw</h1>
          <p className="text-sm text-slate-400">
            No dashboard required. Link your WhatsApp once below, close this tab, and run everything directly from your{' '}
            <strong className="text-slate-200">WhatsApp Self-Chat</strong>.
          </p>
        </div>

        {/* Main Pairing / Connected Card */}
        <div className="rounded-2xl border border-slate-800 bg-[#111923] p-6 shadow-2xl space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  bridge.waLoggedIn ? 'bg-emerald-400 shadow-[0_0_10px_#34d399]' : 'bg-amber-400 animate-pulse'
                }`}
              />
              <span className="text-sm font-semibold text-white">
                {bridge.waLoggedIn
                  ? 'WhatsApp Linked & Running 24/7'
                  : bridge.running
                    ? 'Scan QR Code to Pair WhatsApp'
                    : 'Starting WhatsApp Engine...'}
              </span>
            </div>

            {!bridge.waLoggedIn && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setQrTick((n) => n + 1)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Refresh
                </button>
                <button
                  disabled={busy}
                  onClick={() => void resetSession()}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reset QR
                </button>
              </div>
            )}
          </div>

          {notice && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
              {notice}
            </div>
          )}

          {bridge.waLoggedIn ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400 mt-0.5" />
                <div className="space-y-1 text-xs text-emerald-100">
                  <p className="font-bold text-sm text-white">You&apos;re connected! Close this tab anytime.</p>
                  <p className="text-emerald-200/90">
                    Open <strong>WhatsApp → Message Yourself</strong> (Self-Chat) and send text or voice notes
                    (English / Hindi / Kannada). All <strong>1,010+ skills</strong> activate automatically in the
                    background based on what you ask.
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-2 text-xs">
                <p className="font-bold text-slate-200 flex items-center gap-1.5">
                  <MessageSquare className="h-3.5 w-3.5 text-emerald-400" /> Try texting these to your WhatsApp Self-Chat:
                </p>
                <ul className="space-y-1.5 text-slate-300">
                  <li>
                    • <code className="text-emerald-300">morning briefing</code> — Today&apos;s Needs You chats, missions &amp; drafts
                  </li>
                  <li>
                    • <code className="text-emerald-300">who is waiting on me?</code> — Instant Commitment Radar
                  </li>
                  <li>
                    • <code className="text-emerald-300">draft message to [Name] saying ...</code> — Drafts first; reply <strong>👍</strong> to send
                  </li>
                  <li>
                    • <code className="text-emerald-300">mission: follow up with [Name] by Friday</code> — Multi-day tracking
                  </li>
                  <li>
                    • <code className="text-emerald-300">save to wiki: ...</code> · <code className="text-emerald-300">block [Name]</code> · <code className="text-emerald-300">help</code>
                  </li>
                </ul>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-white flex items-center justify-center min-h-[300px]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/wa-bridge/qr?t=${qrTick}`}
                  alt="QuantumClaw WhatsApp QR Code"
                  className="w-full max-h-[380px] object-contain"
                />
              </div>
              <p className="text-center text-xs text-slate-400">
                On your phone: <strong>WhatsApp → Linked Devices → Link a Device → Scan QR</strong>
              </p>
            </div>
          )}

          {/* Guardrail Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-4 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              Approval-First Guardrail: <strong className="text-slate-200">{approvalFirst ? 'ON' : 'OFF'}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5 text-violet-400" />
              Synced Chats: <strong className="text-slate-200">{workspace?.chats.length ?? 0}</strong> · Wiki:{' '}
              <strong className="text-slate-200">{workspace?.wiki.length ?? 0}</strong>
            </span>
          </div>
        </div>

        {/* Tiny Collapsible Advanced Setup (API Key / Owner Phone) */}
        <div className="rounded-2xl border border-slate-800/80 bg-[#111923]/70">
          <button
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex w-full items-center justify-between px-5 py-3.5 text-xs font-semibold text-slate-300 hover:text-white"
          >
            <span>Optional Setup (AI API Key, Owner Phone &amp; Privacy)</span>
            {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showAdvanced && (
            <form onSubmit={(e) => void saveMinimalSettings(e)} className="border-t border-slate-800 p-5 space-y-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">Your WhatsApp Number (with country code)</label>
                <input
                  value={ownerPhone}
                  onChange={(e) => setOwnerPhone(e.target.value)}
                  placeholder="919380815125"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-slate-400 mb-1">Sarvam API Key</label>
                  <input
                    type="password"
                    value={sarvamKey}
                    onChange={(e) => setSarvamKey(e.target.value)}
                    placeholder="Optional (EN/HI/KN)"
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">OpenAI API Key</label>
                  <input
                    type="password"
                    value={openaiKey}
                    onChange={(e) => setOpenaiKey(e.target.value)}
                    placeholder="sk-..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Gemini API Key</label>
                  <input
                    type="password"
                    value={geminiKey}
                    onChange={(e) => setGeminiKey(e.target.value)}
                    placeholder="AIza..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-white"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={approvalFirst}
                    onChange={(e) => setApprovalFirst(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  Approval-First Guardrail (Draft before sending)
                </label>
                <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={excludeGroups}
                    onChange={(e) => setExcludeGroups(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  Ignore WhatsApp Groups
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" /> Save Settings
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
