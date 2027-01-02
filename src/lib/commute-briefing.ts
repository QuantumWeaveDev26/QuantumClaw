import fs from 'fs';
import path from 'path';
import { ClawWorkspace, CommuteBriefingRecord } from './types';
import { rankTopNeedsYou } from './wa-search';
import { buildRelationshipRadar } from './relationship-radar';
import { scanExpenseLedger } from './expense-ledger';
import { listCalendarEvents } from './google-workspace';
import { isMetaCloudConfigured, uploadAndSendMetaCloudMedia } from './meta-cloud-wa';
import { redactSecrets } from './secret-guard';
import { sanitizeUserId } from './tenants';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');

const VALID_OPENAI_VOICES = new Set(['alloy', 'ash', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer']);

function getIstTimeOfDayGreeting(now = new Date()): string {
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    hour12: false,
  }).format(now);
  const hour = Number(hourStr);
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function getIstDateStr(d = new Date()): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function formatIstClock(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function speakInr(amount: number): string {
  const rounded = Math.round(amount);
  if (rounded >= 10_000_000) {
    return `${+(rounded / 10_000_000).toFixed(2)} crore rupees`;
  }
  if (rounded >= 100_000) {
    return `${+(rounded / 100_000).toFixed(1)} lakh rupees`;
  }
  return `${rounded.toLocaleString('en-IN')} rupees`;
}

/**
 * Strips markdown, emojis, URLs, and raw symbols so TTS reads smoothly like a human Chief of Staff.
 */
function sanitizeForSpokenTts(raw: string): string {
  return redactSecrets(raw)
    .replace(/\[REDACTED_SECRET\]/g, 'a sensitive credential')
    .replace(/https?:\/\/\S+/gi, 'the link in your chat')
    .replace(/[*_~`#>-]+/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/₹\s*(\d[\d,]*(?:\.\d+)?)/g, '$1 rupees')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildDeterministicSpokenScript(params: {
  firstName: string;
  greeting: string;
  topUrgent: Array<{ chatName: string; lastMessage: string }>;
  topRisks: Array<{ chatName: string; riskType: string; daysSilent: number; estimatedDealInr?: number }>;
  deadlinesToday: Array<{ title: string; chatName: string; dueLabel?: string }>;
  meetingsToday: Array<{ summary: string; start: string }>;
  monthlySpentInr: number;
  monthlyIncomeInr: number;
  txnCount: number;
}): string {
  const parts: string[] = [];

  parts.push(
    `${params.greeting}, ${params.firstName}. Here is your sixty-second executive briefing from Qone.`
  );

  // 1. Urgent chats
  if (params.topUrgent.length > 0) {
    const names = params.topUrgent
      .map((c) => {
        const snippet = sanitizeForSpokenTts(c.lastMessage).slice(0, 70);
        return `${c.chatName}, regarding ${snippet || 'their latest message'}`;
      })
      .join('. Next, ');
    parts.push(
      `First, your top priority messages waiting for a reply: ${names}.`
    );
  } else {
    parts.push(`First, your WhatsApp inbox is clear, with no urgent human replies waiting on you right now.`);
  }

  // 2. Relationship Radar risks
  if (params.topRisks.length > 0) {
    const riskLines = params.topRisks.map((r) => {
      const label =
        r.riskType === 'uncollected_payment'
          ? 'has an uncollected payment'
          : r.riskType === 'stalled_quote'
            ? 'has a stalled quote'
            : r.riskType === 'ghosting_them'
              ? 'is waiting on your reply'
              : 'is showing response drift';
      const deal = r.estimatedDealInr ? ` worth about ${speakInr(r.estimatedDealInr)}` : '';
      return `${r.chatName} ${label}${deal}, silent for ${r.daysSilent} days`;
    });
    parts.push(`On your relationship radar, keep an eye on ${riskLines.join(', and ')}.`);
  }

  // 3. Today's deadlines
  if (params.deadlinesToday.length > 0) {
    const dl = params.deadlinesToday
      .slice(0, 3)
      .map((d) => `${d.title} with ${d.chatName}`)
      .join(', and ');
    parts.push(`For open deadlines today, you have ${dl}.`);
  }

  // 4. Calendar meetings today
  if (params.meetingsToday.length > 0) {
    const mt = params.meetingsToday
      .slice(0, 3)
      .map((e) => `${e.summary} at ${formatIstClock(e.start)}`)
      .join(', and ');
    parts.push(`On your calendar today, you have ${mt}.`);
  }

  // 5. Monthly ledger snapshot
  if (params.txnCount > 0) {
    const revBit =
      params.monthlyIncomeInr > 0
        ? ` and ${speakInr(params.monthlyIncomeInr)} recorded as inflows`
        : '';
    parts.push(
      `Quick money pulse for the past thirty days: you have ${speakInr(params.monthlySpentInr)} tracked in expenses${revBit} across ${params.txnCount} transactions.`
    );
  }

  parts.push(
    `Whenever you are ready, just send me a quick voice note or text on WhatsApp to draft any follow-up. Have a sharp, productive day ahead.`
  );

  return sanitizeForSpokenTts(parts.join(' '));
}

async function polishSpokenScriptWithLlm(
  apiKey: string,
  draftScript: string,
  firstName: string
): Promise<string | null> {
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.35,
        max_tokens: 320,
        messages: [
          {
            role: 'system',
            content: [
              `Rewrite the executive briefing below into a natural, crisp 135 to 175 word spoken voice script for ${firstName} to listen to during their commute.`,
              `Tone: warm, calm, articulate Indian-executive Chief of Staff.`,
              `STRICT RULES:`,
              `- Plain spoken English ONLY: zero markdown, zero asterisks, zero bullet lists, zero emojis, zero URLs.`,
              `- Never invent names, numbers, meetings, or amounts not present in the source brief.`,
              `- Keep total length strictly between 130 and 180 words so it reads in 60 to 80 seconds.`,
            ].join('\n'),
          },
          { role: 'user', content: draftScript },
        ],
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = sanitizeForSpokenTts(data.choices?.[0]?.message?.content || '');
    const words = text.split(/\s+/).filter(Boolean).length;
    if (words >= 60 && words <= 240) return text;
    return null;
  } catch {
    return null;
  }
}

async function synthesizeAudioMp3(
  script: string,
  state: ClawWorkspace,
  requestedVoice?: string
): Promise<{ ok: boolean; buffer?: Buffer; provider?: 'elevenlabs' | 'openai'; error?: string }> {
  const elevenKey = (process.env.ELEVENLABS_API_KEY || '').trim();
  if (elevenKey) {
    try {
      const voiceId =
        (requestedVoice && /^[A-Za-z0-9]{15,}$/.test(requestedVoice) ? requestedVoice : '') ||
        (process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM').trim();
      const modelId = (process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2').trim();

      const res = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
        {
          method: 'POST',
          headers: {
            'xi-api-key': elevenKey,
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify({
            text: script,
            model_id: modelId,
            voice_settings: { stability: 0.5, similarity_boost: 0.75 },
          }),
          signal: AbortSignal.timeout(30000),
        }
      );

      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 512) {
          return { ok: true, buffer: buf, provider: 'elevenlabs' };
        }
      }
    } catch {
      // Fall through to OpenAI TTS
    }
  }

  const openaiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
  if (openaiKey) {
    try {
      const voiceLower = (requestedVoice || '').trim().toLowerCase();
      const voice = VALID_OPENAI_VOICES.has(voiceLower) ? voiceLower : 'nova';
      const res = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openaiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'tts-1',
          voice,
          response_format: 'mp3',
          input: script,
        }),
        signal: AbortSignal.timeout(30000),
      });

      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 512) {
          return { ok: true, buffer: buf, provider: 'openai' };
        }
      } else {
        const errText = await res.text().catch(() => '');
        return {
          ok: false,
          error: `OpenAI TTS HTTP ${res.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`,
        };
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  return {
    ok: false,
    error: 'No TTS key configured (set ELEVENLABS_API_KEY or OPENAI_API_KEY to synthesize MP3 audio).',
  };
}

export async function generateCommuteAudioBriefing(
  state: ClawWorkspace,
  userId = 'owner',
  opts?: { sendToWhatsApp?: boolean; voice?: string }
): Promise<{ ok: boolean; record: CommuteBriefingRecord; error?: string }> {
  const now = new Date();
  const todayIst = getIstDateStr(now);
  const firstName = (state.settings.ownerName || 'there').trim().split(/\s+/)[0] || 'there';

  // 1. Gather briefing intelligence in parallel
  const topUrgentRes = rankTopNeedsYou(state, 3);
  const radarRes = buildRelationshipRadar(state, { limit: 2, onlyAtRisk: true });

  const openDeadlinesToday = (state.matters || [])
    .filter((m) => {
      if (m.done) return false;
      const dueDate = m.dueAtIso ? getIstDateStr(new Date(m.dueAtIso)) : '';
      const dueTodayText = /\b(today|eod|tonight|this\s+evening|asap)\b/i.test(m.dueLabel || '');
      return dueDate === todayIst || dueTodayText || Boolean(m.dueLabel);
    })
    .slice(0, 3)
    .map((m) => ({
      title: m.title,
      chatName: m.chatName,
      dueLabel: m.dueLabel,
    }));

  // Calendar events today (if Google connected) + 30-day WhatsApp ledger snapshot
  const googleConnected = Boolean(state.settings.googleOAuth?.accessToken);
  const [calRes, ledgerRes] = await Promise.all([
    googleConnected
      ? listCalendarEvents(state, 1, { maxResults: 6 }, userId).catch(() => ({
          ok: false as const,
          events: [],
        }))
      : Promise.resolve({ ok: false as const, events: [] }),
    (state.ledgerEntries || []).length > 0
      ? Promise.resolve(null)
      : scanExpenseLedger(state, { daysBack: 30, includeGmail: false, userId }).catch(() => null),
  ]);

  const meetingsToday = (calRes.ok ? calRes.events || [] : [])
    .filter((e) => {
      if (!e.start) return false;
      const d = getIstDateStr(new Date(e.start));
      return d === todayIst;
    })
    .slice(0, 4)
    .map((e) => ({ summary: e.summary, start: e.start }));

  // Compute 30-day ledger totals
  const cutoff30d = now.getTime() - 30 * 86_400_000;
  const recentLedger = (state.ledgerEntries || []).filter(
    (e) => (Date.parse(e.dateIso || '') || 0) >= cutoff30d
  );
  const monthlySpentInr =
    ledgerRes?.totalExpenseInr ??
    recentLedger.filter((e) => e.direction === 'expense').reduce((s, e) => s + e.amountInr, 0);
  const monthlyIncomeInr =
    ledgerRes?.totalIncomeInr ??
    recentLedger.filter((e) => e.direction === 'income').reduce((s, e) => s + e.amountInr, 0);

  // 2. Build natural spoken script (~130-180 words)
  let script = buildDeterministicSpokenScript({
    firstName,
    greeting: getIstTimeOfDayGreeting(now),
    topUrgent: topUrgentRes.items.map((i) => ({
      chatName: i.chatName,
      lastMessage: i.lastMessage,
    })),
    topRisks: radarRes.items.map((r) => ({
      chatName: r.chatName,
      riskType: r.riskType,
      daysSilent: r.daysSilent,
      estimatedDealInr: r.estimatedDealInr,
    })),
    deadlinesToday: openDeadlinesToday,
    meetingsToday,
    monthlySpentInr,
    monthlyIncomeInr,
    txnCount: ledgerRes?.entries.length ?? recentLedger.length,
  });

  const openaiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
  if (openaiKey) {
    const polished = await polishSpokenScriptWithLlm(openaiKey, script, firstName);
    if (polished) script = polished;
  }

  const wordCount = script.split(/\s+/).filter(Boolean).length;
  const durationHintSec = Math.max(25, Math.min(120, Math.round((wordCount / 145) * 60)));

  // 3. Synthesize MP3 audio and store under DATA_DIR/media/<safeUser>/commute/brief-<ts>.mp3
  let audioUrl: string | undefined;
  let audioBuffer: Buffer | undefined;
  let fileName = `brief-${Date.now()}.mp3`;
  let synthesisError: string | undefined;

  const tts = await synthesizeAudioMp3(script, state, opts?.voice);
  if (tts.ok && tts.buffer) {
    audioBuffer = tts.buffer;
    const safeUser = sanitizeUserId(userId);
    fileName = `brief-${Date.now()}.mp3`;
    const commuteDir = path.join(DATA_DIR, 'media', safeUser, 'commute');
    fs.mkdirSync(commuteDir, { recursive: true });
    fs.writeFileSync(path.join(commuteDir, fileName), audioBuffer);
    audioUrl = `/api/wa-bridge/media/${safeUser}/commute/${fileName}`;
  } else {
    synthesisError = tts.error;
  }

  // 4. Optionally deliver as WhatsApp audio message via Meta Cloud API
  let deliveredToWhatsApp = false;
  if (
    opts?.sendToWhatsApp &&
    audioBuffer &&
    isMetaCloudConfigured() &&
    state.settings.ownerPhone
  ) {
    const waSend = await uploadAndSendMetaCloudMedia({
      toPhone: state.settings.ownerPhone,
      buffer: audioBuffer,
      mimeType: 'audio/mpeg',
      fileName,
      mediaType: 'audio',
    });
    deliveredToWhatsApp = waSend.ok;
    if (!waSend.ok && !synthesisError) {
      synthesisError = `Audio generated, but WhatsApp delivery failed: ${waSend.error || 'unknown error'}`;
    }
  }

  const record: CommuteBriefingRecord = {
    id: `commute_${Date.now()}`,
    createdAt: now.toISOString(),
    script,
    ...(audioUrl ? { audioUrl } : {}),
    durationHintSec,
    deliveredToWhatsApp,
  };

  state.latestCommuteBriefing = record;

  return {
    ok: true,
    record,
    ...(synthesisError ? { error: synthesisError } : {}),
  };
}
