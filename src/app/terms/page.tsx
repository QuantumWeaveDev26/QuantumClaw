import Link from 'next/link';
import { Sparkles, ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Terms of Service - Qone',
  description: 'Terms of Service for Qone by QuantumWeave AI.',
};

export default function TermsOfServicePage() {
  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#111827]">
      <header className="sticky top-0 z-40 border-b border-[#E5E7EB] bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#111827] text-emerald-400">
              <Sparkles className="h-4 w-4" />
            </span>
            <span className="text-base font-bold tracking-tight text-[#111827]">Qone</span>
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#6B7280] hover:text-[#111827] transition-colors"
          >
            <ArrowLeft className="h-4 w-4" /> Back to home
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-12">
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-8 sm:p-10 shadow-sm space-y-8">
          <div className="space-y-2 border-b border-[#E5E7EB] pb-6">
            <h1 className="text-3xl font-bold tracking-tight text-[#111827]">Terms of Service</h1>
            <p className="text-sm text-[#6B7280]">
              Effective Date: December 16, 2026 &middot; Qone by QuantumWeave AI / BrandMint AI
            </p>
          </div>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">1. Acceptance of Terms</h2>
            <p>
              By accessing or using Qone at <code>https://qone.agentarjun.tech</code>, you agree to these Terms of
              Service and our{' '}
              <Link href="/privacy" className="underline text-[#111827] hover:text-emerald-700">
                Privacy Policy
              </Link>
              .
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">2. Authorized Use</h2>
            <p>
              You are responsible for maintaining the confidentiality of your Qone credentials and for ensuring you have
              the right to connect any third-party accounts (such as WhatsApp or Google Workspace) to your workspace.
              You agree not to use Qone for unlawful, abusive, or unauthorized bulk messaging activities.
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">3. Third-Party Integrations</h2>
            <p>
              Qone integrates with third-party platforms including Google Workspace and Meta WhatsApp. Your use of those
              services remains governed by their respective terms and policies. You may disconnect any integration at any
              time.
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">4. Service Availability &amp; Liability</h2>
            <p>
              Qone is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis. You should review
              AI-generated drafts, summaries, and actions before relying on them for critical business decisions.
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">5. Contact</h2>
            <p>
              Questions about these Terms may be sent to{' '}
              <a href="mailto:team.quantumweaveai@gmail.com" className="underline text-[#111827] hover:text-emerald-700">
                team.quantumweaveai@gmail.com
              </a>
              .
            </p>
          </section>
        </div>
      </main>

      <footer className="border-t border-[#E5E7EB] bg-white px-6 py-8 text-center text-xs text-[#6B7280] space-x-4">
        <span>&copy; {new Date().getFullYear()} Qone by QuantumWeave AI / BrandMint AI</span>
        <Link href="/privacy" className="underline hover:text-[#111827]">Privacy Policy</Link>
        <Link href="/terms" className="underline hover:text-[#111827]">Terms of Service</Link>
      </footer>
    </div>
  );
}
