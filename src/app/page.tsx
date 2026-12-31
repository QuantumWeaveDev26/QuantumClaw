import Link from 'next/link';
import {
  ArrowRight,
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  Cpu,
  Fingerprint,
  Globe,
  KeyRound,
  Layers,
  Lock,
  MessageSquare,
  Mic,
  Monitor,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Workflow,
  Zap,
} from 'lucide-react';

export default function Q1LandingPage() {
  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#111827] selection:bg-emerald-100 selection:text-emerald-900">
      {/* Minimal Sticky Navbar */}
      <header className="sticky top-0 z-40 border-b border-[#E5E7EB] bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 sm:px-6 py-3.5">
          <Link href="/" className="flex items-center gap-2.5">
            <img
              src="/icons/icon-192.png"
              alt="Qone"
              width={32}
              height={32}
              className="h-8 w-8 rounded-lg shadow-xs"
            />
            <span className="text-base font-bold tracking-tight text-[#111827]">Qone</span>
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#6B7280]">
            <a href="#features" className="hover:text-[#111827] transition-colors">
              Features
            </a>
            <a href="#cloud-browser" className="hover:text-[#111827] transition-colors">
              Cloud Browser
            </a>
            <a href="#android" className="hover:text-[#111827] transition-colors">
              Android App
            </a>
            <a href="#security" className="hover:text-[#111827] transition-colors">
              Security
            </a>
            <a href="#pricing" className="hover:text-[#111827] transition-colors">
              Pricing
            </a>
          </nav>

          <div className="flex items-center gap-2.5 sm:gap-3">
            <Link
              href="/today"
              className="hidden sm:inline-block text-sm font-medium text-[#4B5563] hover:text-[#111827] transition-colors"
            >
              Workspace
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
      <section className="px-4 sm:px-6 pt-16 sm:pt-20 pb-16 sm:pb-20 text-center bg-gradient-to-b from-white to-[#FAFAFA]">
        <div className="mx-auto max-w-4xl space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-white px-4 py-1.5 text-xs font-medium text-[#4B5563] shadow-xs">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            Built by QuantumWeave AI · 70+ Autonomous Tools · Web &amp; Android
          </div>

          <h1 className="text-4xl sm:text-6xl font-bold tracking-tight leading-[1.08] text-[#111827]">
            Meet Qone.
            <br />
            <span className="font-serif-heading italic font-normal text-[#4B5563]">
              Your Executive Assistant
            </span>
            <br />
            On <span className="text-emerald-600">WhatsApp</span>
          </h1>

          <p className="mx-auto max-w-2xl text-base sm:text-lg text-[#4B5563] leading-relaxed">
            Not another chatbot. Qone <em className="text-[#111827] font-medium">lives</em> inside your
            WhatsApp and Google Workspace — tracking cross-day commitments, running 70+ autonomous tools,
            crawling live portals in a private Cloud Browser, and holding every outbound action for your{' '}
            <span className="font-semibold text-[#111827]">👍</span>.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-full bg-[#111827] px-6 py-3.5 text-sm font-semibold text-white hover:bg-black transition-all shadow-sm"
            >
              Start for free <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/browser"
              className="inline-flex items-center gap-2 rounded-full border border-[#D1D5DB] bg-white px-6 py-3.5 text-sm font-semibold text-[#111827] hover:bg-[#F4F4F6] transition-colors"
            >
              <Monitor className="h-4 w-4 text-emerald-600" /> Open Cloud Browser
            </Link>
            <a
              href="#android"
              className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50/70 px-5 py-3.5 text-sm font-semibold text-emerald-900 hover:bg-emerald-100/70 transition-colors"
            >
              <Smartphone className="h-4 w-4 text-emerald-600" /> Android App
            </a>
          </div>

          <p className="text-xs text-[#6B7280]">
            7-day free trial · No card required · Works with your existing WhatsApp · Voice notes in EN / HI / KN
          </p>
        </div>

        {/* Flagship 3-Column Live Platform Preview */}
        <div className="mx-auto mt-12 sm:mt-14 max-w-6xl rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-6 shadow-sm text-left">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Column 1: Commitment & Deadline Radar + Zero Promo Noise */}
            <div className="rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-[#111827]">
                <span>Today · Commitment Radar</span>
                <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                  Zero Promo Noise
                </span>
              </div>
              <div className="space-y-2 text-xs">
                <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-2.5">
                  <div className="font-semibold text-amber-900">Cross-Day Commitments (3)</div>
                  <p className="text-[#4B5563] mt-0.5">
                    Send revised quote to Rakesh · Promised Tue, due today 4 PM IST
                  </p>
                </div>
                <div className="rounded-lg border border-sky-200 bg-sky-50/80 p-2.5">
                  <div className="font-semibold text-sky-900">Briefings &amp; Smart Hourly Pulse</div>
                  <p className="text-[#4B5563] mt-0.5">
                    Morning, Evening &amp; Weekly digests — alerts only when humans need you
                  </p>
                </div>
                <div className="rounded-lg border border-[#E5E7EB] bg-white p-2.5">
                  <div className="font-semibold text-[#111827]">Noise Shield Active</div>
                  <p className="text-[#6B7280] mt-0.5">
                    Auto-filters JioMart, Bajaj Finance, Star Health &amp; respects archived chats
                  </p>
                </div>
              </div>
            </div>

            {/* Column 2: Approval-First + Secret Guard */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-emerald-900">
                <span className="inline-flex items-center gap-1.5">
                  <MessageSquare className="h-4 w-4 text-emerald-600" /> Approval-First Guardrail
                </span>
                <span className="rounded-full bg-white border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                  👍 Required
                </span>
              </div>
              <div className="space-y-2 text-xs">
                <div className="ml-auto max-w-[88%] rounded-xl bg-[#111827] px-3 py-2 text-white">
                  Forward Rakesh&apos;s contract email to Priya with finance in CC
                </div>
                <div className="max-w-[94%] rounded-xl bg-white border border-[#E5E7EB] px-3 py-2 text-[#111827] space-y-1 shadow-2xs">
                  <p className="font-semibold text-emerald-700">Approval Draft · Email Forward + CC</p>
                  <p className="text-[#374151]">
                    To: priya@company.com · CC: finance@company.com — &ldquo;Sharing Rakesh&apos;s revised contract for review.&rdquo;
                  </p>
                  <p className="text-[11px] text-[#6B7280]">
                    Waits for 👍 before any WhatsApp, Email, Forward, CC or Status send.
                  </p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/90 px-2.5 py-2 flex items-start gap-2">
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5" />
                  <span className="text-[11px] text-amber-900">
                    <strong>Exposed Secret Detector:</strong> Flagged an API key pasted in a draft before it could leak.
                  </span>
                </div>
              </div>
            </div>

            {/* Column 3: Autonomous Cloud Browser + AES-256 Vault */}
            <div className="rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-[#111827]">
                <span className="inline-flex items-center gap-1.5">
                  <Monitor className="h-4 w-4 text-emerald-600" /> Live Cloud Browser &amp; Vault
                </span>
                <Link
                  href="/browser"
                  className="text-[11px] font-semibold text-emerald-700 hover:underline"
                >
                  Open →
                </Link>
              </div>
              <div className="space-y-2 text-xs">
                <div className="rounded-lg border border-[#E5E7EB] bg-white p-2.5">
                  <div className="font-semibold text-[#111827]">Multi-Tab SPA Portal Crawling</div>
                  <p className="text-[#6B7280] mt-0.5">
                    Checks Jio, Airtel, IRCTC, Zoho &amp; AWS dashboards autonomously
                  </p>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-emerald-950">AES-256-GCM Origin-Locked Vault</span>
                    <span className="rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9px] font-bold text-white">
                      Matched
                    </span>
                  </div>
                  <p className="text-emerald-900/80 mt-0.5">
                    1-click autofill in server memory — passwords never touch chat
                  </p>
                </div>
                <div className="rounded-lg border border-[#E5E7EB] bg-white p-2.5">
                  <div className="font-semibold text-[#111827]">Safe Human OTP Takeover</div>
                  <p className="text-[#6B7280] mt-0.5">
                    Never asks for OTPs in chat — enter 2FA live &amp; click Hand Back
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Core Platform Pillars — Built to Beat Perisclaw */}
      <section id="features" className="border-t border-[#E5E7EB] bg-white px-4 sm:px-6 py-20">
        <div className="mx-auto max-w-6xl space-y-12">
          <div className="max-w-3xl space-y-3">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
              <Zap className="h-3.5 w-3.5" /> Complete Executive AI Platform
            </div>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#111827]">
              Everything an executive chief-of-staff does — autonomously and safely
            </h2>
            <p className="text-[#6B7280] text-sm sm:text-base leading-relaxed">
              Link your existing WhatsApp as a Linked Device and connect Google Workspace in one click.
              Qone runs 70+ specialized tools across messaging, email, calendar, docs, sheets, web research,
              and live web portals.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[
              {
                icon: Cpu,
                badge: '70+ Tools',
                title: 'WhatsApp + Full Google Workspace & MCP',
                desc: 'Search, read, draft, and coordinate across WhatsApp, Gmail, Calendar, Drive, Docs, Sheets, Contacts, Web Search, and symmetric MCP for Claude, ChatGPT & Cursor.',
              },
              {
                icon: Layers,
                badge: 'Zero Noise',
                title: 'Cross-Day Commitment & Deadline Tracker',
                desc: 'Tracks promises and deadlines across multi-day threads. Delivers Morning, Evening & Weekly Briefings plus Smart Hourly Pulse — filtering JioMart, Bajaj Finance, Star Health & archived chats.',
              },
              {
                icon: ShieldCheck,
                badge: 'Safety First',
                title: 'Approval-First + Exposed Secret Detector',
                desc: 'Every outbound WhatsApp message, Email, Forward, CC & Status waits for your 👍. Automatically flags exposed API keys or passwords so sensitive secrets never leak.',
              },
              {
                icon: KeyRound,
                badge: 'AES-256-GCM',
                title: 'Origin-Locked Browser Vault',
                desc: 'Encrypt portal credentials at rest with AES-256-GCM and autofill strictly when the live browser matches the exact origin. Passwords stay in server memory — never in chat or LLM prompts.',
              },
              {
                icon: Globe,
                badge: 'Live Browser',
                title: 'Autonomous Cloud Browser & OTP Takeover',
                desc: 'Crawls multi-tab SPAs like Jio, Airtel, IRCTC, Zoho & AWS on demand (0 MB RAM when idle). When 2FA hits, Qone pauses for Safe Human OTP Takeover — never asking for OTPs in chat.',
              },
              {
                icon: Workflow,
                badge: '24/7 Engine',
                title: 'Watch-and-Act Rules & Scheduled Automations',
                desc: 'Define plain-English watch rules, recurring IST digests, and autonomous multi-day missions that follow up on pending deliverables and escalate instantly on pushback.',
              },
            ].map((f) => {
              const Icon = f.icon;
              return (
                <div
                  key={f.title}
                  className="rounded-2xl border border-[#E5E7EB] bg-[#FAFAFA] p-6 space-y-3 hover:border-[#D1D5DB] hover:bg-white transition-all"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white border border-[#E5E7EB] text-[#111827] shadow-2xs">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="rounded-full bg-white border border-[#E5E7EB] px-2.5 py-0.5 text-[11px] font-semibold text-[#4B5563]">
                      {f.badge}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-[#111827]">{f.title}</h3>
                  <p className="text-sm text-[#4B5563] leading-relaxed">{f.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Live Cloud Browser & AES-256 Vault Spotlight */}
      <section id="cloud-browser" className="border-t border-[#E5E7EB] bg-[#FAFAFA] px-4 sm:px-6 py-20">
        <div className="mx-auto max-w-6xl rounded-3xl bg-[#111827] text-white p-6 sm:p-10 lg:p-12 shadow-lg overflow-hidden relative">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-6 space-y-5">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-semibold text-emerald-300">
                <Monitor className="h-3.5 w-3.5" /> Autonomous Live Cloud Browser
              </div>
              <h2 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
                Real browser automation with zero password or OTP risk.
              </h2>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                Ask Qone on WhatsApp to check your JioFiber expiry, inspect AWS spend, review Zoho invoices,
                or check IRCTC status. Qone spins up an isolated Chromium session on demand, crawls multi-tab
                SPAs, and hands you live control the instant a portal asks for 2FA.
              </p>
              <div className="flex flex-wrap gap-3 pt-1">
                <Link
                  href="/browser"
                  className="inline-flex items-center gap-2 rounded-full bg-emerald-500 px-5 py-3 text-sm font-semibold text-[#062319] hover:bg-emerald-400 transition-colors"
                >
                  Launch Cloud Browser <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/today"
                  className="inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-800/70 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 transition-colors"
                >
                  Manage Vault in Workspace
                </Link>
              </div>
            </div>

            <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {[
                {
                  step: '01',
                  title: 'Multi-Tab SPA Crawling',
                  desc: 'Navigates Jio, Airtel, IRCTC, Zoho & AWS dashboards, clicking tabs and plans to gather verified facts.',
                },
                {
                  step: '02',
                  title: '1-Click Vault Autofill',
                  desc: 'AES-256-GCM credentials unlock strictly when the live tab matches the exact saved origin.',
                },
                {
                  step: '03',
                  title: 'Human OTP Takeover',
                  desc: 'Never asks for OTP in WhatsApp. Tap the takeover link, enter 2FA live on screen, and click Hand Back.',
                },
                {
                  step: '04',
                  title: '0 MB Idle Footprint',
                  desc: 'Private per-user Chromium shuts down cleanly after inactivity so your workspace stays lean and fast.',
                },
              ].map((item) => (
                <div
                  key={item.step}
                  className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 space-y-1.5"
                >
                  <span className="text-[11px] font-bold tracking-widest text-emerald-400">
                    STEP {item.step}
                  </span>
                  <h3 className="text-sm font-bold text-white">{item.title}</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* NEW Section: Qone for Android (Google Play Ready) */}
      <section id="android" className="border-t border-[#E5E7EB] bg-white px-4 sm:px-6 py-20">
        <div className="mx-auto max-w-6xl">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            {/* Left Copy & 5 Native Android Pillars */}
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1 text-xs font-semibold text-emerald-800">
                <Smartphone className="h-3.5 w-3.5" /> Qone for Android · Google Play Ready
              </div>

              <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#111827] leading-tight">
                Your executive cockpit, built natively for Android.
              </h2>

              <p className="text-sm sm:text-base text-[#4B5563] leading-relaxed">
                Carry Qone&apos;s full approval radar, Cloud Browser, AES-256 Vault, and Google Workspace
                assistant in your pocket — engineered for Google Play security, biometric privacy, and one-hand speed.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                {[
                  {
                    icon: Mic,
                    title: 'Native Voice-to-Qone',
                    desc: 'Tap to issue instant voice instructions in English, Hindi & Kannada via Sarvam Saaras v3.',
                  },
                  {
                    icon: Fingerprint,
                    title: 'Biometric App Lock',
                    desc: 'Protect your inbox, commitments, approvals, and Browser Vault with Fingerprint & Face Unlock.',
                  },
                  {
                    icon: Share2,
                    title: 'Share-to-Qone from Any App',
                    desc: 'Share PDFs, invoices, links, screenshots, or chats straight into Qone via Android’s native share sheet.',
                  },
                  {
                    icon: BellRing,
                    title: 'Background Approval & Deadline Alerts',
                    desc: 'Real-time native notifications for pending 👍 drafts, due commitments, and live OTP takeovers.',
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.title}
                      className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-4 space-y-1.5"
                    >
                      <div className="flex items-center gap-2 text-sm font-bold text-[#111827]">
                        <Icon className="h-4 w-4 text-emerald-600 shrink-0" />
                        <span>{item.title}</span>
                      </div>
                      <p className="text-xs text-[#4B5563] leading-relaxed">{item.desc}</p>
                    </div>
                  );
                })}
              </div>

              <div className="rounded-xl border border-[#E5E7EB] bg-[#F8F9FA] p-4 flex items-start gap-3">
                <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-bold text-[#111827]">
                    Chrome Custom Tabs Google OAuth
                  </div>
                  <p className="text-xs text-[#4B5563] mt-0.5 leading-relaxed">
                    Connect Gmail, Calendar, Drive, Docs, Sheets &amp; Contacts through official Play-compliant
                    Chrome Custom Tabs — zero unsafe embedded-WebView sign-in prompts.
                  </p>
                </div>
              </div>
            </div>

            {/* Right: Crisp Obsidian Android Device Mockup */}
            <div className="lg:col-span-5 flex justify-center">
              <div className="w-full max-w-[330px] rounded-[2.25rem] border-[6px] border-[#111827] bg-[#0F172A] p-3.5 shadow-xl text-white">
                {/* Phone Status Bar */}
                <div className="flex items-center justify-between px-2 pb-3 text-[11px] text-slate-400">
                  <span className="font-semibold text-white">9:30</span>
                  <div className="h-4 w-20 rounded-full bg-black/70" />
                  <span className="text-emerald-400 font-semibold">5G · 98%</span>
                </div>

                {/* App Surface */}
                <div className="rounded-[1.6rem] bg-[#111827] border border-slate-800 p-4 space-y-3.5">
                  {/* App Header */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <img
                        src="/icons/icon-192.png"
                        alt="Qone Android App Icon"
                        width={36}
                        height={36}
                        className="h-9 w-9 rounded-xl"
                      />
                      <div>
                        <div className="text-sm font-bold text-white leading-tight">Qone</div>
                        <div className="text-[11px] text-emerald-400 flex items-center gap-1">
                          <Fingerprint className="h-3 w-3" /> Biometric Unlocked
                        </div>
                      </div>
                    </div>
                    <span className="rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                      Live
                    </span>
                  </div>

                  {/* Native Notification Preview */}
                  <div className="rounded-xl bg-slate-900 border border-slate-800 p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-emerald-400 flex items-center gap-1">
                        <Bell className="h-3 w-3" /> Pending 👍 Approval
                      </span>
                      <span className="text-slate-400">now</span>
                    </div>
                    <p className="text-xs text-slate-200 leading-snug">
                      Draft reply ready for <strong>Rakesh</strong> confirming 4:00 PM IST pricing call.
                    </p>
                    <div className="flex gap-2 pt-1">
                      <span className="flex-1 text-center rounded-lg bg-emerald-500 py-1.5 text-[11px] font-bold text-[#062319]">
                        Approve &amp; Send
                      </span>
                      <span className="px-3 text-center rounded-lg bg-slate-800 py-1.5 text-[11px] font-semibold text-slate-300">
                        Edit
                      </span>
                    </div>
                  </div>

                  {/* Commitment + Share Chip */}
                  <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 space-y-1">
                    <div className="text-[11px] font-semibold text-amber-300">
                      Deadline · Today 5:00 PM IST
                    </div>
                    <p className="text-xs text-slate-300">
                      Shared PDF invoice logged via Share-to-Qone → synced to Google Drive &amp; Sheets.
                    </p>
                  </div>

                  {/* Voice-to-Qone Action Pill */}
                  <div className="rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 p-3 flex items-center justify-between text-[#062319]">
                    <div className="flex items-center gap-2">
                      <span className="h-8 w-8 rounded-full bg-[#062319]/15 flex items-center justify-center">
                        <Mic className="h-4 w-4 text-[#062319]" />
                      </span>
                      <div>
                        <div className="text-xs font-bold">Voice-to-Qone</div>
                        <div className="text-[10px] font-medium opacity-85">EN · HI · KN Instant Capture</div>
                      </div>
                    </div>
                    <span className="text-[11px] font-bold px-2 py-1 rounded-full bg-[#062319]/15">
                      Tap
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3-Step How It Works */}
      <section id="how-it-works" className="border-t border-[#E5E7EB] bg-[#FAFAFA] px-4 sm:px-6 py-20">
        <div className="mx-auto max-w-5xl space-y-12">
          <div className="text-center space-y-2">
            <h2 className="text-3xl font-bold tracking-tight text-[#111827]">Live in under 60 seconds</h2>
            <p className="text-[#6B7280] text-sm sm:text-base">
              Zero WhatsApp API paperwork. Works directly with your existing WhatsApp and Google Workspace.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              {
                step: '01',
                title: 'Sign In & Add Your Number',
                desc: 'Open your isolated Qone workspace on Web or Android and link your WhatsApp number.',
              },
              {
                step: '02',
                title: 'Scan One QR & Connect Google',
                desc: 'Link via WhatsApp → Linked Devices and connect Google Workspace via secure Chrome Custom Tabs OAuth.',
              },
              {
                step: '03',
                title: 'Message Yourself or Speak',
                desc: 'Run your entire day by text or voice note — with commitments, briefings, and approval guardrails live.',
              },
            ].map((s) => (
              <div
                key={s.step}
                className="rounded-2xl border border-[#E5E7EB] bg-white p-6 space-y-2 shadow-2xs"
              >
                <span className="text-xs font-bold tracking-widest text-emerald-600">STEP {s.step}</span>
                <h3 className="text-lg font-bold text-[#111827]">{s.title}</h3>
                <p className="text-sm text-[#4B5563] leading-relaxed">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Security & Privacy */}
      <section id="security" className="border-t border-[#E5E7EB] bg-white px-4 sm:px-6 py-20">
        <div className="mx-auto max-w-5xl rounded-3xl border border-[#E5E7EB] bg-[#F8F9FA] p-6 sm:p-12">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
            <div className="space-y-4">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                <Lock className="h-3.5 w-3.5" /> Private by Architecture
              </div>
              <h2 className="text-3xl font-bold tracking-tight text-[#111827]">
                Isolated container per user. Your chats and secrets stay yours.
              </h2>
              <p className="text-sm text-[#4B5563] leading-relaxed">
                Every Qone account runs in an isolated private workspace with strict per-chat permissions,
                AES-256-GCM origin-locked vault encryption, an automatic Exposed Secret Detector, and a
                one-tap emergency &ldquo;Pause all sending&rdquo; switch.
              </p>
            </div>
            <ul className="space-y-3 text-sm text-[#374151]">
              {[
                'Approval-First guardrail — reply 👍 before any WhatsApp, Email, Forward, CC or Status send',
                'Exposed Secret Detector flags leaked API keys & passwords automatically',
                'AES-256-GCM Origin-Locked Browser Vault — passwords never enter chat or LLM logs',
                'Human OTP Takeover for Cloud Browser — never asks for OTPs in chat',
                'Per-chat Read & Write, Read-Only, or Blocked firewall (Groups ignored by default)',
                'Zero AI model training on your private conversations · Scoped MCP with 1-click Revoke',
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
      <section id="pricing" className="border-t border-[#E5E7EB] bg-[#FAFAFA] px-4 sm:px-6 py-20 text-center">
        <div className="mx-auto max-w-3xl space-y-6">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#111827]">
            Ready to put an autonomous chief-of-staff inside your WhatsApp?
          </h2>
          <p className="text-[#6B7280] text-sm sm:text-base">
            Start with a 7-day free trial on Web &amp; Android, or deploy a dedicated private container for your team.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-full bg-[#111827] px-7 py-3.5 text-sm font-semibold text-white hover:bg-black transition-colors"
            >
              Start for free <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/today"
              className="inline-flex items-center gap-2 rounded-full border border-[#D1D5DB] bg-white px-6 py-3.5 text-sm font-semibold text-[#111827] hover:bg-[#F4F4F6] transition-colors"
            >
              Open Workspace
            </Link>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-[#6B7280] pt-2">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" /> 60-sec setup
            </span>
            <span>·</span>
            <span>No separate WhatsApp number needed</span>
            <span>·</span>
            <span>QuantumWeave AI</span>
          </div>
        </div>
      </section>

      <footer className="border-t border-[#E5E7EB] bg-white px-4 sm:px-6 py-8 text-center text-xs text-[#6B7280] flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
        <span>
          &copy; {new Date().getFullYear()} Qone by QuantumWeave AI / BrandMint AI · All rights reserved.
        </span>
        <Link href="/today" className="hover:text-[#111827] transition-colors">
          Workspace
        </Link>
        <Link href="/browser" className="hover:text-[#111827] transition-colors">
          Cloud Browser
        </Link>
        <Link href="/login" className="hover:text-[#111827] transition-colors">
          Sign In
        </Link>
        <Link href="/privacy" className="underline hover:text-[#111827] transition-colors">
          Privacy Policy
        </Link>
        <Link href="/terms" className="underline hover:text-[#111827] transition-colors">
          Terms of Service
        </Link>
      </footer>
    </div>
  );
}
