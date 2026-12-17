import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, listAllTenantIds, saveWorkspace } from '@/lib/store';
import { sanitizeUserId } from '@/lib/tenants';
import { dispatchWhatsAppSend, runQuantumClawAgent } from '@/lib/agent-brain';
import {
  formatPerisclawDraftCard,
  isMetaCloudConfigured,
  sendMetaCloudProactive,
} from '@/lib/meta-cloud-wa';
import {
  fetchUnreadImportantEmails,
  listUpcomingMeetingsSoon,
} from '@/lib/google-workspace';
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

    // 2. Smart Escalating Missions (auto-archive past endDate, escalate after 2+ unanswered nudges)
    for (const mission of state.missions || []) {
      if (mission.status !== 'active' && mission.status !== 'waiting_reply') continue;
      if (mission.endDateIso && nowMs > Date.parse(mission.endDateIso)) {
        mission.status = 'archived';
        mission.log = mission.log || [];
        mission.log.push({ time: nowIso, note: 'Mission reached end date and was auto-archived.' });
        mutated = true;
        continue;
      }

      const targetPhone = (mission.targetPhone || '').replace(/[^\d]/g, '');
      if (!targetPhone) continue;

      const nudges = mission.nudgeCount || 0;
      const baseHours = Math.max(1, Number(mission.checkInIntervalHours || 24));
      const spacingHours = nudges === 0 ? baseHours : nudges === 1 ? baseHours * 1.5 : baseHours * 2;
      const intervalMs = spacingHours * 60 * 60 * 1000;
      const nextDueMs = mission.nextCheckAt
        ? Date.parse(mission.nextCheckAt)
        : mission.lastActionAt
          ? Date.parse(mission.lastActionAt) + intervalMs
          : nowMs;

      if (Number.isNaN(nextDueMs) || nowMs < nextDueMs) continue;

      if (nudges >= 2) {
        mission.status = 'escalated';
        mission.lastActionAt = nowIso;
        mission.log = mission.log || [];
        mission.log.push({ time: nowIso, note: 'Escalated to owner after 2 unanswered nudges.' });
        await sendMetaCloudProactive(
          ownerPhone,
          `⚠️ *Mission Escalation — ${mission.title}*\n*${mission.targetName}* hasn't replied after ${nudges} follow-ups.\n\nWant me to try another angle, message someone else, or mark this mission done?`
        ).catch(() => {});
        actions.push(`${userId}:mission_escalated:${mission.title}`);
        mutated = true;
        continue;
      }

      const draftText = `Hi ${mission.targetName || 'there'}, quick follow-up regarding "${mission.title}". Could you please share an update?`;
      const draft: ApprovalDraft = {
        id: `mission-${mission.id}-${Date.now()}`,
        channel: 'whatsapp',
        targetPhone,
        targetName: mission.targetName || targetPhone,
        message: draftText,
        reason: `Mission nudge #${nudges + 1}: ${mission.title} (${mission.goal})`,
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
      mission.nudgeCount = nudges + 1;
      mission.lastActionAt = nowIso;
      mission.nextCheckAt = new Date(nowMs + intervalMs).toISOString();
      mission.log = mission.log || [];
      mission.log.push({ time: nowIso, note: `Staged nudge #${mission.nudgeCount} draft and sent to owner via Qone.` });
      mutated = true;
    }

    // 2b. Fire any due one-off OR repeating Reminders & Scheduled WhatsApp Messages
    for (const rem of state.reminders || []) {
      if (rem.status !== 'scheduled') continue;
      const dueMs = Date.parse(rem.dueAtIso || '');
      if (Number.isNaN(dueMs) || nowMs < dueMs) continue;

      if (rem.kind === 'self_reminder') {
        const repeatNote = rem.repeatMinutes
          ? `\n_(Repeating every ${rem.repeatMinutes} min — reply *stop reminder* when done)_`
          : '';
        const text = `🔔 *Qone Reminder* (${rem.dueLabelIst || ist.timeStr + ' IST'})\n\n${rem.message}${repeatNote}`;
        const sent = await sendMetaCloudProactive(ownerPhone, text).catch(() => ({ ok: false }));
        if (sent.ok) {
          if (rem.repeatMinutes && rem.repeatMinutes >= 5) {
            rem.dueAtIso = new Date(nowMs + rem.repeatMinutes * 60_000).toISOString();
            rem.sentAt = nowIso;
          } else {
            rem.status = 'sent';
            rem.sentAt = nowIso;
          }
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

    // 2c. Pre-Call Google Meet Briefings (15-20 min before upcoming Calendar meetings)
    if (state.settings.googleOAuth?.accessToken) {
      const soon = await listUpcomingMeetingsSoon(state, 18).catch(() => ({ ok: false, events: [] }));
      if (soon.ok && soon.events && soon.events.length > 0) {
        if (!Array.isArray(state.briefedCalendarEventIds)) state.briefedCalendarEventIds = [];
        for (const ev of soon.events) {
          if (state.briefedCalendarEventIds.includes(ev.id)) continue;
          state.briefedCalendarEventIds.push(ev.id);
          if (state.briefedCalendarEventIds.length > 50) {
            state.briefedCalendarEventIds = state.briefedCalendarEventIds.slice(-50);
          }
          const lines = [
            `📅 *Pre-Call Brief (Starting Soon):* *${ev.summary}*`,
            ev.attendees && ev.attendees.length > 0 ? `• Attendees: ${ev.attendees.join(', ')}` : '',
            ev.meetLink ? `• Google Meet: ${ev.meetLink}` : '',
          ].filter(Boolean);
          await sendMetaCloudProactive(ownerPhone, lines.join('\n')).catch(() => {});
          actions.push(`${userId}:precall_brief:${ev.id}`);
          mutated = true;
        }
      }

      // 2d. 15-Minute Gmail Intake into /today Matters (skips promotions/social/spam)
      const lastIntakeMs = state.lastGmailIntakeAt ? Date.parse(state.lastGmailIntakeAt) : 0;
      if (nowMs - lastIntakeMs >= 15 * 60_000) {
        state.lastGmailIntakeAt = nowIso;
        mutated = true;
        const gmailRes = await fetchUnreadImportantEmails(state, 4).catch(() => ({
          ok: false,
          messages: [],
        }));
        if (gmailRes.ok && gmailRes.messages && gmailRes.messages.length > 0) {
          if (!Array.isArray(state.matters)) state.matters = [];
          for (const em of gmailRes.messages) {
            const matterId = `gmail-${em.id}`;
            if (state.matters.some((m) => m.id === matterId)) continue;
            state.matters.unshift({
              id: matterId,
              title: `Email: ${em.subject.slice(0, 52)}`,
              summary: `${em.from} — ${em.snippet.slice(0, 110)}`,
              chatId: matterId,
              chatName: `Gmail (${em.from.split('<')[0].trim().slice(0, 28)})`,
              bucket: 'needs_you',
              dueLabel: 'Email',
              updatedAt: nowIso,
            });
          }
          state.matters = state.matters.slice(0, 40);
        }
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
