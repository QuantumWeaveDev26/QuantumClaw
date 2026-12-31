import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace } from '@/lib/store';
import { getAuthenticatedUserId, verifyOAuthTenantToken } from '@/lib/tenants';
import { buildGoogleOAuthConsentUrl, getGoogleOAuthConfig } from '@/lib/google-workspace';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  // Strictly bind OAuth start to either:
  // 1) a cryptographically signed tenant token from that user's own WhatsApp chat (?t=...), OR
  // 2) an authenticated qclaw_session cookie.
  // NEVER fall back to 'owner' for unauthenticated requests (prevents cross-tenant calendar/Gmail leaks!).
  const publicBase = (process.env.PUBLIC_BASE_URL || req.nextUrl.origin).replace(/\/+$/, '');
  const tokenParam = req.nextUrl.searchParams.get('t');
  const tokenUserId = tokenParam ? verifyOAuthTenantToken(tokenParam) : null;
  if (tokenParam && !tokenUserId) {
    return NextResponse.redirect(new URL('/login?next=%2Fapi%2Foauth%2Fgoogle%2Fstart', publicBase));
  }

  const userId = tokenUserId || getAuthenticatedUserId(req);
  if (!userId) {
    const loginUrl = new URL('/login', publicBase);
    loginUrl.searchParams.set('next', '/api/oauth/google/start');
    return NextResponse.redirect(loginUrl);
  }

  const state = getWorkspace(userId);
  const origin = req.nextUrl.origin;
  const consentUrl = buildGoogleOAuthConsentUrl(state, origin, userId);

  if (!consentUrl) {
    const { redirectUri } = getGoogleOAuthConfig(state, origin);
    const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Connect Google Account â€” Qone</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #F8F9FA; color: #111827; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
      .card { background: #fff; border: 1px solid #E5E7EB; border-radius: 16px; max-width: 540px; width: 100%; padding: 28px; box-shadow: 0 1px 3px rgba(0,0,0,0.05); }
      h1 { font-size: 20px; margin: 0 0 8px; }
      p { font-size: 14px; color: #4B5563; line-height: 1.5; }
      ol { font-size: 13px; color: #374151; line-height: 1.7; padding-left: 20px; }
      code { background: #F3F4F6; padding: 2px 6px; border-radius: 6px; font-size: 12px; }
      a.btn { display: inline-block; margin-top: 16px; background: #111827; color: #fff; text-decoration: none; padding: 10px 16px; border-radius: 10px; font-size: 13px; font-weight: 500; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>One-time Google OAuth Setup</h1>
      <p>To let Qone connect directly to your Gmail, Google Sheets, Calendar, and Drive with 1 click:</p>
      <ol>
        <li>Open <a href="https://console.cloud.google.com/apis/credentials" target="_blank">Google Cloud Console â†’ Credentials</a> and create an <strong>OAuth 2.0 Client ID (Web application)</strong>.</li>
        <li>Add this Authorized Redirect URI:<br/><code>${redirectUri}</code></li>
        <li>Enable <strong>Gmail API</strong>, <strong>Google Sheets API</strong>, <strong>Google Calendar API</strong>, and <strong>Google Drive API</strong>.</li>
        <li>Paste the <strong>Client ID</strong> and <strong>Client Secret</strong> in Qone â†’ <strong>Settings â†’ Personalization</strong> and click Save.</li>
      </ol>
      <a class="btn" href="/today">Open Qone Settings â†’</a>
    </div>
  </body>
</html>`;
    return new NextResponse(html, {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  return NextResponse.redirect(consentUrl);
}
