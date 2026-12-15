import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'QuantumClaw — Your Executive Assistant on WhatsApp',
  description:
    'WhatsApp-native Executive AI Assistant with Commitment Radar, Approval-First Guardrails, Autonomous Missions, Browser Vault, and MCP.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="scroll-smooth">
      <body className="min-h-screen bg-[#FAFAFA] text-[#111827] antialiased overflow-x-hidden">
        {children}
      </body>
    </html>
  );
}
