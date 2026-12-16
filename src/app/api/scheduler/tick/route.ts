import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, listAllTenantIds, saveWorkspace } from '@/lib/store';
import { sanitizeUserId } from '@/lib/tenants';
import { dispatchWhatsAppSend, runQuantumClawAgent } from '@/lib/agent-brain';
import {
  formatPerisclawDraftCard,
  isMetaCloudConfigured,
  sendMetaCloudProactive,
} from '@/lib/meta-cloud-wa';
import { ApprovalDraft } from '@/lib/types';

export const dynamic = 'force-dynamic';

function getIstClock() {
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD
  const timeStr = now.toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }); // HH:MM
  const day = now.toLocaleDateString('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }) as
    | 'Mon'
    | 'Tue'
    | 'Wed'
    | 'Thu'
    | 'Fri'
    | 'Sat'
    | 'Sun';
  return { dateStr, timeStr, day };
}

export async function POST(req: NextRequest) {
  const forceBriefing = req.nextUrl.searchParams.get('forceBriefing') === '1';
  const automationIdParam = req.nextUrl.searchParams.get('automationId') || '';
  const singleUserIdParam = req.nextUrl.searchParams.get('userId') || req.headers.get('x-qone-user-id') || '';

  if (!isMetaCloudConfigured()) {
    return NextResponse.json({
      ok: true,
      skipped: true,
      reason: 'Meta Cloud API not configured',
    });
  }

  const tenantIds = singleUserIdParam ? [sanitizeUserId(singleUserIdParam)] : listAllTenantIds();
  const ist = getIstClock();
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const allActions: string[] = [];

  for (const userId of tenantIds) {
    const state = getWorkspace(userId);
    const ownerPhone = (state.settings.ownerPhone || '').replace(/[^\d]/g, '');
    if (!ownerPhone) continue;

    let mutated = false;
    const actions: string[] = [];

    // 1. Run scheduled (or forced) Automations & Briefings via Qone (+91 91879 51540)
    for (const auto of state.automations || []) {
      const isForcedTarget =
        forceBriefing &&
        (automationIdParam
          ? auto.id === automationIdParam
          : auto.type === 'morning_briefing' || state.automations[0]?.id === auto.id);

      const isScheduledDue =
        auto.active &&
        auto.lastRunDateIst !== ist.dateStr &&
        (!Array.isArray(auto.days) || auto.days.length === 0 || auto.days.includes(ist.day)) &&
        auto.scheduleTimeIst === ist.timeStr;

      if (!isForcedTarget && !isScheduledDue) continue;

      const agentRes = await runQuantumClawAgent({
        state,
        userId,
        prompt: auto.prompt || 'morning briefing',
        senderName: state.settings.ownerName,
        senderPhone: ownerPhone,
        source: 'automation',
      });

      const targets =
        Array.isArray(auto.targetPhones) && auto.targetPhones.length > 0
          ? auto.targetPhones
          : [ownerPhone];

      for (const rawTarget of targets) {
        const targetPhone = String(rawTarget || '').replace(/[^\d]/g, '');
        if (!targetPhone) continue;
        const sent = await sendMetaCloudProactive(targetPhone, agentRes.reply).catch(() => ({
          ok: false,
        }));
        if (sent.ok) {
          actions.push(`${userId}:briefing:${auto.name}->${targetPhone}`);
        }
      }

      auto.lastRunDateIst = ist.dateStr;
      mutated = true;
      if (forceBriefing) break;
    }

    // 2. Check due Missions and stage Draft Cards -> push ONLY to tenant owner via Qone (+91 91879 51540)
    for (const mission of state.missions || []) {
      if (mission.status !== 'active' && mission.status !== 'waiting_reply') continue;
      const targetPhone = (mission.targetPhone || '').replace(/[^\d]/g, '');
      if (!targetPhone) continue;

      const intervalMs = Math.max(1, Number(mission.checkInIntervalHours || 24)) * 60 * 60 * 1000;
      const nextDueMs = mission.nextCheckAt
        ? Date.parse(mission.nextCheckAt)
        : mission.lastActionAt
          ? Date.parse(mission.lastActionAt) + intervalMs
          : nowMs;

      if (Number.isNaN(nextDueMs) || nowMs < nextDueMs) continue;

      const draftText = `Hi ${mission.targetName || 'there'}, quick follow-up regarding "${mission.title}". Could you please share an update?`;
      const draft: ApprovalDraft = {
        id: `mission-${mission.id}-${Date.now()}`,
        channel: 'whatsapp',
        targetPhone,
        targetName: mission.targetName || targetPhone,
        message: draftText,
        reason: `Mission due: ${mission.title} (${mission.goal})`,
        source: 'mission',
        status: 'pending',
        createdAt: nowIso,
      };

      const sent = await sendMetaCloudProactive(ownerPhone, formatPerisclawDraftCard(draft)).catch(() => ({
        ok: false,
        messageId: undefined,
      }));
      if (sent.ok) {
        draft.metaMessageId = sent.messageId;
        draft.notifiedAt = nowIso;
        actions.push(`${userId}:mission_draft:${mission.title}`);
      }

      state.approvals.unshift(draft);
      mission.lastActionAt = nowIso;
      mission.nextCheckAt = new Date(nowMs + intervalMs).toISOString();
      mission.log = mission.log || [];
      mission.log.push({ time: nowIso, note: 'Staged follow-up draft and sent to owner via Qone.' });
      mutated = true;
    }

    // 2b. Fire any due one-off Reminders & Scheduled WhatsApp Messages
    for (const rem of state.reminders || []) {
      if (rem.status !== 'scheduled') continue;
      const dueMs = Date.parse(rem.dueAtIso || '');
      if (Number.isNaN(dueMs) || nowMs < dueMs) continue;

      if (rem.kind === 'self_reminder') {
        const text = `🔔 *Qone Reminder* (${rem.dueLabelIst || ist.timeStr + ' IST'})\n\n${rem.message}`;
        const sent = await sendMetaCloudProactive(ownerPhone, text).catch(() => ({ ok: false }));
        if (sent.ok) {
          rem.status = 'sent';
          rem.sentAt = nowIso;
          actions.push(`${userId}:reminder:${rem.id}`);
          mutated = true;
        }
      } else if (rem.kind === 'scheduled_whatsapp' && rem.targetPhone) {
        const sendRes = await dispatchWhatsAppSend(rem.targetPhone, rem.message, userId);
        rem.sentAt = nowIso;
        if (sendRes.ok) {
          rem.status = 'sent';
          await sendMetaCloudProactive(
            ownerPhone,
            `✅ *Scheduled WhatsApp Sent* to *${rem.targetName || rem.targetPhone}* (+${rem.targetPhone}):\n"${rem.message}"`
          ).catch(() => {});
          actions.push(`${userId}:scheduled_wa:${rem.targetPhone}`);
        } else {
          rem.error = sendRes.error;
          await sendMetaCloudProactive(
            ownerPhone,
            `⚠️ *Scheduled WhatsApp Failed* for *${rem.targetName || rem.targetPhone}*: ${sendRes.error}`
          ).catch(() => {});
        }
        mutated = true;
      }
    }

    // 3. Push any unnotified pending approval drafts to tenant owner via Qone (+91 91879 51540)
    const unnotified = (state.approvals || []).filter((a) => a.status === 'pending' && !a.notifiedAt).slice(0, 2);
    for (const draft of unnotified) {
      const sent = await sendMetaCloudProactive(ownerPhone, formatPerisclawDraftCard(draft)).catch(() => ({
        ok: false,
        messageId: undefined,
      }));
      if (sent.ok) {
        draft.metaMessageId = sent.messageId;
        draft.notifiedAt = nowIso;
        actions.push(`${userId}:draft_alert:${draft.targetName}`);
        mutated = true;
      }
    }

    if (mutated) {
      saveWorkspace(state, userId);
    }
    allActions.push(...actions);
  }

  return NextResponse.json({
    ok: true,
    ist,
    tenantsChecked: tenantIds.length,
    actions: allActions,
  });
}
