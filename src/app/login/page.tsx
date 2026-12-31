'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Eye, EyeOff, ShieldCheck, UserPlus } from 'lucide-react';

export default function QoneLoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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
    <div className="min-h-[100dvh] bg-[#F8F9FA] text-[#111827] flex flex-col items-center justify-between px-4 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="w-full max-w-[430px] my-auto space-y-5 sm:space-y-6">
        {/* Top Logo */}
        <div className="flex flex-col items-center text-center space-y-3">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <img
              src="/icons/icon-192.png"
              alt="Qone"
              width={44}
              height={44}
              className="h-11 w-11 rounded-xl shadow-sm"
            />
            <span className="text-xl font-bold tracking-tight text-[#111827]">Qone</span>
          </Link>
          <div className="px-1">
            <h1 className="text-2xl font-bold tracking-tight text-[#111827]">
              {mode === 'signup' ? 'Create your Qone account' : 'Sign in to Qone'}
            </h1>
            <p className="mt-1 text-sm text-[#6B7280] leading-relaxed">
              {mode === 'signup'
                ? 'Get your private WhatsApp Executive Assistant workspace in 60 seconds.'
                : 'Access your private WhatsApp assistant, Cloud Browser, and Google Workspace tools.'}
            </p>
          </div>
        </div>

        {/* Auth Card */}
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 shadow-sm space-y-5">
          {/* Mode Tabs */}
          <div className="grid grid-cols-2 rounded-xl bg-[#F4F4F6] p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`min-h-[40px] rounded-lg py-2 transition-colors ${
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
              className={`min-h-[40px] rounded-lg py-2 transition-colors ${
                mode === 'signup' ? 'bg-white text-[#111827] shadow-xs' : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {mode === 'signup' && (
              <>
                <div>
                  <label htmlFor="qone-name" className="mb-1.5 block text-xs font-semibold text-[#374151]">
                    Full Name
                  </label>
                  <input
                    id="qone-name"
                    type="text"
                    required
                    autoComplete="name"
                    enterKeyHint="next"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    className="w-full min-h-[46px] rounded-xl border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-base sm:text-sm focus:border-[#111827] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="qone-phone" className="mb-1.5 block text-xs font-semibold text-[#374151]">
                    WhatsApp Number
                  </label>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="min-h-[46px] inline-flex items-center rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] px-3 py-2.5 text-base sm:text-sm font-semibold text-[#374151] shrink-0">
                      +91
                    </span>
                    <input
                      id="qone-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel-national"
                      enterKeyHint="next"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="98765 43210"
                      className="flex-1 min-w-0 min-h-[46px] rounded-xl border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-base sm:text-sm focus:border-[#111827] focus:outline-none"
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-[#6B7280] leading-snug">
                    Used to link your chats with Qone (+91 91879 51540) privately.
                  </p>
                </div>
              </>
            )}

            <div>
              <label htmlFor="qone-email" className="mb-1.5 block text-xs font-semibold text-[#374151]">
                Work Email
              </label>
              <input
                id="qone-email"
                type="email"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="email"
                enterKeyHint="next"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="w-full min-h-[46px] rounded-xl border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-base sm:text-sm focus:border-[#111827] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="qone-password" className="mb-1.5 block text-xs font-semibold text-[#374151]">
                Password
              </label>
              <div className="relative">
                <input
                  id="qone-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  enterKeyHint="go"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full min-h-[46px] rounded-xl border border-[#E5E7EB] bg-white pl-3.5 pr-11 py-2.5 text-base sm:text-sm focus:border-[#111827] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center absolute right-0.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#111827] px-4 py-3 text-sm font-semibold text-white hover:bg-black transition-colors disabled:opacity-50"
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

          <div className="flex items-start gap-2.5 rounded-xl bg-[#F8F9FA] px-3 py-2.5 text-[11px] text-[#6B7280] leading-relaxed">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
            <span>
              Every account runs in its own isolated workspace. Approval-first guardrails are ON by default.
            </span>
          </div>
        </div>
      </div>

      {/* Play Store & Mobile Compliant Legal Footer */}
      <footer className="w-full max-w-[430px] pt-6 text-center space-y-2">
        <p className="text-[11px] text-[#6B7280] leading-relaxed">
          By continuing, you agree to Qone&apos;s{' '}
          <Link href="/terms" className="font-medium text-[#111827] underline hover:text-emerald-700">
            Terms of Service
          </Link>{' '}
          and{' '}
          <Link href="/privacy" className="font-medium text-[#111827] underline hover:text-emerald-700">
            Privacy Policy
          </Link>
          .
        </p>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-[#6B7280]">
          <Link href="/" className="py-1 hover:text-[#111827] transition-colors">
            Home
          </Link>
          <span>·</span>
          <Link href="/privacy" className="py-1 underline hover:text-[#111827] transition-colors">
            Privacy Policy
          </Link>
          <span>·</span>
          <Link href="/terms" className="py-1 underline hover:text-[#111827] transition-colors">
            Terms of Service
          </Link>
        </div>
      </footer>
    </div>
  );
}
