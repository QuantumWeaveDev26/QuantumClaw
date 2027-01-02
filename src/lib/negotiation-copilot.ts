import { ClawWorkspace } from './types';
import { lookupDirectoryContacts, readWhatsAppThread } from './wa-search';
import { buildOwnerWritingVoice } from './writing-voice';
import { redactSecrets } from './secret-guard';

export interface NegotiationOption {
  strategy: 'hold_firm' | 'value_swap' | 'urgency_close';
  label: string;
  rationale: string;
  draftMessage: string;
}

export interface NegotiationOptionsResult {
  ok: boolean;
  targetName: string;
  targetPhone: string;
  threadContextSummary: string;
  options: NegotiationOption[];
  error?: string;
}

function getRelevantWikiPricingContext(state: ClawWorkspace, targetName: string): string {
  const targetLower = targetName.toLowerCase();
  const matched = (state.wiki || []).filter((w) => {
    const cat = (w.category || '').toLowerCase();
    const hay = `${w.title} ${w.content} ${(w.tags || []).join(' ')}`.toLowerCase();
    return (
      cat === 'pricing' ||
      cat === 'sop' ||
      hay.includes('pricing') ||
      hay.includes('quote') ||
      hay.includes('package') ||
      hay.includes('terms') ||
      (targetLower.length >= 3 && hay.includes(targetLower))
    );
  });

  if (matched.length === 0) return '(No saved pricing/terms wiki entries.)';
  return matched
    .slice(0, 4)
    .map((w) => `- [${w.category}] ${w.title}: ${redactSecrets(w.content || '').slice(0, 320)}`)
    .join('\n');
}

function buildDeterministicNegotiationOptions(params: {
  targetName: string;
  objectionContext?: string;
  floorPriceHint?: string;
  lastInboundMsg: string;
  voiceGuide: string;
}): NegotiationOption[] {
  const firstName =
    params.targetName && !/^\+?[\d\s\-()]+$/.test(params.targetName)
      ? params.targetName.split(/\s+/)[0]
      : '';
  const greet = firstName ? `Hi ${firstName}, ` : 'Hi, ';
  const floorNote = params.floorPriceHint?.trim();
  const objectionLower = (params.objectionContext || params.lastInboundMsg || '').toLowerCase();
  const isBudgetObjection = /\b(price|expensive|high|budget|discount|cost|less|lower|cheaper|reduce)\b/.test(
    objectionLower
  );
  const isTimingObjection = /\b(later|next month|busy|think|delay|wait|time|hold)\b/.test(
    objectionLower
  );

  const holdFirmDraft = isBudgetObjection
    ? `${greet}totally understand wanting the numbers to make sense. The current quote${floorNote ? ` (starting at ${floorNote})` : ''} already includes end-to-end setup, execution, and support — cutting corners there usually costs more later. Happy to walk through the exact ROI breakdown on a quick 5-min call.`
    : `${greet}appreciate you sharing that openly. Given the deliverables and turnaround we've scoped in${floorNote ? ` at ${floorNote}` : ''}, this pricing is already lean and built for measurable results. Let me know if you want to review any specific line item together.`;

  const valueSwapDraft = isBudgetObjection
    ? `${greet}if we need to fit a tighter initial budget${floorNote ? ` around ${floorNote}` : ''}, I can't discount the full scope — but we can start with Phase 1 core deliverables first (or split payment 50/50) and unlock the rest once you see results. Would that work better?`
    : `${greet}instead of pushing this out completely, we can break it into a lighter Phase 1 kickoff${floorNote ? ` (${floorNote})` : ''} with minimal time needed from your team this week. Want me to send the trimmed Phase 1 scope?`;

  const urgencyCloseDraft = isTimingObjection
    ? `${greet}makes sense. We have one onboarding slot open this week before our schedule fills for the month — if we lock in by tomorrow evening, I can keep your current terms intact and prioritize your kickoff. Should I hold that slot for you?`
    : `${greet}to keep momentum and hit your target timeline, we can lock this in by tomorrow and kick off immediately${floorNote ? ` at ${floorNote}` : ''}. I'll also include priority onboarding at no extra cost if we confirm this week — shall I send over the confirmation?`;

  const casualLower = params.voiceGuide.toLowerCase().includes('casual capitalization');
  const styleText = (s: string) => (casualLower && s.length > 2 ? s[0].toLowerCase() + s.slice(1) : s);

  return [
    {
      strategy: 'hold_firm',
      label: 'Hold Firm on Value',
      rationale: 'Protects margin and authority by anchoring on deliverables and ROI instead of offering an unprompted discount.',
      draftMessage: redactSecrets(styleText(holdFirmDraft)),
    },
    {
      strategy: 'value_swap',
      label: 'Scope-for-Price Value Swap',
      rationale: 'Offers flexibility via a Phase 1 scope trim or milestone payment split while preserving your unit pricing.',
      draftMessage: redactSecrets(styleText(valueSwapDraft)),
    },
    {
      strategy: 'urgency_close',
      label: 'Warm Urgency Close',
      rationale: 'Creates a respectful decision window tied to onboarding capacity and a binary next step.',
      draftMessage: redactSecrets(styleText(urgencyCloseDraft)),
    },
  ];
}

function normalizeParsedOptions(
  rawOptions: unknown,
  fallback: NegotiationOption[]
): NegotiationOption[] {
  const requiredStrategies: NegotiationOption['strategy'][] = [
    'hold_firm',
    'value_swap',
    'urgency_close',
  ];

  const byStrategy = new Map<NegotiationOption['strategy'], NegotiationOption>();
  if (Array.isArray(rawOptions)) {
    for (const item of rawOptions) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const strat = String(obj.strategy || '').trim() as NegotiationOption['strategy'];
      if (!requiredStrategies.includes(strat)) continue;
      const label = String(obj.label || '').trim();
      const rationale = String(obj.rationale || '').trim();
      const draftMessage = redactSecrets(String(obj.draftMessage || '').trim());
      if (label && rationale && draftMessage.length >= 10) {
        byStrategy.set(strat, { strategy: strat, label, rationale, draftMessage });
      }
    }
  }

  return requiredStrategies.map(
    (strat) => byStrategy.get(strat) || fallback.find((f) => f.strategy === strat)!
  );
}

async function callOpenAiNegotiator(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
}): Promise<{ threadContextSummary?: string; options?: unknown } | null> {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify({
      model: params.model,
      temperature: 0.45,
      max_tokens: 900,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(25000),
  });

  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = (data.choices?.[0]?.message?.content || '').trim();
  if (!content) return null;

  try {
    return JSON.parse(content) as { threadContextSummary?: string; options?: unknown };
  } catch {
    return null;
  }
}

export async function generateNegotiationOptions(
  state: ClawWorkspace,
  params: {
    targetNameOrPhone: string;
    objectionContext?: string;
    floorPriceHint?: string;
  }
): Promise<NegotiationOptionsResult> {
  const rawTarget = String(params.targetNameOrPhone || '').trim();
  if (!rawTarget) {
    return {
      ok: false,
      targetName: '',
      targetPhone: '',
      threadContextSummary: '',
      options: [],
      error: 'Please provide a contact name or phone number to draft negotiation replies.',
    };
  }

  // 1. Read latest 25 messages of target chat + directory metadata
  const thread = readWhatsAppThread(state, {
    chatIdOrNameOrPhone: rawTarget,
    limit: 25,
  });
  const dir = lookupDirectoryContacts(state, rawTarget, 3);
  const contact = dir.contacts.find((c) => !c.isGroup) || dir.contacts[0];

  const targetName =
    thread.savedContactName || thread.chatName || contact?.name || rawTarget;
  const targetPhone = thread.phone || contact?.phone || '';

  const messages = thread.messages || [];
  const lastInbound = [...messages].reverse().find((m) => m.direction === 'inbound');
  const lastMsg = messages[messages.length - 1];

  const threadTranscript =
    messages.length > 0
      ? messages
          .map(
            (m) =>
              `[${m.timestampIst}] ${m.direction === 'outbound' ? state.settings.ownerName || 'Owner' : m.senderName}: ${redactSecrets(m.body).replace(/\s+/g, ' ').slice(0, 260)}`
          )
          .join('\n')
      : '(No prior WhatsApp messages found — drafting based on objection context and pricing wiki.)';

  const deterministicSummary =
    messages.length > 0
      ? `Read ${messages.length} recent messages with ${targetName}. Latest (${lastMsg?.timestampIst || 'recent'}): "${redactSecrets(lastMsg?.body || '').replace(/\s+/g, ' ').slice(0, 150)}"${params.objectionContext ? ` | Objection: ${params.objectionContext}` : ''}`
      : `No prior thread synced for ${targetName}.${params.objectionContext ? ` Objection context: ${params.objectionContext}` : ''}`;

  const voiceGuide = buildOwnerWritingVoice(state);
  const wikiPricing = getRelevantWikiPricingContext(state, targetName);
  const hardRules = (state.settings.hardRules || []).join('; ');

  const fallbackOptions = buildDeterministicNegotiationOptions({
    targetName,
    objectionContext: params.objectionContext,
    floorPriceHint: params.floorPriceHint,
    lastInboundMsg: lastInbound?.body || '',
    voiceGuide,
  });

  const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
  if (!apiKey) {
    return {
      ok: true,
      targetName,
      targetPhone,
      threadContextSummary: redactSecrets(deterministicSummary),
      options: fallbackOptions,
    };
  }

  const systemPrompt = [
    `You are an elite B2B & founder Shadow Negotiator crafting WhatsApp replies in ${state.settings.ownerName || 'the owner'}'s exact voice.`,
    `OWNER WRITING VOICE: ${voiceGuide}`,
    hardRules ? `HARD RULES (NEVER VIOLATE): ${hardRules}` : '',
    `Craft 3 distinct, natural, human, second-person tactical WhatsApp replies addressing the recipient directly:`,
    `1. strategy: "hold_firm" — Defend value, ROI, and quality without discounting.`,
    `2. strategy: "value_swap" — Trade scope, payment split, or phased kickoff instead of cutting rates for free.`,
    `3. strategy: "urgency_close" — Create warm, respectful urgency (slot/timeline/priority bonus) with a clear next-step question.`,
    `RULES:`,
    `- Every draftMessage must read like a real WhatsApp text (2-4 crisp sentences max, zero corporate jargon, zero markdown, no placeholders like [Name]).`,
    `- Respect floorPriceHint strictly if provided — never quote below it.`,
    `- Return strict JSON with schema: { "threadContextSummary": string, "options": [ { "strategy": "hold_firm"|"value_swap"|"urgency_close", "label": string, "rationale": string, "draftMessage": string } ] }.`,
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = [
    `TARGET CONTACT: ${targetName}${targetPhone ? ` (+${targetPhone})` : ''}`,
    params.objectionContext ? `OBJECTION / CONTEXT: ${params.objectionContext}` : '',
    params.floorPriceHint ? `FLOOR PRICE / BOUNDARY: ${params.floorPriceHint}` : '',
    `RELEVANT PRICING & TERMS WIKI:\n${wikiPricing}`,
    `LATEST WHATSAPP THREAD (up to 25 msgs):\n${threadTranscript}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const primaryModel = (process.env.OPENAI_AGENT_MODEL || state.settings.agentModel || 'gpt-4o').trim();
  const modelsToTry = primaryModel === 'gpt-4o-mini' ? ['gpt-4o-mini'] : [primaryModel, 'gpt-4o-mini'];

  for (const model of modelsToTry) {
    try {
      const parsed = await callOpenAiNegotiator({ apiKey, model, systemPrompt, userPrompt });
      if (parsed && Array.isArray(parsed.options) && parsed.options.length > 0) {
        return {
          ok: true,
          targetName,
          targetPhone,
          threadContextSummary: redactSecrets(
            String(parsed.threadContextSummary || '').trim() || deterministicSummary
          ),
          options: normalizeParsedOptions(parsed.options, fallbackOptions),
        };
      }
    } catch {
      // Try next fallback model or deterministic fallback
    }
  }

  return {
    ok: true,
    targetName,
    targetPhone,
    threadContextSummary: redactSecrets(deterministicSummary),
    options: fallbackOptions,
  };
}
