import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';
import { formatPostMeetingActionCard, ingestMeetingContext } from '@/lib/meeting-context';
import { isMetaCloudConfigured, sendMetaCloudProactive } from '@/lib/meta-cloud-wa';
import { MeetingContextEntry } from '@/lib/types';

export const dynamic = 'force-dynamic';

async function transcribeAudioForFlow(
  buffer: Buffer,
  mimeType: string,
  fileName: string,
  sarvamKey?: string,
  openaiKey?: string
): Promise<{ ok: boolean; transcript?: string; provider?: string; error?: string }> {
  // 1. Try Sarvam saaras:v3 first (handles Indian accents + English/Hindi/Kannada seamlessly)
  if (sarvamKey) {
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType || 'audio/webm' }), fileName || 'meeting.webm');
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
        if (t) return { ok: true, transcript: t, provider: 'sarvam' };
      }
    } catch {
      // fall through to OpenAI Whisper
    }
  }

  // 2. Fallback to OpenAI Whisper (whisper-1)
  if (openaiKey) {
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType || 'audio/webm' }), fileName || 'meeting.webm');
      form.append('model', 'whisper-1');
      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${openaiKey}` },
        body: form,
      });
      const json = (await res.json().catch(() => ({}))) as { text?: string; error?: { message?: string } };
      if (res.ok && json.text?.trim()) {
        return { ok: true, transcript: json.text.trim(), provider: 'whisper-1' };
      }
      return { ok: false, error: json.error?.message || `Whisper HTTP ${res.status}` };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Whisper transcription failed' };
    }
  }

  return { ok: false, error: 'Neither Sarvam nor OpenAI API key is configured for transcription.' };
}

/**
 * Qone Flow — Unified Context Ingestion Endpoint (Wispr Flow Equivalent):
 * Accepts:
 * 1) multipart/form-data with `audio` file (from /today Live Mic, GMeet/WA Tab Call Recorder, or uploaded call recording)
 * 2) application/json { transcript / text, source, title, clientName } (from /today or external Wispr Flow / Otter / Fireflies / Tasker webhook!)
 */
export async function POST(req: NextRequest) {
  const queryKey = req.nextUrl.searchParams.get('key') || '';
  const authHeader = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const providedKey = queryKey || authHeader;
  const queryUser = req.nextUrl.searchParams.get('userId') || '';

  const sessionUserId = getRequestUserId(req);
  const userId = queryUser || sessionUserId || 'owner';
  const state = getWorkspace(userId);

  // If called externally via webhook (without a logged-in browser cookie), verify qoneFlowApiKey
  const hasCookieSession = Boolean(req.cookies.get('qclaw_session')?.value);
  if (!hasCookieSession) {
    const expectedKey = state.settings.qoneFlowApiKey || process.env.QONE_FLOW_API_KEY || '';
    if (!expectedKey || providedKey !== expectedKey) {
      return NextResponse.json(
        { ok: false, error: 'Unauthorized. Pass your Qone Flow API key via ?key= or Authorization: Bearer <key>.' },
        { status: 401 }
      );
    }
  }

  const contentType = req.headers.get('content-type') || '';
  let rawText = '';
  let source: MeetingContextEntry['source'] = 'in_person';
  let titleHint = '';
  let clientNameHint = '';
  let notifyWhatsApp = true;
  let transcriptProvider = 'text';

  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData();
    const audioFile = form.get('audio');
    source = (String(form.get('source') || 'in_person') as MeetingContextEntry['source']) || 'in_person';
    titleHint = String(form.get('title') || '').trim();
    clientNameHint = String(form.get('clientName') || '').trim();
    notifyWhatsApp = String(form.get('notifyWhatsApp') || 'true') !== 'false';
    const manualNotes = String(form.get('transcript') || form.get('text') || '').trim();

    if (audioFile && typeof audioFile !== 'string') {
      const arrayBuf = await audioFile.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      if (buffer.length === 0) {
        return NextResponse.json({ ok: false, error: 'Audio recording is empty.' }, { status: 400 });
      }
      const tr = await transcribeAudioForFlow(
        buffer,
        audioFile.type || 'audio/webm',
        audioFile.name || 'qone-flow-recording.webm',
        process.env.SARVAM_API_KEY || state.settings.sarvamApiKey,
        process.env.OPENAI_API_KEY || state.settings.openaiApiKey
      );
      if (!tr.ok || !tr.transcript) {
        return NextResponse.json({ ok: false, error: tr.error || 'Could not transcribe audio.' }, { status: 500 });
      }
      rawText = manualNotes ? `${tr.transcript}\n\nAdditional Notes: ${manualNotes}` : tr.transcript;
      transcriptProvider = tr.provider || 'audio';
    } else if (manualNotes) {
      rawText = manualNotes;
    } else {
      return NextResponse.json({ ok: false, error: 'Provide either an audio file or transcript text.' }, { status: 400 });
    }
  } else {
    const body = (await req.json().catch(() => ({}))) as {
      transcript?: string;
      text?: string;
      content?: string;
      source?: MeetingContextEntry['source'];
      title?: string;
      clientName?: string;
      notifyWhatsApp?: boolean;
    };
    rawText = String(body.transcript || body.text || body.content || '').trim();
    source = body.source || 'voice_note';
    titleHint = String(body.title || '').trim();
    clientNameHint = String(body.clientName || '').trim();
    notifyWhatsApp = body.notifyWhatsApp !== false;
  }

  if (!rawText) {
    return NextResponse.json({ ok: false, error: 'Transcript / notes text is required.' }, { status: 400 });
  }

  const { entry } = await ingestMeetingContext(state, {
    rawText,
    source,
    titleHint: titleHint || undefined,
    clientNameHint: clientNameHint || undefined,
  });

  saveWorkspace(state, userId);

  // Immediately send a Post-Meeting Action Card to the owner's WhatsApp via Qone (+91 91879 51540)
  const ownerPhone = (state.settings.ownerPhone || '').replace(/[^\d]/g, '');
  let whatsappNotified = false;
  if (notifyWhatsApp && ownerPhone && isMetaCloudConfigured()) {
    const card = formatPostMeetingActionCard(entry);
    const sent = await sendMetaCloudProactive(ownerPhone, card).catch(() => ({ ok: false }));
    whatsappNotified = Boolean(sent.ok);
  }

  return NextResponse.json({
    ok: true,
    entry,
    transcriptProvider,
    whatsappNotified,
  });
}
