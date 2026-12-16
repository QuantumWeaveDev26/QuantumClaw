import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { runQuantumClawAgent } from '@/lib/agent-brain';
import { getMetaCloudConfig, sendMetaCloudWhatsAppMessage } from '@/lib/meta-cloud-wa';

export const dynamic = 'force-dynamic';

// Meta Webhook Verification (GET)
export async function GET(req: NextRequest) {
  const mode = req.nextUrl.searchParams.get('hub.mode');
  const token = req.nextUrl.searchParams.get('hub.verify_token');
  const challenge = req.nextUrl.searchParams.get('hub.challenge');
  const { verifyToken } = getMetaCloudConfig();

  if (mode === 'subscribe' && token === verifyToken && challenge) {
    return new NextResponse(challenge, { status: 200 });
  }
  return NextResponse.json({ ok: false, error: 'Invalid verify token' }, { status: 403 });
}

// Meta Incoming WhatsApp Cloud API Messages & ðŸ‘ Reactions (POST)
export async function POST(req: NextRequest) {
  let payload: Record<string, unknown> = {};
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  const state = getWorkspace();
  const ownerPhone = (state.settings.ownerPhone || '').replace(/[^\d]/g, '');

  for (const entry of entries as Array<{
    changes?: Array<{
      value?: {
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        messages?: Array<{
          from?: string;
          id?: string;
          type?: string;
          text?: { body?: string };
          reaction?: { emoji?: string; message_id?: string };
        }>;
      };
    }>;
  }>) {
    for (const change of entry.changes || []) {
      const value = change.value;
      const messages = value?.messages || [];
      const senderProfileName = value?.contacts?.[0]?.profile?.name || '';

      for (const msg of messages) {
        const fromPhone = String(msg.from || '').replace(/[^\d]/g, '');
        if (!fromPhone) continue;

        // Only allow the workspace owner (or explicitly authorized phones) to control Qone
        const authorizedPhones = new Set(
          [ownerPhone, ...(state.settings.authorizedPhones || []).map((a) => a.phone.replace(/[^\d]/g, ''))].filter(
            Boolean
          )
        );
        const isAuthorized = Array.from(authorizedPhones).some(
          (p) => p === fromPhone || (p.length >= 10 && fromPhone.endsWith(p.slice(-10)))
        );
        if (!isAuthorized) continue;

        let incomingText = '';
        if (msg.type === 'text' && msg.text?.body) {
          incomingText = msg.text.body.trim();
        } else if (msg.type === 'reaction' && msg.reaction?.emoji) {
          const emoji = msg.reaction.emoji.trim();
          if (emoji.startsWith('ðŸ‘') || emoji === 'âœ…') {
            incomingText = 'approve';
          } else if (emoji === 'ðŸ‘Ž' || emoji === 'âŒ') {
            incomingText = 'reject';
          }
        }

        if (!incomingText) continue;

        const result = await runQuantumClawAgent({
          state,
          prompt: incomingText,
          senderName: senderProfileName || state.settings.ownerName,
          senderPhone: fromPhone,
          source: 'self_chat',
        });

        if (result.mutated) {
          saveWorkspace(state);
        }

        if (result.reply) {
          await sendMetaCloudWhatsAppMessage(fromPhone, result.reply).catch(() => {});
        }
      }
    }
  }

  return NextResponse.json({ ok: true });
}
