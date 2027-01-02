import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';
import { PhoneAutomationJob } from '@/lib/types';

export const dynamic = 'force-dynamic';

const MAX_ACTIVE_JOB_AGE_MS = 10 * 60 * 1000;

export async function GET(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const state = getWorkspace(userId);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const jobs = Array.isArray(state.phoneAutomationJobs) ? state.phoneAutomationJobs : [];
    let mutated = false;
    let latestActive: PhoneAutomationJob | null = null;
    let latestActiveTs = -1;

    for (const job of jobs) {
      if (!job) continue;
      if (job.status !== 'queued' && job.status !== 'running') continue;

      const createdMs = Date.parse(job.createdAt || '');
      const isExpired = Number.isNaN(createdMs) || nowMs - createdMs > MAX_ACTIVE_JOB_AGE_MS;

      if (isExpired) {
        job.status = 'failed';
        job.error = 'Auto-expired after 10 minutes without completion.';
        job.resultSummary = job.resultSummary || job.error;
        job.updatedAt = nowIso;
        mutated = true;
        continue;
      }

      if (createdMs > latestActiveTs) {
        latestActive = job;
        latestActiveTs = createdMs;
      }
    }

    if (latestActive && latestActive.status === 'queued') {
      latestActive.status = 'running';
      latestActive.updatedAt = nowIso;
      mutated = true;
    }

    if (mutated) {
      saveWorkspace(state, userId);
    }

    return NextResponse.json({
      ok: true,
      job: latestActive,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to poll phone automation jobs';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
