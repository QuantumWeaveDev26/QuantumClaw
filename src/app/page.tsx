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

export default function QuantumClawLandingPage() {
  return (
    <div className="min-h-screen bg-[#07090D] text-white selection:bg-emerald-500/30">
      {/* Top Navbar (Perisclaw Dark Minimalist Style) */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#07090D]/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 text-[#07090D] font-black shadow-[0_0_20px_rgba(16,185,129,0.45)]">
              <Sparkles className="h-4 w-4" />
            </span>
            <span className="text-base font-bold tracking-tight text-white">quantumclaw</span>
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-300">
            <a href="#features" className="hover:text-white transition-colors">Features</a>
            <a href="#how-it-works" className="hover:text-white transition-colors">How it works</a>
            <a href="#security" className="hover:text-white transition-colors">Security</a>
            <a href="#pricing" className="hover:text-white transition-colors">Pricing</a>
          </nav>

          <div className="flex items-center gap-3">
            <Link
              href="/login"
              className="hidden sm:inline-block text-sm font-medium text-slate-300 hover:text-white transition-colors"
            >
              Sign in
            </Link>
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#07090D] hover:bg-slate-200 transition-colors"
            >
              Start for free <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden px-6 pt-20 pb-24 text-center">
        {/* Ambient glow */}
        <div className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-[420px] max-w-3xl rounded-full bg-gradient-to-tr from-emerald-500/20 via-teal-400/10 to-indigo-500/20 blur-3xl" />

        <div className="relative mx-auto max-w-4xl space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-1.5 text-xs font-medium text-slate-200">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Built by QuantumWeave AI · Isolated Container Architecture
          </div>

          <h1 className="text-4xl sm:text-6xl font-bold tracking-tight leading-[1.08] text-white">
            Meet QuantumClaw.
            <br />
            <span className="italic font-normal text-slate-300">Your Executive Assistant</span>
            <br />
            On <span className="text-emerald-400">WhatsApp</span>
          </h1>

          <p className="mx-auto max-w-2xl text-base sm:text-lg text-slate-400 leading-relaxed">
            Not another clunky chatbot. QuantumClaw <em className="text-slate-200">lives</em> inside your WhatsApp —
            with full context of your conversations, commitments, voice notes (English, Hindi &amp; Kannada), and
            approval-first safety guardrails.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3.5 text-sm font-bold text-[#07090D] hover:bg-slate-200 transition-all shadow-lg"
            >
              Start for free <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href="#how-it-works"
              className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-6 py-3.5 text-sm font-semibold text-white hover:bg-white/10 transition-colors"
            >
              See how it works
            </a>
          </div>
          <p className="text-xs text-slate-500">Start your 7-day free trial · No card required · Works with your existing WhatsApp</p>
        </div>

        {/* Visual Product Preview Card */}
        <div className="relative mx-auto mt-16 max-w-5xl rounded-2xl border border-white/10 bg-[#0F141B] p-4 sm:p-6 shadow-2xl text-left">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-300">
                <span>Today · Commitment Radar</span>
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">Live</span>
              </div>
              <div className="space-y-2 text-xs">
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5">
                  <div className="font-semibold text-amber-200">Needs You (3)</div>
                  <p className="text-slate-400 mt-0.5">Rakesh asked for revised pricing quote · 14m ago</p>
                </div>
                <div className="rounded-lg border border-sky-500/20 bg-sky-500/10 p-2.5">
                  <div className="font-semibold text-sky-200">Waiting (5)</div>
                  <p className="text-slate-400 mt-0.5">Vendor agreement sign-off · Auto follow-up Fri 5 PM</p>
                </div>
                <div className="rounded-lg border border-white/10 bg-white/5 p-2.5">
                  <div className="font-semibold text-slate-300">Morning Briefing</div>
                  <p className="text-slate-400 mt-0.5">Sent to your Self-Chat daily at 9:30 AM IST</p>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/20 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                <MessageSquare className="h-4 w-4" /> WhatsApp &ldquo;Message Yourself&rdquo;
              </div>
              <div className="space-y-2 text-xs">
                <div className="ml-auto max-w-[85%] rounded-xl bg-emerald-600/30 border border-emerald-500/30 px-3 py-2 text-emerald-50">
                  Draft a polite reply to Rakesh confirming our 4 PM slot today
                </div>
                <div className="max-w-[92%] rounded-xl bg-white/10 border border-white/10 px-3 py-2 text-slate-200 space-y-1.5">
                  <p className="font-semibold text-emerald-300">Approval Draft Ready</p>
                  <p>&ldquo;Hi Rakesh, confirming our quick 10-min call today at 4:00 PM IST. Looking forward!&rdquo;</p>
                  <p className="text-[11px] text-slate-400">Reply 👍 or &ldquo;send&rdquo; to deliver.</p>
                </div>
                <div className="ml-auto w-fit rounded-xl bg-emerald-600/30 border border-emerald-500/30 px-3 py-1.5 text-sm">
                  👍
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-300">
                <span>Autonomous Missions &amp; MCP</span>
                <Cpu className="h-4 w-4 text-indigo-400" />
              </div>
              <div className="space-y-2 text-xs text-slate-300">
                <div className="rounded-lg border border-white/10 bg-white/5 p-2.5">
                  <div className="font-semibold text-white">Mission: Close Proposal</div>
                  <p className="text-slate-400 mt-0.5">Checks in every 24h until signed · Alerts on pushback</p>
                </div>
                <div className="rounded-lg border border-white/10 bg-white/5 p-2.5">
                  <div className="font-semibold text-white">MCP Connected</div>
                  <p className="text-slate-400 mt-0.5">Claude, ChatGPT &amp; Cursor can query your WhatsApp safely</p>
                </div>
                <div className="rounded-lg border border-white/10 bg-white/5 p-2.5">
                  <div className="font-semibold text-white">Voice Notes (EN / HI / KN)</div>
                  <p className="text-slate-400 mt-0.5">Speak naturally — transcribed via Sarvam Saaras v3</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Core Features Grid */}
      <section id="features" className="border-t border-white/10 px-6 py-20">
        <div className="mx-auto max-w-6xl space-y-12">
          <div className="max-w-2xl space-y-3">
            <h2 className="text-3xl font-bold tracking-tight">Everything an executive assistant does — right inside WhatsApp</h2>
            <p className="text-slate-400 text-sm sm:text-base">
              No separate bot number. Link your own WhatsApp as a Linked Device and let QuantumClaw keep your chats,
              follow-ups, and commitments organized 24/7.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[
              {
                icon: Layers,
                title: 'Today 3-Pane Commitment Radar',
                desc: 'Automatically sorts allowed chats into Needs You, Waiting, and Later — paired with the live thread and an inline draft assistant.',
              },
              {
                icon: ShieldCheck,
                title: 'Approval-First Safety Guardrail',
                desc: 'Nothing leaves your WhatsApp without your approval. Drafts land in your self-chat first — reply 👍 or "send" to deliver.',
              },
              {
                icon: Zap,
                title: 'Autonomous Multi-Day Missions',
                desc: 'Assign goals like "Get the signed quote from Vendor X by Friday" and let QuantumClaw follow up and alert you on pushback.',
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
                desc: 'Connect Gmail, Google Calendar, Drive, Sheets, Contacts, Notion & HubSpot — and expose QuantumClaw to Claude/ChatGPT via scoped MCP.',
              },
            ].map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.title} className="rounded-2xl border border-white/10 bg-[#0F141B] p-6 space-y-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/5 border border-white/10 text-emerald-400">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-base font-bold text-white">{f.title}</h3>
                  <p className="text-sm text-slate-400 leading-relaxed">{f.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3-Step How It Works */}
      <section id="how-it-works" className="border-t border-white/10 bg-[#0B0F15] px-6 py-20">
        <div className="mx-auto max-w-5xl space-y-12">
          <div className="text-center space-y-2">
            <h2 className="text-3xl font-bold tracking-tight">Live in under 60 seconds</h2>
            <p className="text-slate-400 text-sm sm:text-base">Zero API approvals. Works directly with your existing WhatsApp.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              {
                step: '01',
                title: 'Sign in & Add Your Number',
                desc: 'Create your isolated QuantumClaw container and enter your WhatsApp number.',
              },
              {
                step: '02',
                title: 'Scan One QR Code',
                desc: 'Link via WhatsApp → Linked Devices. Your personal/family chats stay 100% protected by Blocked Chats.',
              },
              {
                step: '03',
                title: 'Say "hello" in Message Yourself',
                desc: 'Complete the 30-second welcome interview inside WhatsApp — and manage your entire day by text or voice note.',
              },
            ].map((s) => (
              <div key={s.step} className="rounded-2xl border border-white/10 bg-[#111720] p-6 space-y-2">
                <span className="text-xs font-bold tracking-widest text-emerald-400">STEP {s.step}</span>
                <h3 className="text-lg font-bold text-white">{s.title}</h3>
                <p className="text-sm text-slate-400 leading-relaxed">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Security & Privacy */}
      <section id="security" className="border-t border-white/10 px-6 py-20">
        <div className="mx-auto max-w-5xl rounded-3xl border border-white/10 bg-gradient-to-br from-[#0F141B] to-[#0B1218] p-8 sm:p-12">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
            <div className="space-y-4">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300">
                <Lock className="h-3.5 w-3.5" /> Private by Architecture
              </div>
              <h2 className="text-3xl font-bold tracking-tight">Isolated container per user. Your chats stay yours.</h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Every QuantumClaw instance runs in its own isolated container with zero cross-tenant sharing, strict
                per-chat permissions, and a global emergency &ldquo;Pause all sending&rdquo; switch.
              </p>
            </div>
            <ul className="space-y-3 text-sm text-slate-200">
              {[
                'Per-chat Read & Write, Read-Only, or Blocked privacy firewall',
                'WhatsApp Groups ignored by default',
                'Zero AI model training on your private conversations',
                'Approval-First guardrail — reply 👍 before any outbound send',
                'Scoped MCP grants (Read-only default) with 1-click Revoke',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Pricing / CTA */}
      <section id="pricing" className="border-t border-white/10 px-6 py-20 text-center">
        <div className="mx-auto max-w-3xl space-y-6">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">Ready to put an AI chief-of-staff inside your WhatsApp?</h2>
          <p className="text-slate-400 text-sm sm:text-base">
            Start with a 7-day free trial internally or deploy a dedicated private container for your team.
          </p>
          <div className="pt-2">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-full bg-white px-7 py-3.5 text-sm font-bold text-[#07090D] hover:bg-slate-200 transition-colors"
            >
              Start for free <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="flex items-center justify-center gap-4 text-xs text-slate-500 pt-2">
            <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> 60-sec setup</span>
            <span>·</span>
            <span>No separate WhatsApp number needed</span>
            <span>·</span>
            <span>QuantumWeave AI</span>
          </div>
        </div>
      </section>

      <footer className="border-t border-white/10 px-6 py-8 text-center text-xs text-slate-500">
        © {new Date().getFullYear()} QuantumClaw by QuantumWeave AI / BrandMint AI · All rights reserved.
      </footer>
    </div>
  );
}
