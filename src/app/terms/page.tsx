import Link from 'next/link';
import { Sparkles, ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Terms of Service - Qone',
  description:
    'Terms of Service for the Qone Web Application and Qone Android Mobile Application (ai.quantumweave.qone) by QuantumWeave AI.',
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
              Effective Date: December 31, 2026 &middot; Qone Web App &amp; Android App (
              <code>ai.quantumweave.qone</code>) by QuantumWeave AI / BrandMint AI
            </p>
          </div>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">1. Acceptance of Terms</h2>
            <p>
              These Terms of Service govern your access to and use of both the <strong>Qone Web Application</strong>{' '}
              hosted at <code>https://qone.agentarjun.tech</code> and the <strong>Qone Android Mobile Application</strong>{' '}
              (package <code>ai.quantumweave.qone</code>, distributed via Google Play and Trusted Web Activity). By
              installing, accessing, or using Qone on web or Android, you agree to these Terms and our{' '}
              <Link href="/privacy" className="underline text-[#111827] hover:text-emerald-700">
                Privacy Policy
              </Link>
              .
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">2. Authorized Use &amp; Account Security</h2>
            <p>
              You are responsible for maintaining the confidentiality of your Qone credentials, device biometric lock
              settings, and Browser Vault entries, and for ensuring you have the right to connect any third-party
              accounts (such as WhatsApp or Google Workspace) to your workspace. You agree not to use Qone for
              unlawful, abusive, deceptive, or unauthorized bulk messaging activities.
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">3. Android Mobile Application Terms</h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>License:</strong> Subject to these Terms, QuantumWeave AI grants you a limited, revocable,
                non-exclusive, non-transferable license to install and use the Qone Android application (
                <code>ai.quantumweave.qone</code>) on Android devices you own or control for your personal or
                authorized business workflows.
              </li>
              <li>
                <strong>Google Play Distribution:</strong> If you download Qone from Google Play, your use is also
                subject to the Google Play Terms of Service. Google is not responsible for providing maintenance or
                support for Qone.
              </li>
              <li>
                <strong>Optional Device Features:</strong> Microphone dictation, system notifications, biometric app
                lock, and Share Sheet ingestion are optional features you may grant or revoke at any time in your
                Android device settings or inside Qone.
              </li>
            </ul>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">4. Third-Party Integrations</h2>
            <p>
              Qone integrates with third-party platforms including Google Workspace (Gmail, Calendar, Drive, Sheets,
              Contacts) and Meta WhatsApp. Your use of those services remains governed by their respective terms and
              policies. You may disconnect any integration at any time.
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">5. Approval-First Controls &amp; AI Output</h2>
            <p>
              Qone provides approval-first guardrails for outbound messages, emails, and WhatsApp Status updates. You
              remain solely responsible for reviewing AI-generated drafts, commitment summaries, calendar actions, and
              automated browser steps before approving or relying on them for critical business decisions.
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">6. Service Availability, Termination &amp; Data Deletion</h2>
            <p>
              Qone is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis without warranties of any
              kind to the fullest extent permitted by law. You may stop using Qone and permanently delete your
              workspace data at any time via{' '}
              <Link href="/privacy#account-deletion" className="underline text-[#111827] hover:text-emerald-700">
                Self-Service Account &amp; Data Deletion
              </Link>
              .
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">7. Contact</h2>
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
