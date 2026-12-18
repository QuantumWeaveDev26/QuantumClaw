import { ApprovalDraft } from './types';

export function getMetaCloudConfig() {
  return {
    phoneNumberId: (process.env.META_WA_PHONE_NUMBER_ID || '').trim(),
    accessToken: (process.env.META_WA_ACCESS_TOKEN || '').trim(),
    verifyToken: (process.env.META_WA_VERIFY_TOKEN || 'qone_verify_2026').trim(),
    apiVersion: (process.env.META_WA_API_VERSION || 'v21.0').trim(),
    reminderTemplate: (process.env.META_WA_REMINDER_TEMPLATE || '').trim(),
    reminderTemplateLang: (process.env.META_WA_REMINDER_TEMPLATE_LANG || 'en').trim(),
  };
}

export function isMetaCloudConfigured(): boolean {
  const cfg = getMetaCloudConfig();
  return Boolean(cfg.phoneNumberId && cfg.accessToken);
}

export function formatPerisclawDraftCard(draft: ApprovalDraft): string {
  const isEmail = draft.channel === 'email' && draft.targetEmail;
  const targetLine = isEmail
    ? `Email Draft for *${draft.targetEmail}*${draft.subject ? ` (${draft.subject})` : ''}`
    : `Draft for *${draft.targetName}*${draft.targetPhone ? ` (+${draft.targetPhone})` : ''}`;

  const rawReason = (draft.reason || '').trim();
  const isInternalDebugReason =
    !rawReason ||
    /^(n8n\s+drafting\s+agent|natural-language\s+(?:whatsapp|email)\s+request|requested\s+via|revised\s+draft\s+for)/i.test(
      rawReason
    );

  return [
    ...(isInternalDebugReason ? [] : [rawReason, '']),
    targetLine,
    `> ${draft.message}`,
    '',
    `_React 👍 or reply *send* to send it._`,
  ].join('\n');
}

export async function sendMetaCloudWhatsAppMessage(
  toPhone: string,
  text: string
): Promise<{ ok: boolean; messageId?: string; errorCode?: number; error?: string }> {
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
      text: { preview_url: true, body: text.slice(0, 4000) },
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    messages?: { id?: string }[];
    error?: { message?: string; code?: number };
  };
  if (!res.ok) {
    return {
      ok: false,
      errorCode: data.error?.code,
      error: data.error?.message || `Meta Cloud API HTTP ${res.status}`,
    };
  }
  return { ok: true, messageId: data.messages?.[0]?.id };
}

export async function sendMetaCloudTemplateMessage(
  toPhone: string,
  templateName: string,
  bodyParams: string[] = [],
  languageCode = 'en'
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const cfg = getMetaCloudConfig();
  if (!cfg.phoneNumberId || !cfg.accessToken) {
    return { ok: false, error: 'Meta WhatsApp Cloud API is not configured yet.' };
  }

  const cleanPhone = String(toPhone || '').replace(/[^\d]/g, '');
  if (!cleanPhone) return { ok: false, error: 'Valid recipient phone is required.' };

  const components =
    bodyParams.length > 0
      ? [
          {
            type: 'body',
            parameters: bodyParams.map((p) => ({
              type: 'text',
              text: String(p || '').replace(/\s+/g, ' ').slice(0, 900),
            })),
          },
        ]
      : undefined;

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
      type: 'template',
      template: {
        name: templateName,
        language: { code: languageCode },
        ...(components ? { components } : {}),
      },
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    messages?: { id?: string }[];
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Meta Template HTTP ${res.status}` };
  }
  return { ok: true, messageId: data.messages?.[0]?.id };
}

/**
 * Tries free-form text first (free within 24h window); if Meta returns outside-24h error
 * (code 131047 / 470) and META_WA_REMINDER_TEMPLATE is configured, automatically falls back to template.
 */
export async function sendMetaCloudProactive(
  toPhone: string,
  text: string
): Promise<{ ok: boolean; messageId?: string; mode?: 'text' | 'template'; error?: string }> {
  const res = await sendMetaCloudWhatsAppMessage(toPhone, text);
  if (res.ok) return { ok: true, messageId: res.messageId, mode: 'text' };

  const cfg = getMetaCloudConfig();
  const isOutsideWindow = res.errorCode === 131047 || res.errorCode === 470;
  if (isOutsideWindow && cfg.reminderTemplate) {
    const tpl = await sendMetaCloudTemplateMessage(
      toPhone,
      cfg.reminderTemplate,
      [text.slice(0, 900)],
      cfg.reminderTemplateLang
    );
    if (tpl.ok) return { ok: true, messageId: tpl.messageId, mode: 'template' };
    return { ok: false, error: tpl.error || res.error };
  }
  return res;
}

/**
 * Download an inbound voice note / media buffer from Meta Graph API by mediaId.
 */
export async function downloadMetaCloudMedia(
  mediaId: string
): Promise<{ ok: boolean; buffer?: Buffer; mimeType?: string; error?: string }> {
  const cfg = getMetaCloudConfig();
  if (!cfg.accessToken || !mediaId) return { ok: false, error: 'Missing access token or mediaId' };

  try {
    const metaRes = await fetch(`https://graph.facebook.com/${cfg.apiVersion}/${mediaId}`, {
      headers: { Authorization: `Bearer ${cfg.accessToken}` },
    });
    const metaJson = (await metaRes.json().catch(() => ({}))) as {
      url?: string;
      mime_type?: string;
      error?: { message?: string };
    };
    if (!metaRes.ok || !metaJson.url) {
      return { ok: false, error: metaJson.error?.message || `Media lookup HTTP ${metaRes.status}` };
    }

    const binRes = await fetch(metaJson.url, {
      headers: { Authorization: `Bearer ${cfg.accessToken}` },
    });
    if (!binRes.ok) {
      return { ok: false, error: `Media download HTTP ${binRes.status}` };
    }
    const buf = Buffer.from(await binRes.arrayBuffer());
    return { ok: true, buffer: buf, mimeType: metaJson.mime_type || 'audio/ogg' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Upload a generated image, audio voice note, or document buffer to Meta WhatsApp Cloud API
 * and send it directly into the user's Qone WhatsApp chat.
 */
export async function uploadAndSendMetaCloudMedia(params: {
  toPhone: string;
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  mediaType: 'image' | 'audio' | 'document';
  caption?: string;
}): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const cfg = getMetaCloudConfig();
  if (!cfg.phoneNumberId || !cfg.accessToken) {
    return { ok: false, error: 'Meta WhatsApp Cloud API is not configured.' };
  }
  const cleanPhone = String(params.toPhone || '').replace(/[^\d]/g, '');
  if (!cleanPhone) return { ok: false, error: 'Valid recipient phone is required.' };

  try {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', params.mimeType);
    const bytes = new Uint8Array(params.buffer);
    form.append('file', new Blob([bytes], { type: params.mimeType }), params.fileName);

    const uploadRes = await fetch(
      `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/media`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.accessToken}` },
        body: form,
      }
    );
    const uploadJson = (await uploadRes.json().catch(() => ({}))) as {
      id?: string;
      error?: { message?: string };
    };
    if (!uploadRes.ok || !uploadJson.id) {
      return { ok: false, error: uploadJson.error?.message || `Media upload HTTP ${uploadRes.status}` };
    }

    const mediaPayload: Record<string, unknown> = { id: uploadJson.id };
    if (params.caption && params.mediaType !== 'audio') {
      mediaPayload.caption = params.caption.slice(0, 1000);
    }
    if (params.mediaType === 'document') {
      mediaPayload.filename = params.fileName;
    }

    const sendRes = await fetch(
      `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: cleanPhone,
          type: params.mediaType,
          [params.mediaType]: mediaPayload,
        }),
      }
    );
    const sendJson = (await sendRes.json().catch(() => ({}))) as {
      messages?: { id?: string }[];
      error?: { message?: string };
    };
    if (!sendRes.ok) {
      return { ok: false, error: sendJson.error?.message || `Media send HTTP ${sendRes.status}` };
    }
    return { ok: true, messageId: sendJson.messages?.[0]?.id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
