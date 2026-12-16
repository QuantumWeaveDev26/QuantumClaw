import Link from 'next/link';
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  Clock,
  Cpu,
  KeyRound,
  Layers,
  Lock,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';

export default function Q1LandingPage() {
  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#111827] selection:bg-emerald-100 selection:text-emerald-900">
      {/* Minimal Sticky Navbar */}
      <header className="sticky top-0 z-40 border-b border-[#E5E7EB] bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#111827] text-emerald-400">
              <Sparkles className="h-4 w-4" />
            </span>
            <span className="text-base font-bold tracking-tight text-[#111827]">Qone</span>
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#6B7280]">
            <a href="#features" className="hover:text-[#111827] transition-colors">Features</a>
            <a href="#how-it-works" className="hover:text-[#111827] transition-colors">How it works</a>
            <a href="#security" className="hover:text-[#111827] transition-colors">Security</a>
            <a href="#pricing" className="hover:text-[#111827] transition-colors">Pricing</a>
          </nav>

          <div className="flex items-center gap-3">
            <Link
              href="/login"
              className="hidden sm:inline-block text-sm font-medium text-[#4B5563] hover:text-[#111827] transition-colors"
            >
              Sign in
            </Link>
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111827] px-4 py-2 text-sm font-semibold text-white hover:bg-black transition-colors"
            >
              Start for free <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Editorial Minimal Hero */}
      <section className="px-6 pt-20 pb-20 text-center bg-gradient-to-b from-white to-[#FAFAFA]">
        <div className="mx-auto max-w-4xl space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-white px-4 py-1.5 text-xs font-medium text-[#4B5563] shadow-xs">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            Built by QuantumWeave AI Â· Isolated Private Assistant
          </div>

          <h1 className="text-4xl sm:text-6xl font-bold tracking-tight leading-[1.08] text-[#111827]">
            Meet Qone.
            <br />
            <span className="font-serif-heading italic font-normal text-[#4B5563]">Your Executive Assistant</span>
            <br />
            On <span className="text-emerald-600">WhatsApp</span>
          </h1>

          <p className="mx-auto max-w-2xl text-base sm:text-lg text-[#4B5563] leading-relaxed">
            Not another clunky chatbot. Qone <em className="text-[#111827] font-medium">lives</em> inside your
            WhatsApp â€” with full context of your conversations, commitments, voice notes (English, Hindi &amp; Kannada),
            and approval-first safety guardrails.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-full bg-[#111827] px-6 py-3.5 text-sm font-semibold text-white hover:bg-black transition-all shadow-sm"
            >
              Start for free <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href="#how-it-works"
              className="inline-flex items-center gap-2 rounded-full border border-[#D1D5DB] bg-white px-6 py-3.5 text-sm font-semibold text-[#111827] hover:bg-[#F4F4F6] transition-colors"
            >
              See how it works
            </a>
          </div>
          <p className="text-xs text-[#6B7280]">
            Start your 7-day free trial Â· No card required Â· Works with your existing WhatsApp
          </p>
        </div>

        {/* Clean White Product Preview Card */}
        <div className="mx-auto mt-14 max-w-5xl rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 shadow-sm text-left">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-[#111827]">
                <span>Today Â· Commitment Radar</span>
                <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                  Live
                </span>
              </div>
              <div className="space-y-2 text-xs">
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5">
                  <div className="font-semibold text-amber-900">Needs You (3)</div>
                  <p className="text-[#4B5563] mt-0.5">Rakesh asked for revised pricing quote Â· 14m ago</p>
                </div>
                <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-2.5">
                  <div className="font-semibold text-sky-900">Waiting (5)</div>
                  <p className="text-[#4B5563] mt-0.5">Vendor agreement sign-off Â· Auto follow-up Fri 5 PM</p>
                </div>
                <div className="rounded-lg border border-[#E5E7EB] bg-white p-2.5">
                  <div className="font-semibold text-[#111827]">Morning Briefing</div>
                  <p className="text-[#6B7280] mt-0.5">Sent to your Self-Chat daily at 9:30 AM IST</p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                <MessageSquare className="h-4 w-4 text-emerald-600" /> WhatsApp &ldquo;Message Yourself&rdquo;
              </div>
              <div className="space-y-2 text-xs">
                <div className="ml-auto max-w-[85%] rounded-xl bg-[#111827] px-3 py-2 text-white">
                  Draft a polite reply to Rakesh confirming our 4 PM slot today
                </div>
                <div className="max-w-[92%] rounded-xl bg-white border border-[#E5E7EB] px-3 py-2 text-[#111827] space-y-1 shadow-2xs">
                  <p className="font-semibold text-emerald-700">Approval Draft Ready</p>
                  <p className="text-[#374151]">
                    &ldquo;Hi Rakesh, confirming our quick 10-min call today at 4:00 PM IST. Looking forward!&rdquo;
                  </p>
                  <p className="text-[11px] text-[#6B7280]">Reply ðŸ‘ or &ldquo;send&rdquo; to deliver.</p>
                </div>
                <div className="ml-auto w-fit rounded-xl bg-[#111827] px-3 py-1 text-sm text-white">ðŸ‘</div>
              </div>
            </div>

            <div className="rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-[#111827]">
                <span>Autonomous Missions &amp; MCP</span>
                <Cpu className="h-4 w-4 text-[#4B5563]" />
              </div>
              <div className="space-y-2 text-xs">
                <div className="rounded-lg border border-[#E5E7EB] bg-white p-2.5">
                  <div className="font-semibold text-[#111827]">Mission: Close Proposal</div>
                  <p className="text-[#6B7280] mt-0.5">Checks in every 24h until signed Â· Alerts on pushback</p>
                </div>
                <div className="rounded-lg border border-[#E5E7EB] bg-white p-2.5">
                  <div className="font-semibold text-[#111827]">MCP Connected</div>
                  <p className="text-[#6B7280] mt-0.5">Claude, ChatGPT &amp; Cursor query your WhatsApp safely</p>
                </div>
                <div className="rounded-lg border border-[#E5E7EB] bg-white p-2.5">
                  <div className="font-semibold text-[#111827]">Voice Notes (EN / HI / KN)</div>
                  <p className="text-[#6B7280] mt-0.5">Speak naturally â€” transcribed via Sarvam Saaras v3</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Core Features Grid */}
      <section id="features" className="border-t border-[#E5E7EB] bg-white px-6 py-20">
        <div className="mx-auto max-w-6xl space-y-12">
          <div className="max-w-2xl space-y-3">
            <h2 className="text-3xl font-bold tracking-tight text-[#111827]">
              Everything an executive assistant does â€” right inside WhatsApp
            </h2>
            <p className="text-[#6B7280] text-sm sm:text-base">
              No separate bot number. Link your own WhatsApp as a Linked Device and let Qone keep your chats,
              follow-ups, and commitments organized 24/7.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[
              {
                icon: Layers,
                title: 'Today 3-Pane Commitment Radar',
                desc: 'Automatically sorts allowed chats into Needs You, Waiting, and Later â€” paired with the live thread and an inline draft assistant.',
              },
              {
                icon: ShieldCheck,
                title: 'Approval-First Safety Guardrail',
                desc: 'Nothing leaves your WhatsApp without your approval. Drafts land in your self-chat first â€” reply ðŸ‘ or "send" to deliver.',
              },
              {
                icon: Zap,
                title: 'Autonomous Multi-Day Missions',
                desc: 'Assign goals like "Get the signed quote from Vendor X by Friday" and let Qone follow up and alert you on pushback.',
              },
              {
                icon: Bell,
                title: 'Morning & Evening Briefings',
                desc: 'Daily IST digests delivered straight to your WhatsApp summarizing unanswered bottlenecks, due reminders, and pending drafts.',
              },
              {
                icon: KeyRound,
                title: 'Encrypted Browser Vault & Hard Rules',
                desc: 'Store website logins by alias without pasting passwords in chat, and set plain-English Hard Rules checked before every action.',
              },
              {
                icon: Cpu,
                title: 'Apps & Symmetric MCP Server',
                desc: 'Connect Gmail, Google Calendar, Drive, Sheets, Contacts, Notion & HubSpot â€” and expose Qone to Claude/ChatGPT via scoped MCP.',
              },
            ].map((f) => {
              const Icon = f.icon;
              return (
                <div
                  key={f.title}
                  className="rounded-2xl border border-[#E5E7EB] bg-[#FAFAFA] p-6 space-y-3 hover:border-[#D1D5DB] transition-colors"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white border border-[#E5E7EB] text-[#111827]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-base font-bold text-[#111827]">{f.title}</h3>
                  <p className="text-sm text-[#4B5563] leading-relaxed">{f.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3-Step How It Works */}
      <section id="how-it-works" className="border-t border-[#E5E7EB] bg-[#FAFAFA] px-6 py-20">
        <div className="mx-auto max-w-5xl space-y-12">
          <div className="text-center space-y-2">
            <h2 className="text-3xl font-bold tracking-tight text-[#111827]">Live in under 60 seconds</h2>
            <p className="text-[#6B7280] text-sm sm:text-base">
              Zero API approvals. Works directly with your existing WhatsApp.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              {
                step: '01',
                title: 'Sign in & Add Your Number',
                desc: 'Open your isolated Qone workspace and enter your WhatsApp number.',
              },
              {
                step: '02',
                title: 'Scan One QR Code',
                desc: 'Link via WhatsApp â†’ Linked Devices. Personal and family chats stay protected by Blocked Chats.',
              },
              {
                step: '03',
                title: 'Say "hello" in Message Yourself',
                desc: 'Complete the 30-second welcome interview inside WhatsApp â€” and run your day by text or voice note.',
              },
            ].map((s) => (
              <div key={s.step} className="rounded-2xl border border-[#E5E7EB] bg-white p-6 space-y-2 shadow-2xs">
                <span className="text-xs font-bold tracking-widest text-emerald-600">STEP {s.step}</span>
                <h3 className="text-lg font-bold text-[#111827]">{s.title}</h3>
                <p className="text-sm text-[#4B5563] leading-relaxed">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Security & Privacy */}
      <section id="security" className="border-t border-[#E5E7EB] bg-white px-6 py-20">
        <div className="mx-auto max-w-5xl rounded-3xl border border-[#E5E7EB] bg-[#F8F9FA] p-8 sm:p-12">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
            <div className="space-y-4">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                <Lock className="h-3.5 w-3.5" /> Private by Architecture
              </div>
              <h2 className="text-3xl font-bold tracking-tight text-[#111827]">
                Isolated container per user. Your chats stay yours.
              </h2>
              <p className="text-sm text-[#4B5563] leading-relaxed">
                Every Qone instance runs in its own isolated container with zero cross-tenant sharing, strict
                per-chat permissions, and a global emergency &ldquo;Pause all sending&rdquo; switch.
              </p>
            </div>
            <ul className="space-y-3 text-sm text-[#374151]">
              {[
                'Per-chat Read & Write, Read-Only, or Blocked privacy firewall',
                'WhatsApp Groups ignored by default',
                'Zero AI model training on your private conversations',
                'Approval-First guardrail â€” reply ðŸ‘ before any outbound send',
                'Scoped MCP grants (Read-only default) with 1-click Revoke',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Pricing / CTA */}
      <section id="pricing" className="border-t border-[#E5E7EB] bg-[#FAFAFA] px-6 py-20 text-center">
        <div className="mx-auto max-w-3xl space-y-6">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#111827]">
            Ready to put an AI chief-of-staff inside your WhatsApp?
          </h2>
          <p className="text-[#6B7280] text-sm sm:text-base">
            Start with a 7-day free trial internally or deploy a dedicated private container for your team.
          </p>
          <div className="pt-2">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-full bg-[#111827] px-7 py-3.5 text-sm font-semibold text-white hover:bg-black transition-colors"
            >
              Start for free <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="flex items-center justify-center gap-4 text-xs text-[#6B7280] pt-2">
            <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> 60-sec setup</span>
            <span>Â·</span>
            <span>No separate WhatsApp number needed</span>
            <span>Â·</span>
            <span>QuantumWeave AI</span>
          </div>
        </div>
      </section>

      <footer className="border-t border-[#E5E7EB] bg-white px-6 py-8 text-center text-xs text-[#6B7280] flex flex-wrap items-center justify-center gap-4">
        <span>&copy; {new Date().getFullYear()} Qone by QuantumWeave AI / BrandMint AI &middot; All rights reserved.</span>
        <Link href="/privacy" className="underline hover:text-[#111827] transition-colors">Privacy Policy</Link>
        <Link href="/terms" className="underline hover:text-[#111827] transition-colors">Terms of Service</Link>
      </footer>
    </div>
  );
}
