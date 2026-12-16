import Link from 'next/link';
import { Sparkles, ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy - Qone',
  description: 'Privacy Policy and Google API Services User Data Policy disclosure for Qone by QuantumWeave AI.',
};

export default function PrivacyPolicyPage() {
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
            <h1 className="text-3xl font-bold tracking-tight text-[#111827]">Privacy Policy</h1>
            <p className="text-sm text-[#6B7280]">
              Effective Date: December 16, 2026 &middot; Qone by QuantumWeave AI / BrandMint AI
            </p>
          </div>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">1. Overview</h2>
            <p>
              Qone (&ldquo;we&rdquo;, &ldquo;our&rdquo;, or &ldquo;us&rdquo;) provides a private executive assistant
              workspace hosted at <code>https://qone.agentarjun.tech</code> that connects to your authorized
              communication and productivity tools, including WhatsApp and Google Workspace (Gmail, Google Calendar,
              Google Drive, Google Sheets, and Google Contacts), solely at your request.
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">2. Information We Access and Use</h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Account Information:</strong> Your name, email address, and workspace settings used to
                authenticate your session and personalize Qone.
              </li>
              <li>
                <strong>Google Workspace Data (Optional, User-Authorized):</strong> Only when you explicitly connect
                Google via OAuth, Qone accesses the specific scopes you approve (such as reading or drafting Gmail
                messages, viewing or creating Calendar events, searching Drive files, reading Sheets, or looking up
                Contacts) strictly to answer your queries and execute actions you request.
              </li>
              <li>
                <strong>WhatsApp Messages &amp; Media:</strong> Messages you send to Qone or sync from your linked
                WhatsApp session are processed only to generate briefings, summaries, reminders, and requested replies
                within your private workspace.
              </li>
            </ul>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">
              3. Google API Services User Data Policy (Limited Use Disclosure)
            </h2>
            <p>
              Qone&apos;s use and transfer to any other app of information received from Google APIs will adhere to the{' '}
              <a
                href="https://developers.google.com/terms/api-services-user-data-policy"
                target="_blank"
                rel="noopener noreferrer"
                className="underline text-[#111827] hover:text-emerald-700"
              >
                Google API Services User Data Policy
              </a>
              , including the Limited Use requirements:
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>We do not sell Google user data or use it for advertising, retargeting, or profiling.</li>
              <li>
                We do not use Google Workspace data to train generalized artificial intelligence or machine learning
                models.
              </li>
              <li>
                Data retrieved from Google APIs is processed solely to provide the user-facing assistant features you
                actively invoke and is never shared with unauthorized third parties.
              </li>
            </ul>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">4. Data Storage, Security &amp; Retention</h2>
            <p>
              Your workspace state, OAuth tokens, and synced records are stored on our dedicated private server
              infrastructure with TLS encryption in transit. OAuth tokens remain stored only while your integration is
              connected. You can disconnect Google Workspace or WhatsApp at any time inside Qone, or revoke access
              directly from your{' '}
              <a
                href="https://myaccount.google.com/permissions"
                target="_blank"
                rel="noopener noreferrer"
                className="underline text-[#111827] hover:text-emerald-700"
              >
                Google Account Permissions
              </a>{' '}
              page.
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">5. Data Deletion &amp; Contact</h2>
            <p>
              To request immediate deletion of your Qone workspace data or ask any privacy questions, contact us at{' '}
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
