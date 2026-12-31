import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, resetWorkspace } from '@/lib/store';
import { getRequestUserId, SESSION_COOKIE_NAME } from '@/lib/tenants';
import { disconnectGoogleAccount } from '@/lib/google-workspace';

export const dynamic = 'force-dynamic';

/**
 * Google Play Console mandatory self-service account & data deletion endpoint.
 * Requires explicit confirmation `{ confirm: "DELETE_MY_DATA" }`.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { confirm?: string };
    if (body.confirm !== 'DELETE_MY_DATA') {
      return NextResponse.json(
        {
          ok: false,
          error: 'Account and data deletion requires confirm: "DELETE_MY_DATA".',
        },
        { status: 400 }
      );
    }

    const userId = getRequestUserId(req);
    const state = getWorkspace(userId);

    disconnectGoogleAccount(state, userId);
    resetWorkspace(userId);

    const res = NextResponse.json({
      ok: true,
      message:
        'Your Qone workspace data, Google tokens, and saved vault entries have been permanently deleted.',
    });
    res.cookies.set(SESSION_COOKIE_NAME, '', {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to delete workspace data';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
