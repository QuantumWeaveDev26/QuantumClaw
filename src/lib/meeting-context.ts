import {
  ApprovalDraft,
  ClawMission,
  ClawWorkspace,
  MeetingCommitment,
  MeetingContextEntry,
} from './types';
import { generateBrandedPdfBuffer, PdfSection, saveGeneratedPdf } from './asset-generator';

async function callOpenAiJson<T>(apiKey: string, systemPrompt: string, userPrompt: string): Promise<T | null> {
  if (!apiKey) return null;
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content;
    if (!content) return null;
    return JSON.parse(content) as T;
  } catch {
    return null;
  }
}

/**
 * Sales AI Stack — Unified Meeting/Call Context Layer:
 * Ingests meeting transcripts, post-call voice dumps, or notes (GMeet, WhatsApp Call, Phone Call, In-person),
 * extracts every commitment, owner, deadline, and stores it in state.meetingContexts.
 */
export async function ingestMeetingContext(
  state: ClawWorkspace,
  params: {
    rawText: string;
    source?: MeetingContextEntry['source'];
    titleHint?: string;
    clientNameHint?: string;
  }
): Promise<{ entry: MeetingContextEntry }> {
  const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
  const now = new Date().toISOString();

  const teamDirBlock =
    Array.isArray(state.teamDirectory) && state.teamDirectory.length > 0
      ? `\nKNOWN TEAM DIRECTORY (map role/skill mentions to these exact people whenever relevant):\n${state.teamDirectory
          .map((t) => `- ${t.name} (${t.role}${t.skills?.length ? `: ${t.skills.join(', ')}` : ''})`)
          .join('\n')}`
      : '';

  const parsed = await callOpenAiJson<{
    title?: string;
    clientName?: string;
    participants?: string[];
    summary?: string;
    commitments?: Array<{ owner?: string; task?: string; deadline?: string }>;
  }>(
    apiKey,
    `Extract structured meeting intelligence from the user's call/meeting notes or voice transcript.${teamDirBlock}
Return strict JSON:
{
  "title": "Short 4-8 word meeting title",
  "clientName": "Client or company name if mentioned, else empty string",
  "participants": ["Name1", "Name2"],
  "summary": "2-3 sentence crisp executive summary of what was discussed and decided",
  "commitments": [
    { "owner": "Exact team member name from Team Directory or transcript (e.g. Akarsh, Pavana, You)", "task": "Concrete deliverable", "deadline": "e.g. Friday 5 PM IST or TBD" }
  ]
}`,
    params.rawText
  );

  const commitments: MeetingCommitment[] = (parsed?.commitments || [])
    .filter((c) => c?.task)
    .map((c) => ({
      owner: (c.owner || 'You').trim(),
      task: String(c.task).trim(),
      deadline: (c.deadline || 'TBD').trim(),
      delegated: false,
    }));

  const entry: MeetingContextEntry = {
    id: `ctx-${Date.now()}`,
    title: (parsed?.title || params.titleHint || params.rawText.slice(0, 54)).trim(),
    source: params.source || 'voice_note',
    clientName: (parsed?.clientName || params.clientNameHint || '').trim() || undefined,
    participants: Array.isArray(parsed?.participants) ? parsed!.participants.filter(Boolean) : [],
    transcript: params.rawText.trim(),
    summary: (parsed?.summary || params.rawText.slice(0, 240)).trim(),
    commitments,
    createdAt: now,
  };

  if (!Array.isArray(state.meetingContexts)) state.meetingContexts = [];
  state.meetingContexts.unshift(entry);
  if (state.meetingContexts.length > 60) {
    state.meetingContexts = state.meetingContexts.slice(0, 60);
  }

  return { entry };
}

/**
 * Sales AI Stack — Auto Proposal PDF Builder from Unified Context:
 * Combines meetingContexts + WhatsApp chat history + Personal Wiki pricing -> generates a branded Proposal PDF.
 */
export async function buildProposalPdfFromContext(
  state: ClawWorkspace,
  params: { clientName: string; extraNotes?: string }
): Promise<{
  ok: boolean;
  fileName: string;
  filePath: string;
  pdfBuffer: Buffer;
  summaryText: string;
  clientEmail?: string;
  clientPhone?: string;
}> {
  const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
  const cleanClient = params.clientName.trim();
  const clientLower = cleanClient.toLowerCase();

  const relevantContexts = (state.meetingContexts || [])
    .filter(
      (c) =>
        (c.clientName || '').toLowerCase().includes(clientLower) ||
        c.title.toLowerCase().includes(clientLower) ||
        c.transcript.toLowerCase().includes(clientLower)
    )
    .slice(0, 4);

  const matchedChat = state.chats.find(
    (c) => c.permission !== 'blocked' && !c.archived && c.name.toLowerCase().includes(clientLower)
  );
  const recentChatMsgs = (matchedChat?.messages || [])
    .slice(-15)
    .map((m) => `${m.direction === 'outbound' ? 'You' : matchedChat?.name}: ${m.body}`)
    .join('\n');

  const wikiPricing = state.wiki
    .slice(0, 8)
    .map((w) => `${w.title}: ${w.content}`)
    .join('\n');

  const contextPayload = [
    `CLIENT: ${cleanClient}`,
    `EXTRA INSTRUCTIONS: ${params.extraNotes || 'Create a clear, persuasive executive proposal.'}`,
    `MEETING CONTEXTS:\n${relevantContexts.map((c) => `- ${c.title}: ${c.summary}\n  Transcript: ${c.transcript.slice(0, 600)}`).join('\n') || '(none)'}`,
    `RECENT WHATSAPP CHAT:\n${recentChatMsgs || '(none)'}`,
    `COMPANY OFFERINGS & WIKI:\n${wikiPricing || 'BrandMint AI / QuantumWeave AI — Websites, AI Creatives, Meta Ads, QWAI Sales OS, Qone Executive AI.'}`,
  ].join('\n\n');

  const structured = await callOpenAiJson<{
    title?: string;
    subtitle?: string;
    summaryText?: string;
    sections?: PdfSection[];
  }>(
    apiKey,
    `You are an executive proposal strategist for ${state.settings.brandName} / BrandMint AI.
Generate a clean, persuasive client proposal in strict JSON:
{
  "title": "Proposal title (e.g. AI Growth & Automation Proposal for <Client>)",
  "subtitle": "Prepared for <Client> by ${state.settings.ownerName}",
  "summaryText": "2-sentence WhatsApp message introducing the proposal to the client",
  "sections": [
    { "heading": "1. Executive Summary", "paragraphs": ["..."] },
    { "heading": "2. Scope & Deliverables", "bullets": ["...", "..."] },
    { "heading": "3. Timeline & Milestones", "bullets": ["Week 1: ...", "Week 2: ..."] },
    { "heading": "4. Investment & Plans", "table": { "headers": ["Package", "Deliverables", "Investment"], "rows": [["Starter", "...", "INR 24,999"]] } },
    { "heading": "5. Next Steps", "bullets": ["Reply to confirm scope", "Kickoff call & onboarding"] }
  ]
}`,
    contextPayload
  );

  const sections: PdfSection[] =
    Array.isArray(structured?.sections) && structured!.sections!.length > 0
      ? structured!.sections!
      : [
          {
            heading: '1. Executive Summary',
            paragraphs: [
              `Prepared specifically for ${cleanClient} based on our recent discussions and requirements.`,
            ],
          },
          {
            heading: '2. Scope & Deliverables',
            bullets: [
              'End-to-end AI automation & WhatsApp / CRM setup',
              'Dedicated onboarding, testing, and team training',
            ],
          },
          {
            heading: '3. Next Steps',
            bullets: ['Confirm scope to kick off immediately.'],
          },
        ];

  const pdfBuffer = generateBrandedPdfBuffer({
    brandName: `${state.settings.brandName} • BrandMint AI`,
    title: structured?.title || `Proposal for ${cleanClient}`,
    subtitle: structured?.subtitle || `Prepared for ${cleanClient} • ${new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
    sections,
  });

  const slug = cleanClient.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Client';
  const fileName = `Proposal-${slug}-${Date.now().toString().slice(-4)}.pdf`;
  const filePath = saveGeneratedPdf(fileName, pdfBuffer);

  // Try to discover client email from meeting transcripts or WhatsApp chat messages
  const emailSourceText = [
    ...relevantContexts.map((c) => c.transcript),
    recentChatMsgs,
    params.extraNotes || '',
  ].join('\n');
  const emailMatch = emailSourceText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);

  return {
    ok: true,
    fileName,
    filePath,
    pdfBuffer,
    summaryText:
      structured?.summaryText ||
      `Hi ${cleanClient}, please find attached our tailored proposal based on our recent discussion. Let me know if you'd like to review it on a quick call!`,
    clientEmail: emailMatch?.[0],
    clientPhone: matchedChat?.phone || undefined,
  };
}

export function formatPostMeetingActionCard(entry: MeetingContextEntry): string {
  const sourceLabel: Record<MeetingContextEntry['source'], string> = {
    gmeet: 'Google Meet',
    whatsapp_call: 'WhatsApp Call',
    phone_call: 'Phone Call',
    in_person: 'In-Person Meeting',
    voice_note: 'Voice Dump',
  };
  const commitLines =
    entry.commitments.length > 0
      ? entry.commitments.map((c) => `• *${c.owner}*: ${c.task} _(Due: ${c.deadline || 'TBD'})_`)
      : ['• No specific follow-up tasks detected.'];

  return [
    `🎙️ *Qone Flow Captured (${sourceLabel[entry.source] || 'Meeting'}):* *${entry.title}*`,
    entry.clientName ? `• *Client:* ${entry.clientName}` : '',
    `• *Summary:* ${entry.summary}`,
    '',
    `*Extracted Commitments (${entry.commitments.length}):*`,
    ...commitLines,
    '',
    `⚡ *1-Reply Actions:*`,
    entry.commitments.length > 0 ? `• Reply *"delegate tasks"* → stage WhatsApp assignments + launch team Missions` : '',
    `• Reply *"build proposal for ${entry.clientName || 'Client'}"* → generate branded PDF for WhatsApp + Gmail`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Sales AI Stack — Autonomous Team Delegation + Mission Creation:
 * Matches meeting commitments to team contacts, stages approval-first WhatsApp assignments,
 * and spins up active Missions to chase each deliverable until completed.
 */
export function delegateCommitmentsToTeam(
  state: ClawWorkspace,
  entry: MeetingContextEntry
): { drafts: ApprovalDraft[]; missions: ClawMission[]; unmatched: string[] } {
  const now = new Date().toISOString();
  const drafts: ApprovalDraft[] = [];
  const missions: ClawMission[] = [];
  const unmatched: string[] = [];

  for (const c of entry.commitments) {
    if (c.delegated) continue;
    const ownerLower = c.owner.trim().toLowerCase();
    if (!ownerLower || ownerLower === 'you' || ownerLower === 'me' || ownerLower === state.settings.ownerName.toLowerCase()) {
      continue;
    }

    const matchedTeam = (state.teamDirectory || []).find(
      (t) =>
        t.name.toLowerCase().includes(ownerLower) ||
        ownerLower.includes(t.name.toLowerCase()) ||
        t.role.toLowerCase().includes(ownerLower) ||
        (t.skills || []).some((s) => ownerLower.includes(s.toLowerCase()) || c.task.toLowerCase().includes(s.toLowerCase()))
    );
    const matchedChat = state.chats.find(
      (ch) =>
        ch.permission !== 'blocked' &&
        !ch.archived &&
        !ch.isGroup &&
        ch.name.toLowerCase().includes(ownerLower)
    );
    const matchedSaved = (state.contacts || []).find((ct) =>
      ct.name.toLowerCase().includes(ownerLower)
    );
    const phone = (matchedTeam?.phone || matchedChat?.phone || matchedSaved?.phone || '').replace(/\D/g, '');
    const targetName = matchedTeam?.name || matchedChat?.name || matchedSaved?.name || c.owner;

    if (!phone || phone.length < 10) {
      unmatched.push(`${c.owner}: ${c.task}`);
      continue;
    }

    const msgText = `Hi ${targetName.split(/\s+/)[0]}, following up from "${entry.title}": could you please take care of "${c.task}"${c.deadline && c.deadline !== 'TBD' ? ` by ${c.deadline}` : ''}? Let me know once started!`;

    const draft: ApprovalDraft = {
      id: `deleg-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      channel: 'whatsapp',
      targetPhone: phone.length === 10 ? `91${phone}` : phone,
      targetName,
      message: msgText,
      reason: `Team delegation from meeting "${entry.title}"`,
      source: 'mission',
      status: 'pending',
      createdAt: now,
    };
    state.approvals.unshift(draft);
    drafts.push(draft);

    const mission: ClawMission = {
      id: `mission-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: `${targetName}: ${c.task.slice(0, 44)}`,
      goal: c.task,
      targetName,
      targetPhone: draft.targetPhone,
      deadlineIst: c.deadline || 'In 48 hours IST',
      endDateIso: new Date(Date.now() + 7 * 86400_000).toISOString(),
      status: 'active',
      requireApproval: true,
      checkInIntervalHours: 24,
      nudgeCount: 0,
      log: [{ time: now, note: `Auto-created from meeting "${entry.title}".` }],
      createdAt: now,
    };
    state.missions.unshift(mission);
    missions.push(mission);

    c.delegated = true;
    c.missionId = mission.id;
  }

  return { drafts, missions, unmatched };
}
