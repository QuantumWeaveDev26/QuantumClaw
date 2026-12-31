import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace } from '@/lib/store';
import { verifyOAuthTenantToken } from '@/lib/tenants';
import { exchangeGoogleAuthCode, getGoogleOAuthConfig } from '@/lib/google-workspace';
import { sendMetaCloudProactive } from '@/lib/meta-cloud-wa';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const stateParam = req.nextUrl.searchParams.get('state');
  const userId = verifyOAuthTenantToken(stateParam);
  const fallbackBase = (process.env.PUBLIC_BASE_URL || req.nextUrl.origin).replace(/\/+$/, '');

  if (!userId) {
    return NextResponse.redirect(
      new URL('/today?google_error=invalid_or_expired_oauth_state', fallbackBase)
    );
  }

  const state = getWorkspace(userId);
  const { baseUrl } = getGoogleOAuthConfig(state, req.nextUrl.origin);
  const code = req.nextUrl.searchParams.get('code');
  const oauthError = req.nextUrl.searchParams.get('error');

  if (oauthError || !code) {
    return NextResponse.redirect(
      new URL(`/today?google_error=${encodeURIComponent(oauthError || 'missing_code')}`, baseUrl)
    );
  }

  const result = await exchangeGoogleAuthCode(state, code, baseUrl, userId);

  if (!result.ok) {
    return NextResponse.redirect(
      new URL(`/today?google_error=${encodeURIComponent(result.error || 'oauth_failed')}`, baseUrl)
    );
  }

  // Send confirmation directly via Qone WhatsApp Business bot (+91 91879 51540)
  const ownerPhone = (state.settings.ownerPhone || '').replace(/[^\d]/g, '');
  if (ownerPhone) {
    const confirmMsg = [
      `⚡ *Qone: Google Account Connected!*`,
      result.email ? `• Account: ${result.email}` : '',
      `• Ready: Gmail, Google Sheets, Google Calendar, Drive & Contacts`,
      '',
      `Try texting me:`,
      `• "check my unread emails"`,
      `• "send a test email to name@company.com" (always asks your approval first!)`,
      `• "book a meeting tomorrow at 4 PM with Google Meet"`,
      `• "list my google sheets"`,
    ]
      .filter(Boolean)
      .join('\n');

    await sendMetaCloudProactive(ownerPhone, confirmMsg).catch(() => {});
  }

  return NextResponse.redirect(new URL('/today?google_connected=1', baseUrl));
}
