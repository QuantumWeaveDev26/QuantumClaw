import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { findUserByPhone } from '@/lib/tenants';
import { runQuantumClawAgent } from '@/lib/agent-brain';
import { buildGoogleConnectUrl, uploadFileToGoogleDrive } from '@/lib/google-workspace';
import { extractTextFromPdfBuffer } from '@/lib/asset-generator';
import { formatPostMeetingActionCard, ingestMeetingContext } from '@/lib/meeting-context';
import {
  downloadMetaCloudMedia,
  formatPerisclawDraftCard,
  getMetaCloudConfig,
  sendMetaCloudWhatsAppMessage,
  uploadAndSendMetaCloudMedia,
} from '@/lib/meta-cloud-wa';

export const dynamic = 'force-dynamic';

// Prevent duplicate webhook retries from Meta
const recentWebhookMsgIds = new Set<string>();

// Keep the latest inbound image/document per tenant for 15 mins so follow-up commands ("upload it to drive") work seamlessly
const recentMediaByTenant = new Map<
  string,
  { buffer: Buffer; mimeType: string; fileName: string; savedAt: number }
>();

function mimeToExt(mimeType: string): string {
  const m = (mimeType || '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('pdf')) return 'pdf';
  if (m.includes('wordprocessingml')) return 'docx';
  if (m.includes('spreadsheetml')) return 'xlsx';
  if (m.includes('csv')) return 'csv';
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  return 'bin';
}

function extractDriveFolderFromCaption(caption: string): string | undefined {
  const m =
    caption.match(/\b(?:to|in|into)\s+(?:my\s+)?(?:google\s+)?drive\s+folder\s+["']?([^"'\n,]+?)["']?$/i) ||
    caption.match(/\b(?:to|in|into)\s+(?:the\s+)?["']?([^"'\n,]+?)["']?\s+folder\b/i) ||
    caption.match(/\bfolder\s*[:\-]?\s*["']?([^"'\n,]+?)["']?$/i);
  const name = m?.[1]?.trim();
  if (!name || /^(my|the|google|drive|gdrive)$/i.test(name)) return undefined;
  return name;
}

function extractCustomFileName(caption: string, defaultName: string): string {
  const m = caption.match(/\b(?:as|named?|call\s+it)\s+["']?([a-zA-Z0-9._\-\s]{2,60})["']?/i);
  if (!m?.[1]) return defaultName;
  const custom = m[1].trim();
  const ext = defaultName.includes('.') ? defaultName.split('.').pop() : '';
  return ext && !custom.includes('.') ? `${custom}.${ext}` : custom;
}

async function analyzeImageWithOpenAI(
  buffer: Buffer,
  mimeType: string,
  caption: string,
  openaiKey?: string
): Promise<string | null> {
  if (!openaiKey) return null;
  try {
    const b64 = buffer.toString('base64');
    const promptText = caption
      ? caption
      : 'Analyze this image concisely for a WhatsApp executive assistant: extract any visible text, key numbers, dates, logos, or action items.';
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.2,
        max_tokens: 500,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: promptText },
              {
                type: 'image_url',
                image_url: { url: `data:${mimeType || 'image/jpeg'};base64,${b64}` },
              },
            ],
          },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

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
          image?: { id?: string; mime_type?: string; caption?: string };
          document?: { id?: string; mime_type?: string; filename?: string; caption?: string };
          video?: { id?: string; mime_type?: string; caption?: string };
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

          // Follow-up Drive upload for a recently sent image/document ("upload it to drive", "save that image to drive")
          const cachedMedia = recentMediaByTenant.get(tenantId);
          if (
            cachedMedia &&
            Date.now() - cachedMedia.savedAt < 15 * 60_000 &&
            /\b(upload|save|put|store|backup)\b.*\b(that|this|last|the|it)\b.*\b(drive|gdrive)\b|\bupload\s+(?:it|that|this)\s+to\s+(?:my\s+)?(?:google\s+)?drive\b/i.test(
              incomingText
            )
          ) {
            const folderName = extractDriveFolderFromCaption(incomingText);
            const fileName = extractCustomFileName(incomingText, cachedMedia.fileName);
            const up = await uploadFileToGoogleDrive(
              state,
              {
                fileName,
                mimeType: cachedMedia.mimeType,
                buffer: cachedMedia.buffer,
                folderName,
              },
              tenantId
            );
            const reply = up.ok
              ? [
                  `✅ *Uploaded to Google Drive!*`,
                  `• *File:* ${up.name || fileName}`,
                  up.folderName ? `• *Folder:* ${up.folderName}` : '',
                  up.webViewLink ? `• *Link:* ${up.webViewLink}` : '',
                ]
                  .filter(Boolean)
                  .join('\n')
              : `${up.error}\n\n1-Click Reconnect: ${buildGoogleConnectUrl(state, undefined, tenantId)}`;
            await sendMetaCloudWhatsAppMessage(fromPhone, reply).catch(() => {});
            continue;
          }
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
        } else if ((msg.type === 'image' && msg.image?.id) || (msg.type === 'document' && msg.document?.id)) {
          const mediaId = msg.type === 'image' ? msg.image!.id! : msg.document!.id!;
          const caption = ((msg.type === 'image' ? msg.image?.caption : msg.document?.caption) || '').trim();
          const downloaded = await downloadMetaCloudMedia(mediaId);
          if (!downloaded.ok || !downloaded.buffer) {
            await sendMetaCloudWhatsAppMessage(
              fromPhone,
              `Could not download that ${msg.type} from WhatsApp (${downloaded.error || 'download error'}). Please try sending it again.`
            ).catch(() => {});
            continue;
          }

          const mimeType =
            downloaded.mimeType ||
            (msg.type === 'image' ? msg.image?.mime_type : msg.document?.mime_type) ||
            (msg.type === 'image' ? 'image/jpeg' : 'application/octet-stream');
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 16);
          const defaultName =
            (msg.type === 'document' && msg.document?.filename) ||
            `qone-${msg.type}-${stamp}.${mimeToExt(mimeType)}`;
          const fileName = extractCustomFileName(caption, defaultName);

          // Cache for 15 mins in case user sends follow-up ("upload it to drive")
          recentMediaByTenant.set(tenantId, {
            buffer: downloaded.buffer,
            mimeType,
            fileName,
            savedAt: Date.now(),
          });

          const wantsDriveUpload = /\b(drive|gdrive|upload|backup)\b/i.test(caption);
          const wantsWikiSave = /\b(wiki|remember)\b/i.test(caption);

          if (wantsDriveUpload) {
            const folderName = extractDriveFolderFromCaption(caption);
            const up = await uploadFileToGoogleDrive(
              state,
              {
                fileName,
                mimeType,
                buffer: downloaded.buffer,
                folderName,
              },
              tenantId
            );
            const reply = up.ok
              ? [
                  `✅ *Uploaded to Google Drive!*`,
                  `• *File:* ${up.name || fileName}`,
                  up.folderName ? `• *Folder:* ${up.folderName}` : folderName ? `• *Note:* Folder "${folderName}" wasn't found, so I saved it to your Drive root.` : '',
                  up.webViewLink ? `• *Link:* ${up.webViewLink}` : '',
                ]
                  .filter(Boolean)
                  .join('\n')
              : `${up.error}\n\n1-Click Reconnect: ${buildGoogleConnectUrl(state, undefined, tenantId)}`;
            await sendMetaCloudWhatsAppMessage(fromPhone, reply).catch(() => {});

            if (!Array.isArray(state.agentHistory)) state.agentHistory = [];
            state.agentHistory.push(
              { role: 'user', text: `[${msg.type}: ${fileName}] ${caption}`.slice(0, 600), time: new Date().toISOString() },
              { role: 'assistant', text: reply.slice(0, 900), time: new Date().toISOString() }
            );
            saveWorkspace(state, tenantId);
            continue;
          }

          if (msg.type === 'image') {
            const visionReply = await analyzeImageWithOpenAI(
              downloaded.buffer,
              mimeType,
              caption,
              process.env.OPENAI_API_KEY || state.settings.openaiApiKey
            );
            if (wantsWikiSave) {
              const nowIso = new Date().toISOString();
              state.wiki.unshift({
                id: `wiki-${Date.now()}`,
                title: caption.slice(0, 60) || fileName,
                category: 'Note',
                content: visionReply || `Image saved: ${fileName}`,
                tags: ['image', 'whatsapp'],
                createdAt: nowIso,
              });
              saveWorkspace(state, tenantId);
              const reply = `📎 *Saved image notes to Personal Wiki:*\n${visionReply || fileName}\n\n_Tip: Reply "upload it to drive" anytime in the next 15 mins to also save the image to Google Drive._`;
              await sendMetaCloudWhatsAppMessage(fromPhone, reply).catch(() => {});
              continue;
            }
            const reply = visionReply
              ? `${visionReply}\n\n_Tip: Reply "upload it to drive" if you want me to save this image to your Google Drive._`
              : `Received your image (*${fileName}*). Reply *"upload it to drive"* to save it to Google Drive, or tell me what you'd like me to do with it!`;
            await sendMetaCloudWhatsAppMessage(fromPhone, reply).catch(() => {});

            if (!Array.isArray(state.agentHistory)) state.agentHistory = [];
            state.agentHistory.push(
              { role: 'user', text: `[Image: ${fileName}] ${caption || '(no caption)'}`.slice(0, 600), time: new Date().toISOString() },
              { role: 'assistant', text: reply.slice(0, 900), time: new Date().toISOString() }
            );
            saveWorkspace(state, tenantId);
            continue;
          }

          // Audio file forwarded as a Document (phone call recording / GMeet audio) -> ingest straight into Qone Flow!
          const isAudioDoc =
            mimeType.startsWith('audio/') || /\.(mp3|m4a|wav|ogg|opus|aac|webm)$/i.test(fileName);
          if (isAudioDoc) {
            const transcript = await transcribeAudioBuffer(
              downloaded.buffer,
              mimeType,
              process.env.SARVAM_API_KEY || state.settings.sarvamApiKey,
              process.env.OPENAI_API_KEY || state.settings.openaiApiKey
            );
            if (transcript) {
              const { entry } = await ingestMeetingContext(state, {
                rawText: caption ? `${caption}\n\nTranscript:\n${transcript}` : transcript,
                source: 'phone_call',
                titleHint: fileName.replace(/\.[^.]+$/, ''),
              });
              saveWorkspace(state, tenantId);
              await sendMetaCloudWhatsAppMessage(fromPhone, formatPostMeetingActionCard(entry)).catch(() => {});
              continue;
            }
          }

          // PDF / CSV / TXT Document AI Reader (summarize invoices, contracts, quotes, or log to Sheets!)
          const isPdf = mimeType.includes('pdf') || /\.pdf$/i.test(fileName);
          const isTextDoc =
            mimeType.includes('csv') ||
            mimeType.startsWith('text/') ||
            /\.(csv|txt|md|json)$/i.test(fileName);
          if (isPdf || isTextDoc) {
            const extracted = isPdf
              ? extractTextFromPdfBuffer(downloaded.buffer)
              : downloaded.buffer.toString('utf-8').slice(0, 14000);
            if (extracted.trim().length >= 20) {
              const promptForDoc = caption
                ? `${caption}\n\n[Document "${fileName}" extracted content]:\n${extracted}`
                : `Summarize this document ("${fileName}") concisely in bullet points, highlighting any totals, dates, names, risks, or action items:\n\n${extracted}`;
              const docAgentRes = await runQuantumClawAgent({
                state,
                userId: tenantId,
                prompt: promptForDoc,
                senderName: senderProfileName || state.settings.ownerName,
                senderPhone: fromPhone,
                source: 'self_chat',
              });
              const reply = `${docAgentRes.reply}\n\n_Tip: Reply "upload it to drive" anytime in the next 15 mins to save ${fileName} to Google Drive._`;
              await sendMetaCloudWhatsAppMessage(fromPhone, reply).catch(() => {});
              if (!Array.isArray(state.agentHistory)) state.agentHistory = [];
              state.agentHistory.push(
                { role: 'user', text: `[Document: ${fileName}] ${caption || 'Summarize'}`.slice(0, 600), time: new Date().toISOString() },
                { role: 'assistant', text: reply.slice(0, 900), time: new Date().toISOString() }
              );
              saveWorkspace(state, tenantId);
              continue;
            }
          }

          // Document without Drive caption or readable text — confirm receipt & offer 1-reply Drive upload
          const docReply = `📄 Received *${fileName}* (${Math.max(1, Math.round(downloaded.buffer.length / 1024))} KB).\nReply *"upload it to drive"* (or *"upload it to drive folder <Name>"*) to save it to Google Drive!`;
          await sendMetaCloudWhatsAppMessage(fromPhone, docReply).catch(() => {});
          continue;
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
          const card = formatPerisclawDraftCard(result.createdApproval);
          const replyTrimmed = (result.reply || '').trim();
          const draftMsg = (result.createdApproval.message || '').trim();
          const alreadyQuotesDraft =
            draftMsg.length > 0 &&
            replyTrimmed
              .toLowerCase()
              .includes(draftMsg.toLowerCase().slice(0, Math.min(40, draftMsg.length)));
          const isRedundantStub =
            !replyTrimmed ||
            replyTrimmed.length < 30 ||
            /^(?:draft\s+(?:ready|created|for)|updated\s+draft\s+for|here'?s?\s+(?:the\s+)?draft)/i.test(
              replyTrimmed
            );

          if (isRedundantStub) {
            outboundText = card;
          } else if (alreadyQuotesDraft) {
            outboundText = /react\s+👍|reply\s+\*?send\*?/i.test(replyTrimmed)
              ? replyTrimmed
              : `${replyTrimmed}\n\n_React 👍 or reply *send* to send it._`;
          } else {
            outboundText = `${replyTrimmed}\n\n${card}`;
          }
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

          // Voice-First Driving Mode: if enabled (or voice note asked for voice reply), also deliver a spoken audio note!
          const openaiKey = process.env.OPENAI_API_KEY || state.settings.openaiApiKey;
          if (
            isVoiceNote &&
            openaiKey &&
            (state.settings.voiceReplyMode || /\breply\s+(?:in|with)\s+voice\b/i.test(incomingText))
          ) {
            try {
              const spokenText = outboundText.replace(/[*_`~]/g, '').slice(0, 900);
              const ttsRes = await fetch('https://api.openai.com/v1/audio/speech', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
                body: JSON.stringify({ model: 'tts-1', voice: 'nova', input: spokenText, response_format: 'mp3' }),
              });
              if (ttsRes.ok) {
                const audioBuf = Buffer.from(await ttsRes.arrayBuffer());
                await uploadAndSendMetaCloudMedia({
                  toPhone: fromPhone,
                  buffer: audioBuf,
                  mimeType: 'audio/mpeg',
                  fileName: `qone-reply-${Date.now()}.mp3`,
                  mediaType: 'audio',
                }).catch(() => {});
              }
            } catch {
              // non-fatal
            }
          }
        }

        // Persist multi-turn conversation memory so follow-ups ("read the 2nd email", "what about my other Jio numbers?") work seamlessly
        if (!Array.isArray(state.agentHistory)) state.agentHistory = [];
        state.agentHistory.push(
          { role: 'user', text: userTextForMemory.slice(0, 1500), time: nowIso },
          {
            role: 'assistant',
            text: (outboundText || '').slice(0, 2500),
            time: new Date().toISOString(),
            ...(result.toolSummary ? { toolSummary: result.toolSummary } : {}),
          }
        );
        if (state.agentHistory.length > 30) {
          state.agentHistory = state.agentHistory.slice(-30);
        }

        saveWorkspace(state, tenantId);
      }
    }
  }

  return NextResponse.json({ ok: true });
}
