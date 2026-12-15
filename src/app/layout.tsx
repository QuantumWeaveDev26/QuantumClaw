import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'QuantumClaw — Autonomous WhatsApp Executive AI OS',
  description:
    'Perisclaw-class WhatsApp Executive AI Agent with Commitment Radar, Approval-First Guardrails, Autonomous Missions, Personal Wiki, and 1,010+ Open-Source Skills.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full">
      <body className="h-full bg-[#f8fafc] text-slate-900 antialiased overflow-hidden">
        {children}
      </body>
    </html>
  );
}
