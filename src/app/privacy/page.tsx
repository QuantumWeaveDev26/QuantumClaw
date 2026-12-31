import Link from 'next/link';
import { Sparkles, ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy - Qone',
  description:
    'Privacy Policy, Google API Services User Data Policy, Google Play Data Safety, Android permissions, and Self-Service Account Deletion disclosure for Qone by QuantumWeave AI.',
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
              Effective Date: December 31, 2026 &middot; Qone Web App &amp; Android App (
              <code>ai.quantumweave.qone</code>) by QuantumWeave AI / BrandMint AI
            </p>
          </div>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">1. Overview</h2>
            <p>
              Qone (&ldquo;we&rdquo;, &ldquo;our&rdquo;, or &ldquo;us&rdquo;) provides a private executive assistant
              workspace hosted at <code>https://qone.agentarjun.tech</code> and distributed on Android as{' '}
              <strong>Qone</strong> (package <code>ai.quantumweave.qone</code>). Qone connects to your authorized
              communication and productivity tools, including WhatsApp and Google Workspace (Gmail, Google Calendar,
              Google Drive, Google Sheets, and Google Contacts), solely at your request.
            </p>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">2. Information We Access and Use</h2>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Account Information:</strong> Your name, email address, WhatsApp phone number, and workspace
                preferences used to authenticate your session and personalize Qone.
              </li>
              <li>
                <strong>Google Workspace Data (Optional, User-Authorized):</strong> Only when you explicitly connect
                Google via OAuth, Qone accesses the specific scopes you approve (such as reading or drafting Gmail
                messages, viewing or creating Calendar events, searching Drive files, reading Sheets, or looking up
                Contacts) strictly to answer your queries and execute actions you request.
              </li>
              <li>
                <strong>WhatsApp Messages &amp; Media:</strong> Messages you send to Qone or sync from your linked
                WhatsApp session are processed only to generate briefings, summaries, commitment tracking, security
                alerts, and approval-first reply drafts within your private workspace.
              </li>
              <li>
                <strong>Mobile Device Registration (Optional):</strong> When you sign in via the Qone Android app or
                enable notifications, we store minimal device metadata (platform, device model name, app version, and
                optional push token) solely to deliver your chosen alerts and manage active sessions.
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
            <h2 className="text-lg font-semibold text-[#111827]">
              4. Android Mobile Application &amp; Device Permissions (Google Play Data Safety)
            </h2>
            <p>
              The Qone Android application (<code>ai.quantumweave.qone</code>) follows data minimization and requests
              device permissions strictly at runtime for explicit, user-initiated features:
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Microphone &amp; Speech Recognition (Voice-to-Qone):</strong> Accessed strictly on-tap when you
                actively press the microphone control to dictate a command, note, or reply draft. Qone never listens or
                records audio in the background, and voice inputs are never sold or used for advertising.
              </li>
              <li>
                <strong>Notifications:</strong> Used solely to deliver actionable alerts you enable (Pending Approval
                drafts, approaching or overdue Commitment deadlines, Exposed-Secret security warnings, and urgent
                unanswered human chats), honoring your configured quiet hours.
              </li>
              <li>
                <strong>Biometric Hardware (On-Device Only):</strong> Optional biometric app lock is handled
                exclusively on your Android device via AndroidX <code>BiometricPrompt</code> and the Android hardware
                keystore. Qone never receives, transmits, or stores your fingerprint, face, or biometric template data.
              </li>
              <li>
                <strong>Android Share Sheet:</strong> Text, links, or notes shared into Qone via the Android Share Sheet
                are processed only when you explicitly choose Qone as the destination app.
              </li>
              <li>
                <strong>No Ad SDKs &amp; No Data Sales:</strong> Qone contains zero third-party advertising SDKs,
                does not track you across other apps, and encrypts all network traffic over HTTPS/TLS in transit.
              </li>
            </ul>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">
              5. AES-256-GCM Encrypted Browser Vault
            </h2>
            <p>
              If you choose to store website credentials in Qone&apos;s Browser Vault for automated cloud-browser
              sign-ins:
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Encrypted at Rest:</strong> Every saved password is encrypted at rest using authenticated{' '}
                <strong>AES-256-GCM</strong> encryption with a unique initialization vector and authentication tag.
              </li>
              <li>
                <strong>Origin-Locked Injection:</strong> Vault secrets are strictly bound to their normalized website
                origin and can only be filled into matching login pages during an authorized browser action.
              </li>
              <li>
                <strong>Zero AI or Client Exposure:</strong> Plaintext vault passwords are never sent to AI language
                models, never logged in chat transcripts, and never returned in client workspace API responses (only
                masked placeholders and metadata are displayed).
              </li>
            </ul>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">6. Data Storage, Security &amp; Retention</h2>
            <p>
              Your workspace state, OAuth tokens, and synced records are stored on our dedicated private server
              infrastructure with HTTPS/TLS encryption in transit. OAuth tokens remain stored only while your
              integration is connected. You can disconnect Google Workspace or WhatsApp at any time inside Qone, or
              revoke access directly from your{' '}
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

          <section id="account-deletion" className="scroll-mt-24 space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">
              7. Self-Service Account &amp; Data Deletion
            </h2>
            <p>
              You have full control over your workspace data and may permanently delete your account data at any time
              using either of the following methods:
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Instant In-App Deletion (Web &amp; Android):</strong> Open Qone, navigate to{' '}
                <strong>Settings &rarr; Mobile App &amp; Account &rarr; Delete All Workspace Data</strong>, and confirm
                deletion. This immediately disconnects and deletes stored Google OAuth tokens, permanently erases your
                synced WhatsApp workspace data, commitments, approval drafts, watch rules, registered mobile devices,
                and AES-256-GCM Browser Vault entries, and ends your active session.
              </li>
              <li>
                <strong>Email Deletion Request:</strong> If you cannot access the app, email{' '}
                <a
                  href="mailto:team.quantumweaveai@gmail.com"
                  className="underline text-[#111827] hover:text-emerald-700"
                >
                  team.quantumweaveai@gmail.com
                </a>{' '}
                from your registered account email with the subject &ldquo;Qone Account Deletion Request&rdquo;. We
                will permanently erase your workspace data, OAuth tokens, and vault entries within{' '}
                <strong>48 hours</strong> and confirm completion by email.
              </li>
            </ul>
          </section>

          <section className="space-y-3 text-sm leading-relaxed text-[#374151]">
            <h2 className="text-lg font-semibold text-[#111827]">8. Contact Us</h2>
            <p>
              For any privacy inquiries, security reports, or data-rights requests, contact QuantumWeave AI at{' '}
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
