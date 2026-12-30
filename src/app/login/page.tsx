'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, ShieldCheck, Sparkles, UserPlus } from 'lucide-react';

export default function QoneLoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const payload =
        mode === 'signup'
          ? {
              action: 'signup',
              name: name.trim(),
              email: email.trim(),
              phone: phone.replace(/\D/g, ''),
              password,
            }
          : {
              action: 'login',
              email: email.trim(),
              password,
            };

      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error || (mode === 'signup' ? 'Could not create account.' : 'Could not sign in.'));
        return;
      }
      const nextParam =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('next') || ''
          : '';
      const safeNext =
        nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/today';
      router.push(safeNext);
    } catch {
      setError('Network error — please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#111827] flex flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-[430px] space-y-6">
        {/* Top Logo */}
        <div className="flex flex-col items-center text-center space-y-3">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#111827] text-emerald-400 shadow-sm">
              <Sparkles className="h-5 w-5" />
            </span>
            <span className="text-lg font-bold tracking-tight text-[#111827]">Qone</span>
          </Link>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#111827]">
              {mode === 'signup' ? 'Create your Qone account' : 'Sign in to Qone'}
            </h1>
            <p className="mt-1 text-sm text-[#6B7280]">
              {mode === 'signup'
                ? 'Get your own private WhatsApp Executive Assistant workspace in 60 seconds.'
                : 'Access your private WhatsApp assistant, inbox, and Google Workspace tools.'}
            </p>
          </div>
        </div>

        {/* Auth Card */}
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-6 shadow-sm space-y-5">
          {/* Mode Tabs */}
          <div className="grid grid-cols-2 rounded-xl bg-[#F4F4F6] p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`rounded-lg py-2 transition-colors ${
                mode === 'login' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError('');
              }}
              className={`rounded-lg py-2 transition-colors ${
                mode === 'signup' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5 text-sm">
            {mode === 'signup' && (
              <>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#374151]">Full Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    className="w-full rounded-xl border border-[#E5E7EB] px-3.5 py-2.5 text-sm focus:border-[#111827] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#374151]">WhatsApp Number</label>
                  <div className="flex items-center gap-2">
                    <span className="rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] px-3 py-2.5 text-sm font-semibold text-[#374151]">
                      +91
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
                  <p className="mt-1 text-[11px] text-[#6B7280]">
                    Used to link your chats with Qone (+91 91879 51540) privately.
                  </p>
                </div>
              </>
            )}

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
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-[#E5E7EB] px-3.5 py-2.5 text-sm focus:border-[#111827] focus:outline-none"
              />
            </div>

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#111827] px-4 py-3 text-sm font-semibold text-white hover:bg-black transition-colors disabled:opacity-50"
            >
              {mode === 'signup' ? (
                <>
                  <UserPlus className="h-4 w-4 text-emerald-400" />
                  {loading ? 'Creating workspace...' : 'Create Private Workspace'}
                </>
              ) : (
                <>
                  {loading ? 'Signing in...' : 'Sign In'}
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          <div className="flex items-center gap-2 rounded-xl bg-[#F8F9FA] px-3 py-2.5 text-[11px] text-[#6B7280]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>Every account runs in its own isolated workspace. Approval-first guardrails are ON by default.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
