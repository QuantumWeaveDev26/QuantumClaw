import { NextResponse } from 'next/server';
import { AGENT_TOOLS } from '@/lib/agent-tools';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      service: 'qone',
      version: '2.0.0',
      toolsCount: AGENT_TOOLS.length,
      timestamp: new Date().toISOString(),
    },
    { status: 200 }
  );
}
