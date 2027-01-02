import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const state = getWorkspace(userId);
    const body = (await req.json().catch(() => ({}))) as { jobId?: string; id?: string };
    const jobId = String(body.jobId || body.id || '').trim();
    const nowIso = new Date().toISOString();

    const jobs = Array.isArray(state.phoneAutomationJobs) ? state.phoneAutomationJobs : [];
    let cancelledCount = 0;

    for (const job of jobs) {
      if (!job) continue;
      if (jobId) {
        if (
          job.id === jobId &&
          (job.status === 'queued' || job.status === 'running' || job.status === 'awaiting_payment')
        ) {
          job.status = 'cancelled';
          job.lastActionNote = 'Cancelled by user';
          job.updatedAt = nowIso;
          cancelledCount++;
        }
      } else if (job.status === 'queued' || job.status === 'running') {
        job.status = 'cancelled';
        job.lastActionNote = 'Cancelled by user';
        job.updatedAt = nowIso;
        cancelledCount++;
      }
    }

    if (cancelledCount > 0) {
      saveWorkspace(state, userId);
    }

    return NextResponse.json({
      ok: true,
      cancelledCount,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to cancel phone automation job';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
