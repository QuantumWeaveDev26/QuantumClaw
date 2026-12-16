import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace } from '@/lib/store';
import { exchangeGoogleAuthCode } from '@/lib/google-workspace';
import { dispatchWhatsAppSend } from '@/lib/agent-brain';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  const oauthError = req.nextUrl.searchParams.get('error');

  if (oauthError || !code) {
    return NextResponse.redirect(
      new URL(`/today?google_error=${encodeURIComponent(oauthError || 'missing_code')}`, req.nextUrl.origin)
    );
  }

  const state = getWorkspace();
  const result = await exchangeGoogleAuthCode(state, code, req.nextUrl.origin);

  if (!result.ok) {
    return NextResponse.redirect(
      new URL(`/today?google_error=${encodeURIComponent(result.error || 'oauth_failed')}`, req.nextUrl.origin)
    );
  }

  // Send confirmation right inside the owner's WhatsApp self-chat!
  const ownerPhone = (state.settings.ownerPhone || '').replace(/[^\d]/g, '');
  if (ownerPhone) {
    const confirmMsg = [
      `âš¡ Qone: Google Account Connected!`,
      result.email ? `â€¢ Account: ${result.email}` : '',
      `â€¢ Ready: Gmail, Google Sheets, Google Calendar & Google Drive`,
      '',
      `Try texting me:`,
      `â€¢ "check my unread emails"`,
      `â€¢ "send email to name@company.com subject Hello saying ..."` + ` (always asks your approval first!)`,
      `â€¢ "list my google sheets"`,
      `â€¢ "what is on my calendar today?"`,
      `â€¢ "find <file> in drive"`,
    ]
      .filter(Boolean)
      .join('\n');

    await dispatchWhatsAppSend(ownerPhone, confirmMsg).catch(() => {});
  }

  return NextResponse.redirect(new URL('/today?google_connected=1', req.nextUrl.origin));
}
