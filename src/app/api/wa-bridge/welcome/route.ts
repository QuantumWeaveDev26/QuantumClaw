import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';
import { buildGoogleConnectUrl } from '@/lib/google-workspace';
import { dispatchWhatsAppSend } from '@/lib/agent-brain';
import { isMetaCloudConfigured, sendMetaCloudProactive } from '@/lib/meta-cloud-wa';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const body = (await req.json().catch(() => ({}))) as { phone?: string };
    const state = getWorkspace(userId);

    const incomingDigits = String(body.phone || '').replace(/[^\d]/g, '');
    const storedDigits = String(state.settings.ownerPhone || '').replace(/[^\d]/g, '');
    const targetPhone = storedDigits.length >= 10 ? storedDigits : incomingDigits;

    if (!targetPhone || targetPhone.length < 10) {
      return NextResponse.json(
        { ok: false, error: 'No owner WhatsApp number available for welcome message.' },
        { status: 400 }
      );
    }

    if (!storedDigits && incomingDigits.length >= 10) {
      state.settings.ownerPhone = incomingDigits;
      saveWorkspace(state, userId);
    }

    const brand = state.settings.brandName || 'Qone';
    const firstName = (state.settings.ownerName || '').trim().split(/\s+/)[0] || 'there';
    const googleConnected = Boolean(state.settings.googleOAuth?.accessToken);
    const connectUrl = buildGoogleConnectUrl(state, undefined, userId);

    const lines = [
      `Hey ${firstName}! *${brand}* is now connected to your WhatsApp.`,
      '',
      `Your chats and contacts are syncing privately inside your isolated workspace (archived chats are never read, and nothing is ever sent without your 👍 approval).`,
      '',
      `*Try texting or sending a voice note anytime:*`,
      `• "morning brief" or "who needs my reply?"`,
      `• "how many leads did I get today?"`,
      `• "draft a reply to <name> saying ..."`,
      !googleConnected ? `• Connect your Gmail, Calendar & Drive in 1 click:\n${connectUrl}` : `• Google connected (${state.settings.googleOAuth?.email}) — ask about emails, Calendar, or Drive anytime.`,
    ];
    const welcomeText = lines.join('\n');

    let deliveredVia: 'meta' | 'baileys' | null = null;
    let lastError: string | undefined;

    if (isMetaCloudConfigured()) {
      const metaRes = await sendMetaCloudProactive(targetPhone, welcomeText).catch((err) => ({
        ok: false,
        error: err instanceof Error ? err.message : 'Meta Cloud error',
      }));
      if (metaRes.ok) {
        deliveredVia = 'meta';
      } else {
        lastError = metaRes.error;
      }
    }

    if (!deliveredVia) {
      const bRes = await dispatchWhatsAppSend(targetPhone, welcomeText, userId).catch((err) => ({
        ok: false,
        error: err instanceof Error ? err.message : 'Baileys fallback error',
      }));
      if (bRes.ok) {
        deliveredVia = 'baileys';
      } else {
        lastError = bRes.error || lastError;
      }
    }

    return NextResponse.json({
      ok: Boolean(deliveredVia),
      userId,
      targetPhone,
      deliveredVia,
      ...(lastError && !deliveredVia ? { error: lastError } : {}),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Welcome notification failed' },
      { status: 500 }
    );
  }
}
