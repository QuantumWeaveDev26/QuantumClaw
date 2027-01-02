import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';
import { isPaymentOrOtpScreen, resolveAndroidApp } from '@/lib/phone-autopilot';
import { isMetaCloudConfigured, sendMetaCloudProactive } from '@/lib/meta-cloud-wa';
import { dispatchWhatsAppSend, normalizeWhatsAppPhone } from '@/lib/agent-tools';
import { redactSecrets } from '@/lib/secret-guard';
import { ClawWorkspace, PhoneUiNode, UserLocationSnapshot } from '@/lib/types';

export const dynamic = 'force-dynamic';

type PhoneAgentAction =
  | 'click'
  | 'tap'
  | 'type'
  | 'scroll'
  | 'back'
  | 'wait'
  | 'done'
  | 'await_user_payment'
  | 'fail';

interface PhoneAgentDecision {
  action: PhoneAgentAction;
  nodeIndex?: number;
  x?: number;
  y?: number;
  text?: string;
  direction?: 'down' | 'up';
  reason: string;
  summary?: string;
}

const VALID_ACTIONS = new Set<PhoneAgentAction>([
  'click',
  'tap',
  'type',
  'scroll',
  'back',
  'wait',
  'done',
  'await_user_payment',
  'fail',
]);

const TARGET_NODE_PAYMENT_REGEX =
  /\b(pay\s*now|confirm\s+and\s+pay|place\s+order|proceed\s+to\s+pay|pay\s*₹|pay\s*rs\.?|upi\s+pin|enter\s+otp|submit\s+otp|send\s+money|complete\s+payment|make\s+payment)\b/i;

function resolveOwnerPhone(state: ClawWorkspace): string {
  const primary = normalizeWhatsAppPhone(state.settings.ownerPhone || '');
  if (primary.length >= 10) return primary;
  const authOwner = (state.settings.authorizedPhones || []).find((a) => a.role === 'Owner');
  if (authOwner?.phone) {
    const fallback = normalizeWhatsAppPhone(authOwner.phone);
    if (fallback.length >= 10) return fallback;
  }
  return '';
}

async function notifyOwnerWhatsApp(
  state: ClawWorkspace,
  userId: string,
  text: string
): Promise<void> {
  const ownerPhone = resolveOwnerPhone(state);
  if (!ownerPhone) return;
  const safeText = redactSecrets(text).slice(0, 3500);

  if (isMetaCloudConfigured()) {
    const metaRes = await sendMetaCloudProactive(ownerPhone, safeText).catch(() => ({
      ok: false,
    }));
    if (metaRes.ok) return;
  }

  await dispatchWhatsAppSend(ownerPhone, safeText, userId).catch(() => ({ ok: false }));
}

function getNodeCenter(node?: PhoneUiNode): { x: number; y: number } | null {
  const b = node?.bounds;
  if (!b) return null;
  if (
    !Number.isFinite(b.left) ||
    !Number.isFinite(b.top) ||
    !Number.isFinite(b.right) ||
    !Number.isFinite(b.bottom)
  ) {
    return null;
  }
  return {
    x: Math.round((b.left + b.right) / 2),
    y: Math.round((b.top + b.bottom) / 2),
  };
}

function buildCompactUiDigest(nodes: PhoneUiNode[]): {
  digestLines: string[];
  nodeByIndex: Map<number, PhoneUiNode>;
} {
  const nodeByIndex = new Map<number, PhoneUiNode>();
  const prioritized: Array<{ idx: number; node: PhoneUiNode; score: number }> = [];

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (!node || typeof node !== 'object') continue;
    const idx = typeof node.index === 'number' && Number.isFinite(node.index) ? node.index : i;
    nodeByIndex.set(idx, node);

    const hasText = Boolean(node.text && node.text.trim());
    const hasDesc = Boolean(node.contentDesc && node.contentDesc.trim());
    const isInteractive = Boolean(node.clickable || node.editable || node.scrollable);
    if (!hasText && !hasDesc && !isInteractive) continue;

    let score = 0;
    if (node.editable) score += 4;
    if (node.clickable) score += 3;
    if (hasText) score += 2;
    if (hasDesc) score += 2;
    if (node.scrollable) score += 1;
    prioritized.push({ idx, node, score });
  }

  // Keep original visual order among the top 70 meaningful nodes
  const selected =
    prioritized.length <= 70
      ? prioritized
      : prioritized
          .slice()
          .sort((a, b) => b.score - a.score)
          .slice(0, 70)
          .sort((a, b) => a.idx - b.idx);

  const digestLines: string[] = [];
  for (const { idx, node } of selected) {
    const flags: string[] = [];
    if (node.clickable) flags.push('click');
    if (node.editable) flags.push('edit');
    if (node.scrollable) flags.push('scroll');

    const text = node.text
      ? redactSecrets(String(node.text)).replace(/\s+/g, ' ').trim().slice(0, 120)
      : '';
    const desc = node.contentDesc
      ? redactSecrets(String(node.contentDesc)).replace(/\s+/g, ' ').trim().slice(0, 100)
      : '';
    const rawId = node.viewId ? String(node.viewId).split('/').pop() || String(node.viewId) : '';
    const viewId = rawId ? redactSecrets(rawId).slice(0, 48) : '';
    const shortClass = node.className ? String(node.className).split('.').pop() || '' : '';
    const center = getNodeCenter(node);

    const parts: string[] = [`[${idx}]`];
    if (flags.length > 0) parts.push(`(${flags.join(',')})`);
    else if (shortClass) parts.push(`(${shortClass})`);
    if (text) parts.push(`"${text}"`);
    if (desc && desc !== text) parts.push(`desc="${desc}"`);
    if (viewId) parts.push(`id=${viewId}`);
    if (center) parts.push(`@${center.x},${center.y}`);

    digestLines.push(parts.join(' '));
  }

  return { digestLines, nodeByIndex };
}

function formatLocationContext(loc?: UserLocationSnapshot): string {
  if (!loc) return 'Unknown (no recent GPS snapshot)';
  const parts = [loc.address, loc.area, loc.city, loc.state, loc.postalCode].filter(Boolean);
  const label = parts.length > 0 ? parts.join(', ') : `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;
  return `${label} (lat=${loc.lat.toFixed(5)}, lng=${loc.lng.toFixed(5)}, updated=${loc.updatedAt})`;
}

async function askPhoneAgentLlm(params: {
  apiKey: string;
  goal: string;
  app: string;
  targetPackage: string;
  packageName: string;
  activityName?: string;
  stepCount: number;
  maxSteps: number;
  location?: UserLocationSnapshot;
  history: Array<{ step: number; action: string; detail: string; at: string }>;
  uiDigest: string[];
}): Promise<{ ok: boolean; decision?: PhoneAgentDecision; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  const systemPrompt = [
    'You are Qone On-Device Phone Autopilot, a fast Android Accessibility UI controller.',
    'Given the current foreground app UI tree, user GPS location, recent action history, and goal, return the SINGLE best next JSON action.',
    '',
    'STRICT SAFETY RULES:',
    '1. NEVER tap any Pay, Confirm & Pay, Place Order, Checkout & Pay, Send Money, UPI PIN, Card CVV, or OTP confirmation button.',
    '2. Whenever the screen is ready for checkout/payment/final booking confirmation OR asks for OTP/PIN, IMMEDIATELY return action="await_user_payment" with a concise summary of visible items, route/timing, and total fare/price so the user can review and tap Pay themselves.',
    '3. If the goal is a read/check/search task (e.g. checking a booking/PNR/order status/options) and the answer is clearly visible on screen, IMMEDIATELY return action="done" with a crisp, complete summary of the extracted details.',
    '4. Dismiss intrusive popups/ads/permission prompts ("Not now", "Skip", "Close", "Maybe later") when they block progress.',
    '5. Do NOT repeat the exact same failed action more than twice; try scrolling, going back, or returning action="fail" with a clear reason.',
    '',
    'OUTPUT ONLY VALID JSON with schema:',
    '{',
    '  "action": "click" | "tap" | "type" | "scroll" | "back" | "wait" | "done" | "await_user_payment" | "fail",',
    '  "nodeIndex": number (required when clicking/typing on a listed [index] node),',
    '  "x": number (optional screen X coordinate for tap),',
    '  "y": number (optional screen Y coordinate for tap),',
    '  "text": string (required when action is "type"),',
    '  "direction": "down" | "up" (required when action is "scroll"),',
    '  "reason": string (brief 1-line reason for this step),',
    '  "summary": string (required when action is "done", "await_user_payment", or "fail"; WhatsApp-ready plain text without markdown links)',
    '}',
  ].join('\n');

  const historyLines =
    params.history.length > 0
      ? params.history.map((h) => `Step ${h.step}: ${h.action} — ${h.detail}`).join('\n')
      : 'None yet (first step)';

  const userPrompt = [
    `GOAL: ${redactSecrets(params.goal)}`,
    `TARGET APP: ${params.app} (${params.targetPackage})`,
    `CURRENT SCREEN: package=${params.packageName || 'unknown'}${params.activityName ? ` activity=${params.activityName}` : ''}`,
    `PROGRESS: step ${params.stepCount} of ${params.maxSteps}`,
    `USER LOCATION: ${formatLocationContext(params.location)}`,
    '',
    'RECENT HISTORY:',
    historyLines,
    '',
    `UI NODES (${params.uiDigest.length} shown):`,
    params.uiDigest.length > 0 ? params.uiDigest.join('\n') : '(empty UI tree — app may still be loading)',
  ].join('\n');

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.1,
        max_tokens: 350,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => ({}))) as {
      choices?: Array<{ message?: { content?: string | null } }>;
      error?: { message?: string };
    };

    if (!res.ok) {
      return {
        ok: false,
        error: data.error?.message || `OpenAI HTTP ${res.status}`,
      };
    }

    const rawContent = data.choices?.[0]?.message?.content || '';
    const parsed = JSON.parse(rawContent) as Record<string, unknown>;
    const rawAction = String(parsed.action || 'wait').trim() as PhoneAgentAction;
    const action: PhoneAgentAction = VALID_ACTIONS.has(rawAction) ? rawAction : 'wait';

    const decision: PhoneAgentDecision = {
      action,
      reason: redactSecrets(String(parsed.reason || action)).slice(0, 220),
    };

    if (typeof parsed.nodeIndex === 'number' && Number.isFinite(parsed.nodeIndex)) {
      decision.nodeIndex = Math.trunc(parsed.nodeIndex);
    }
    if (typeof parsed.x === 'number' && Number.isFinite(parsed.x)) {
      decision.x = Math.round(parsed.x);
    }
    if (typeof parsed.y === 'number' && Number.isFinite(parsed.y)) {
      decision.y = Math.round(parsed.y);
    }
    if (typeof parsed.text === 'string' && parsed.text.length > 0) {
      decision.text = parsed.text.slice(0, 300);
    }
    if (parsed.direction === 'up' || parsed.direction === 'down') {
      decision.direction = parsed.direction;
    }
    if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
      decision.summary = redactSecrets(parsed.summary.trim()).slice(0, 1200);
    }

    return { ok: true, decision };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Phone agent LLM call failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const state = getWorkspace(userId);
    const body = (await req.json().catch(() => ({}))) as {
      jobId?: string;
      packageName?: string;
      activityName?: string;
      uiTree?: PhoneUiNode[];
    };

    const jobId = String(body.jobId || '').trim();
    if (!jobId) {
      return NextResponse.json({ ok: false, error: 'jobId is required.' }, { status: 400 });
    }

    const packageName = String(body.packageName || '').trim();
    const activityName =
      typeof body.activityName === 'string' && body.activityName.trim()
        ? body.activityName.trim()
        : undefined;
    const uiTree = Array.isArray(body.uiTree) ? body.uiTree : [];
    const nowIso = new Date().toISOString();

    const jobs = Array.isArray(state.phoneAutomationJobs) ? state.phoneAutomationJobs : [];
    const job = jobs.find((j) => j.id === jobId);

    if (
      !job ||
      job.status === 'cancelled' ||
      job.status === 'completed' ||
      job.status === 'failed'
    ) {
      return NextResponse.json({
        ok: true,
        decision: { action: 'stop', summary: 'Job already ended.' },
      });
    }

    if (job.status === 'awaiting_payment') {
      return NextResponse.json({
        ok: true,
        job,
        decision: {
          action: 'await_user_payment',
          summary:
            job.resultSummary ||
            'Paused before payment/OTP. Please review and confirm directly on your phone.',
        },
      });
    }

    const appLabel = resolveAndroidApp(job.app || job.targetPackage)?.name || job.app || 'App';

    if (job.status === 'queued') {
      job.status = 'running';
    }

    job.stepCount = (job.stepCount || 0) + 1;

    if (job.stepCount > job.maxSteps) {
      const failSummary = 'Reached max step limit without completing.';
      job.status = 'failed';
      job.error = 'Reached max step limit';
      job.resultSummary = failSummary;
      job.lastActionNote = failSummary;
      job.updatedAt = nowIso;
      if (!Array.isArray(job.history)) job.history = [];
      job.history.push({
        step: job.stepCount,
        action: 'fail',
        detail: failSummary,
        at: nowIso,
      });
      saveWorkspace(state, userId);

      await notifyOwnerWhatsApp(
        state,
        userId,
        `⚠️ *Qone Phone Autopilot (${appLabel})* stopped after ${job.maxSteps} steps without finishing "${redactSecrets(job.goal)}". Please check your phone screen.`
      );

      return NextResponse.json({
        ok: true,
        job,
        decision: { action: 'fail', summary: failSummary },
      });
    }

    // HARD SAFETY STOP BEFORE CALLING ANY LLM
    const safetyCheck = isPaymentOrOtpScreen(packageName, uiTree);
    if (safetyCheck.blocked) {
      const reason =
        safetyCheck.reason ||
        'Payment or OTP screen detected. Please review and confirm directly on your phone.';
      job.status = 'awaiting_payment';
      job.resultSummary = reason;
      job.lastActionNote = 'Paused before payment/OTP';
      job.updatedAt = nowIso;
      if (!Array.isArray(job.history)) job.history = [];
      job.history.push({
        step: job.stepCount,
        action: 'await_user_payment',
        detail: redactSecrets(reason).slice(0, 240),
        at: nowIso,
      });
      saveWorkspace(state, userId);

      await notifyOwnerWhatsApp(
        state,
        userId,
        `🛑 Qone Phone Autopilot paused on your screen before payment/OTP: ${reason} Tap Pay on your phone to confirm.`
      );

      return NextResponse.json({
        ok: true,
        job,
        decision: { action: 'await_user_payment', reason, summary: reason },
      });
    }

    const apiKey = (process.env.OPENAI_API_KEY || state.settings.openaiApiKey || '').trim();
    if (!apiKey) {
      const errMsg = 'OpenAI API key is not configured for Phone Autopilot.';
      job.status = 'failed';
      job.error = errMsg;
      job.resultSummary = errMsg;
      job.updatedAt = nowIso;
      saveWorkspace(state, userId);
      return NextResponse.json(
        { ok: false, error: errMsg, decision: { action: 'fail', summary: errMsg } },
        { status: 500 }
      );
    }

    const { digestLines, nodeByIndex } = buildCompactUiDigest(uiTree);
    const llmRes = await askPhoneAgentLlm({
      apiKey,
      goal: job.goal,
      app: job.app,
      targetPackage: job.targetPackage,
      packageName,
      activityName,
      stepCount: job.stepCount,
      maxSteps: job.maxSteps,
      location: state.lastKnownLocation,
      history: (job.history || []).slice(-8),
      uiDigest: digestLines,
    });

    if (!llmRes.ok || !llmRes.decision) {
      // Transient LLM glitch: tell phone to wait instead of aborting unless near maxSteps
      const errDetail = llmRes.error || 'Temporary LLM error';
      job.lastActionNote = `Retrying after error: ${errDetail}`.slice(0, 180);
      job.updatedAt = nowIso;
      if (!Array.isArray(job.history)) job.history = [];
      job.history.push({
        step: job.stepCount,
        action: 'wait',
        detail: errDetail.slice(0, 180),
        at: nowIso,
      });
      saveWorkspace(state, userId);
      return NextResponse.json({
        ok: true,
        job,
        decision: {
          action: 'wait',
          reason: 'Waiting briefly before retrying next screen analysis.',
        },
      });
    }

    const decision = llmRes.decision;

    // Enrich click/type with center coordinates from matching UI node AND guard against payment-button clicks
    if (
      (decision.action === 'click' || decision.action === 'type') &&
      typeof decision.nodeIndex === 'number'
    ) {
      const targetNode = nodeByIndex.get(decision.nodeIndex);
      if (targetNode) {
        const targetLabel = `${targetNode.text || ''} ${targetNode.contentDesc || ''} ${targetNode.viewId || ''}`;
        if (decision.action === 'click' && TARGET_NODE_PAYMENT_REGEX.test(targetLabel)) {
          const stopReason = `Hard safety stop: refused to tap payment/order button ("${redactSecrets(targetNode.text || targetNode.contentDesc || 'Pay').slice(0, 60)}"). Please tap it yourself on your phone.`;
          decision.action = 'await_user_payment';
          decision.reason = stopReason;
          decision.summary = stopReason;
          delete decision.nodeIndex;
        } else if (decision.x === undefined || decision.y === undefined) {
          const center = getNodeCenter(targetNode);
          if (center) {
            decision.x = center.x;
            decision.y = center.y;
          }
        }
      }
    }

    if (!Array.isArray(job.history)) job.history = [];
    job.history.push({
      step: job.stepCount,
      action: decision.action,
      detail: redactSecrets(
        decision.summary ||
          decision.reason ||
          (decision.text ? `type "${decision.text}"` : decision.action)
      ).slice(0, 240),
      at: nowIso,
    });
    if (job.history.length > 40) {
      job.history = job.history.slice(-40);
    }

    job.lastScreenSummary = digestLines.slice(0, 5).join(' | ').slice(0, 240);
    job.lastActionNote = redactSecrets(decision.reason || decision.action).slice(0, 180);
    job.updatedAt = nowIso;

    if (decision.action === 'done') {
      const finalSummary =
        decision.summary || decision.reason || `Completed "${redactSecrets(job.goal)}" in ${appLabel}.`;
      job.status = 'completed';
      job.resultSummary = finalSummary;
      saveWorkspace(state, userId);

      await notifyOwnerWhatsApp(
        state,
        userId,
        `✅ *Qone Phone Autopilot — ${appLabel}*\n${finalSummary}`
      );
    } else if (decision.action === 'await_user_payment') {
      const paySummary =
        decision.summary ||
        decision.reason ||
        `Ready on ${appLabel}. Please review and tap Pay on your phone.`;
      job.status = 'awaiting_payment';
      job.resultSummary = paySummary;
      saveWorkspace(state, userId);

      await notifyOwnerWhatsApp(
        state,
        userId,
        `🛑 Qone Phone Autopilot paused on your screen before payment/OTP: ${paySummary} Tap Pay on your phone to confirm.`
      );
    } else if (decision.action === 'fail') {
      const failSummary =
        decision.summary || decision.reason || `Could not complete "${redactSecrets(job.goal)}" in ${appLabel}.`;
      job.status = 'failed';
      job.error = failSummary;
      job.resultSummary = failSummary;
      saveWorkspace(state, userId);

      await notifyOwnerWhatsApp(
        state,
        userId,
        `⚠️ *Qone Phone Autopilot (${appLabel})* couldn't complete "${redactSecrets(job.goal)}":\n${failSummary}`
      );
    } else {
      saveWorkspace(state, userId);
    }

    return NextResponse.json({
      ok: true,
      job,
      decision,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to process phone agent step';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
