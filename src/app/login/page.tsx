'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, MessageSquare, ShieldCheck, Sparkles } from 'lucide-react';

export default function QuantumClawLoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'email' | 'whatsapp'>('email');
  const [email, setEmail] = useState('naveen@qwai.agentarjun.tech');
  const [password, setPassword] = useState('QuantumClaw@2026!');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          mode === 'whatsapp'
            ? { mode: 'whatsapp', phone: `91${phone.replace(/\D/g, '').slice(-10)}` }
            : { mode: 'email', email, password }
        ),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error || 'Could not sign in.');
        return;
      }
      router.push('/today');
    } catch {
      setError('Network error — please try again.');
    } finally {
      setLoading(false);
    }
  }

  async function handleQuickContinue() {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'google_demo' }),
      });
      const json = await res.json();
      if (json.ok) router.push('/today');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#111827] flex flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-[420px] space-y-6">
        {/* Top Logo */}
        <div className="flex flex-col items-center text-center space-y-3">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#111827] text-emerald-400 shadow-sm">
              <Sparkles className="h-5 w-5" />
            </span>
            <span className="text-lg font-bold tracking-tight text-[#111827]">QuantumClaw</span>
          </Link>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#111827]">Set up your QuantumClaw</h1>
            <p className="mt-1 text-sm text-[#6B7280]">
              Sign in to link your WhatsApp and launch your private executive assistant.
            </p>
          </div>
        </div>

        {/* Auth Card */}
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-6 shadow-sm space-y-5">
          {/* Primary Instant Workspace Login (Perisclaw "Continue with Google" slot) */}
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleQuickContinue()}
            className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-[#111827] px-4 py-3 text-sm font-semibold text-white hover:bg-black transition-colors disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4 text-emerald-400" />
            Continue as Workspace Owner (Naveen)
          </button>

          <div className="relative flex items-center justify-center">
            <div className="w-full border-t border-[#E5E7EB]" />
            <span className="bg-white px-3 text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]">or</span>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 rounded-xl bg-[#F4F4F6] p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setMode('email')}
              className={`rounded-lg py-2 transition-colors ${
                mode === 'email' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Email &amp; Password
            </button>
            <button
              type="button"
              onClick={() => setMode('whatsapp')}
              className={`rounded-lg py-2 transition-colors ${
                mode === 'whatsapp' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              WhatsApp Number
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5 text-sm">
            {mode === 'email' ? (
              <>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#374151]">Work Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full rounded-xl border border-[#E5E7EB] px-3.5 py-2.5 text-sm focus:border-[#111827] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#374151]">Password</label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-[#E5E7EB] px-3.5 py-2.5 text-sm focus:border-[#111827] focus:outline-none"
                  />
                </div>
              </>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#374151]">WhatsApp Number</label>
                <div className="flex items-center gap-2">
                  <span className="rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] px-3 py-2.5 text-sm font-semibold text-[#374151]">
                    🇮🇳 +91
                  </span>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="98765 43210"
                    className="flex-1 rounded-xl border border-[#E5E7EB] px-3.5 py-2.5 text-sm focus:border-[#111827] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#111827] bg-white px-4 py-2.5 text-sm font-semibold text-[#111827] hover:bg-[#F4F4F6] transition-colors disabled:opacity-50"
            >
              {mode === 'whatsapp' ? (
                <>
                  <MessageSquare className="h-4 w-4 text-emerald-600" /> Continue with WhatsApp
                </>
              ) : (
                <>
                  Sign in to QuantumClaw <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          <div className="flex items-center justify-center gap-1.5 pt-1 text-[11px] text-[#6B7280]">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            <span>Isolated private container · Start your 7-day free trial. No card required.</span>
          </div>
        </div>

        <p className="text-center text-xs text-[#6B7280]">
          <Link href="/" className="hover:text-[#111827] underline">
            ← Back to QuantumClaw home
          </Link>
        </p>
      </div>
    </div>
  );
}
