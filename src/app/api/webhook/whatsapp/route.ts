import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { findUserByPhone } from '@/lib/tenants';
import { runQuantumClawAgent } from '@/lib/agent-brain';
import {
  downloadMetaCloudMedia,
  formatPerisclawDraftCard,
  getMetaCloudConfig,
  sendMetaCloudWhatsAppMessage,
} from '@/lib/meta-cloud-wa';

export const dynamic = 'force-dynamic';

// Prevent duplicate webhook retries from Meta
const recentWebhookMsgIds = new Set<string>();

async function transcribeAudioBuffer(
  buffer: Buffer,
  mimeType: string,
  sarvamKey?: string,
  openaiKey?: string
): Promise<string | null> {
  // 1. Try Sarvam saaras:v3 first (best for English + Hindi + Kannada)
  if (sarvamKey) {
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType || 'audio/ogg' }), 'voice.ogg');
      form.append('model', 'saaras:v3');
      form.append('language_code', 'unknown');
      const res = await fetch('https://api.sarvam.ai/speech-to-text', {
        method: 'POST',
        headers: { 'api-subscription-key': sarvamKey },
        body: form,
      });
      if (res.ok) {
        const json = (await res.json()) as { transcript?: string; text?: string };
        const t = (json.transcript || json.text || '').trim();
        if (t) return t;
      }
    } catch {
      // fall through to OpenAI Whisper
    }
  }

  // 2. Fallback to OpenAI Whisper (whisper-1)
  if (openaiKey) {
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType || 'audio/ogg' }), 'voice.ogg');
      form.append('model', 'whisper-1');
      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${openaiKey}` },
        body: form,
      });
      if (res.ok) {
        const json = (await res.json()) as { text?: string };
        if (json.text?.trim()) return json.text.trim();
      }
    } catch {
      // ignore
    }
  }
  return null;
}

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

// Meta Incoming WhatsApp Cloud API Messages, Voice Notes & 👍 Reactions (POST)
export async function POST(req: NextRequest) {
  let payload: Record<string, unknown> = {};
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  const defaultState = getWorkspace('owner');
  const ownerPhone = (defaultState.settings.ownerPhone || '').replace(/[^\d]/g, '');
  const baseUrl = (
    process.env.PUBLIC_BASE_URL ||
    defaultState.settings.publicBaseUrl ||
    'https://qone.agentarjun.tech'
  ).replace(/\/+$/, '');

  for (const entry of entries as Array<{
    changes?: Array<{
      value?: {
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        messages?: Array<{
          from?: string;
          id?: string;
          type?: string;
          text?: { body?: string };
          audio?: { id?: string; mime_type?: string };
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
        if (msg.id) {
          if (recentWebhookMsgIds.has(msg.id)) continue;
          recentWebhookMsgIds.add(msg.id);
          if (recentWebhookMsgIds.size > 500) {
            const first = recentWebhookMsgIds.values().next().value;
            if (first) recentWebhookMsgIds.delete(first);
          }
        }

        const fromPhone = String(msg.from || '').replace(/[^\d]/g, '');
        if (!fromPhone) continue;

        // Multi-tenant routing: resolve exact tenant by incoming WhatsApp phone number!
        const matchedTenant = findUserByPhone(fromPhone);
        let tenantId = matchedTenant?.id || 'owner';
        let state = getWorkspace(tenantId);

        let isAuthorized = Boolean(matchedTenant);
        if (!isAuthorized) {
          const authorizedPhones = new Set(
            [ownerPhone, ...(defaultState.settings.authorizedPhones || []).map((a) => a.phone.replace(/[^\d]/g, ''))].filter(
              Boolean
            )
          );
          isAuthorized = Array.from(authorizedPhones).some(
            (p) => p === fromPhone || (p.length >= 10 && fromPhone.endsWith(p.slice(-10)))
          );
          if (isAuthorized) {
            tenantId = 'owner';
            state = defaultState;
          }
        }

        // Clean welcome / onboarding reply for any new unregistered user contacting Qone (+91 91879 51540)
        if (!isAuthorized) {
          if (msg.type === 'text' || msg.type === 'audio') {
            const welcome = [
              `Hi${senderProfileName ? ` ${senderProfileName}` : ''}! I'm *Qone* — your Executive AI Assistant on WhatsApp by BrandMint AI.`,
              '',
              `I help founders & teams stay on top of WhatsApp commitments, draft replies with 👍 approval, and connect Gmail, Google Sheets, Calendar & Drive directly inside WhatsApp.`,
              '',
              `Get started here: ${baseUrl}/login`,
            ].join('\n');
            await sendMetaCloudWhatsAppMessage(fromPhone, welcome).catch(() => {});
          }
          continue;
        }

        let incomingText = '';
        let isVoiceNote = false;

        if (msg.type === 'text' && msg.text?.body) {
          incomingText = msg.text.body.trim();
        } else if (msg.type === 'audio' && msg.audio?.id) {
          const media = await downloadMetaCloudMedia(msg.audio.id);
          if (media.ok && media.buffer) {
            const transcript = await transcribeAudioBuffer(
              media.buffer,
              media.mimeType || msg.audio.mime_type || 'audio/ogg',
              process.env.SARVAM_API_KEY || state.settings.sarvamApiKey,
              process.env.OPENAI_API_KEY || state.settings.openaiApiKey
            );
            if (transcript) {
              incomingText = transcript;
              isVoiceNote = true;
            }
          }
        } else if (msg.type === 'reaction' && msg.reaction?.emoji) {
          const emoji = msg.reaction.emoji.trim();
          const reactedMsgId = msg.reaction.message_id || '';
          const matchedDraft = reactedMsgId
            ? state.approvals.find((a) => a.status === 'pending' && a.metaMessageId === reactedMsgId)
            : undefined;
          if (emoji.startsWith('👍') || emoji === '✅') {
            incomingText = matchedDraft ? `approve ${matchedDraft.id}` : 'approve';
          } else if (emoji === '👎' || emoji === '❌') {
            incomingText = matchedDraft ? `reject ${matchedDraft.id}` : 'reject';
          }
        }

        if (!incomingText) continue;

        const nowIso = new Date().toISOString();
        const userTextForMemory = isVoiceNote ? `[Voice Note] ${incomingText}` : incomingText;

        const result = await runQuantumClawAgent({
          state,
          userId: tenantId,
          prompt: userTextForMemory,
          senderName: senderProfileName || state.settings.ownerName,
          senderPhone: fromPhone,
          source: 'self_chat',
        });

        let outboundText = result.reply;
        if (result.createdApproval && result.createdApproval.status === 'pending') {
          outboundText = formatPerisclawDraftCard(result.createdApproval);
        }

        if (outboundText) {
          const sent = await sendMetaCloudWhatsAppMessage(fromPhone, outboundText).catch(() => ({
            ok: false,
            messageId: undefined,
          }));
          if (result.createdApproval && sent.ok && sent.messageId) {
            result.createdApproval.metaMessageId = sent.messageId;
            result.createdApproval.notifiedAt = new Date().toISOString();
          }
        }

        // Persist multi-turn conversation memory so follow-ups ("1", "Pavana Office", "yes") work naturally
        if (!Array.isArray(state.agentHistory)) state.agentHistory = [];
        state.agentHistory.push(
          { role: 'user', text: userTextForMemory.slice(0, 600), time: nowIso },
          { role: 'assistant', text: (outboundText || '').slice(0, 900), time: new Date().toISOString() }
        );
        if (state.agentHistory.length > 24) {
          state.agentHistory = state.agentHistory.slice(-24);
        }

        saveWorkspace(state, tenantId);
      }
    }
  }

  return NextResponse.json({ ok: true });
}
