import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';
import { runQuantumClawAgent } from '@/lib/agent-brain';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const state = getWorkspace(userId);
    return NextResponse.json({
      ok: true,
      history: state.agentHistory,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch agent history';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      prompt?: string;
      message?: string;
      senderName?: string;
      senderPhone?: string;
      source?: 'self_chat' | 'mission' | 'automation' | 'web_agent';
    };

    const prompt = String(body.prompt ?? body.message ?? '').trim();
    if (!prompt) {
      return NextResponse.json({ ok: false, error: 'Prompt is required.' }, { status: 400 });
    }

    const userId = getRequestUserId(req);
    const state = getWorkspace(userId);
    const userTime = new Date().toISOString();

    const result = await runQuantumClawAgent({
      prompt,
      senderName: body.senderName,
      senderPhone: body.senderPhone,
      source: body.source || 'web_agent',
      userId,
      state,
    });

    const assistantTime = new Date().toISOString();
    state.agentHistory.push(
      { role: 'user', text: prompt.slice(0, 1500), time: userTime },
      {
        role: 'assistant',
        text: (result.reply || '').slice(0, 2500),
        time: assistantTime,
        ...(result.toolSummary ? { toolSummary: result.toolSummary } : {}),
      }
    );
    if (state.agentHistory.length > 50) {
      state.agentHistory = state.agentHistory.slice(-50);
    }

    saveWorkspace(state, userId);

    return NextResponse.json({
      ok: true,
      reply: result.reply,
      provider: result.provider,
      createdApproval: result.createdApproval ?? null,
      createdMission: result.createdMission ?? null,
      createdWiki: result.createdWiki ?? null,
      approvedDraft: result.approvedDraft ?? null,
      rejectedDraft: result.rejectedDraft ?? null,
      state,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Agent execution failed';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
