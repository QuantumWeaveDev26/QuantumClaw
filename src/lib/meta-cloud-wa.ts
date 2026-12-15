import { ApprovalDraft } from './types';

export function getMetaCloudConfig() {
  return {
    phoneNumberId: (process.env.META_WA_PHONE_NUMBER_ID || '').trim(),
    accessToken: (process.env.META_WA_ACCESS_TOKEN || '').trim(),
    verifyToken: (process.env.META_WA_VERIFY_TOKEN || 'quantumclaw_verify_2026').trim(),
    apiVersion: (process.env.META_WA_API_VERSION || 'v21.0').trim(),
  };
}

export function isMetaCloudConfigured(): boolean {
  const cfg = getMetaCloudConfig();
  return Boolean(cfg.phoneNumberId && cfg.accessToken);
}

export function formatPerisclawDraftCard(draft: ApprovalDraft): string {
  const phoneDisplay = draft.targetPhone ? ` (+${draft.targetPhone})` : '';
  return [
    draft.reason || `Suggested reply for ${draft.targetName}`,
    '',
    `Draft for *${draft.targetName}*${phoneDisplay}`,
    `> ${draft.message}`,
    '',
    `_React 👍 or reply *send* to send it._`,
  ].join('\n');
}

export async function sendMetaCloudWhatsAppMessage(
  toPhone: string,
  text: string
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const cfg = getMetaCloudConfig();
  if (!cfg.phoneNumberId || !cfg.accessToken) {
    return { ok: false, error: 'Meta WhatsApp Cloud API is not configured yet.' };
  }

  const cleanPhone = String(toPhone || '').replace(/[^\d]/g, '');
  if (!cleanPhone) return { ok: false, error: 'Valid recipient phone is required.' };

  const url = `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: cleanPhone,
      type: 'text',
      text: { preview_url: true, body: text },
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    messages?: { id?: string }[];
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Meta Cloud API HTTP ${res.status}` };
  }
  return { ok: true, messageId: data.messages?.[0]?.id };
}
