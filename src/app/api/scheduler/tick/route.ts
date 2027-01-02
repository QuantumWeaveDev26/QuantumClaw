import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, listAllTenantIds, saveWorkspace } from '@/lib/store';
import { sanitizeUserId } from '@/lib/tenants';
import { dispatchWhatsAppSend, runQuantumClawAgent } from '@/lib/agent-brain';
import { deactivateFocusShield } from '@/lib/agent-tools';
import { buildPersonDossier } from '@/lib/person-dossier';
import { generatePerisclawBriefing, generateSmartHourlyPulse } from '@/lib/proactive-briefing';
import {
  buildApproachingDeadlineNudges,
  syncCrossDayCommitments,
} from '@/lib/commitment-tracker';
import {
  formatPerisclawDraftCard,
  isMetaCloudConfigured,
  sendMetaCloudProactive,
} from '@/lib/meta-cloud-wa';
import {
  fetchRecentGoogleMeetTranscripts,
  fetchUnreadImportantEmails,
  listGoogleContacts,
  listUpcomingMeetingsSoon,
} from '@/lib/google-workspace';
import { formatPostMeetingActionCard, ingestMeetingContext } from '@/lib/meeting-context';
import { ApprovalDraft } from '@/lib/types';

const WORKER_BASE = (process.env.WA_WORKER_URL || 'http://127.0.0.1:3011').replace(/\/+$/, '');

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

async function deliverProactiveToOwner(
  ownerPhone: string,
  text: string,
  userId: string
): Promise<{ ok: boolean; messageId?: string; via?: 'meta' | 'baileys'; error?: string }> {
  if (isMetaCloudConfigured()) {
    const metaRes = await sendMetaCloudProactive(ownerPhone, text).catch((err) => ({
      ok: false,
      messageId: undefined,
      error: err instanceof Error ? err.message : 'Meta Cloud error',
    }));
    if (metaRes.ok) {
      return { ok: true, messageId: metaRes.messageId, via: 'meta' };
    }
  }
  // Automatic Baileys self-chat fallback so morning briefs, reminders & alerts NEVER silently drop outside Meta's 24h window!
  const bRes = await dispatchWhatsAppSend(ownerPhone, text, userId).catch((err) => ({
    ok: false,
    error: err instanceof Error ? err.message : 'Baileys fallback error',
  }));
  if (bRes.ok) {
    return { ok: true, via: 'baileys' };
  }
  return { ok: false, error: bRes.error || 'Proactive delivery failed' };
}

function parseHmToMinutes(hm?: string): number | null {
  const m = String(hm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function extractMeetingPersonQuery(
  ev: { summary?: string; attendees?: string[] },
  ownerEmail?: string,
  ownerName?: string
): string | null {
  const ownerEmailLower = (ownerEmail || '').trim().toLowerCase();
  const ownerNameLower = (ownerName || '').trim().toLowerCase();
  const ownerFirstLower = ownerNameLower.split(/\s+/)[0] || '';

  for (const att of ev.attendees || []) {
    const clean = String(att || '').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (ownerEmailLower && lower === ownerEmailLower) continue;
    if (ownerNameLower && lower === ownerNameLower) continue;
    if (ownerFirstLower && ownerFirstLower.length >= 3 && lower === ownerFirstLower) continue;
    return clean;
  }

  const summary = String(ev.summary || '').trim();
  const withMatch = summary.match(
    /\b(?:with|call\s+with|sync\s+with|1:1\s+with|meeting\s+with|demo\s+with|x|<>|\/|\-)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/
  );
  if (withMatch?.[1]) {
    const candidate = withMatch[1].trim();
    if (candidate.toLowerCase() !== ownerNameLower && candidate.toLowerCase() !== ownerFirstLower) {
      return candidate;
    }
  }
  return null;
}

export async function POST(req: NextRequest) {
  const forceBriefing = req.nextUrl.searchParams.get('forceBriefing') === '1';
  const forcePulse = req.nextUrl.searchParams.get('forcePulse') === '1';
  const briefingKindParam = req.nextUrl.searchParams.get('kind') as 'morning' | 'evening' | 'weekly' | null;
  const automationIdParam = req.nextUrl.searchParams.get('automationId') || '';
  const singleUserIdParam = req.nextUrl.searchParams.get('userId') || req.headers.get('x-qone-user-id') || '';

  const tenantIds = singleUserIdParam ? [sanitizeUserId(singleUserIdParam)] : listAllTenantIds();
  const ist = getIstClock();
  const nowMinutesIst = parseHmToMinutes(ist.timeStr) ?? 0;
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const allActions: string[] = [];

  for (const userId of tenantIds) {
    const state = getWorkspace(userId);
    const ownerPhone = (state.settings.ownerPhone || '').replace(/[^\d]/g, '');
    if (!ownerPhone) continue;

    let mutated = false;
    const actions: string[] = [];

    // 0a. 48-Hour Stale Automation Draft Auto-Expiry (prevents approval queue bloat!)
    const staleThresholdMs = 48 * 3_600_000;
    let expiredDraftsCount = 0;
    for (const draft of state.approvals || []) {
      if (draft.status !== 'pending' || draft.source !== 'automation') continue;
      const createdMs = Date.parse(draft.createdAt || '');
      if (!Number.isNaN(createdMs) && nowMs - createdMs >= staleThresholdMs) {
        draft.status = 'rejected';
        draft.resolvedAt = nowIso;
        draft.error = 'Auto-expired after 48h without approval';
        expiredDraftsCount++;
      }
    }
    if (expiredDraftsCount > 0) {
      actions.push(`${userId}:stale_drafts_expired:${expiredDraftsCount}`);
      mutated = true;
    }

    // 0b. Focus Shield Auto-Expiry & Post-Focus Catch-Up Delivery
    if (
      state.focusShield?.active &&
      !Number.isNaN(Date.parse(state.focusShield.endsAt || '')) &&
      Date.parse(state.focusShield.endsAt) <= nowMs
    ) {
      const { heldMessages, catchUpSummary } = deactivateFocusShield(state);
      const sent = await deliverProactiveToOwner(ownerPhone, catchUpSummary, userId).catch(() => ({
        ok: false,
        via: undefined,
      }));
      if (sent.ok) {
        if (!Array.isArray(state.agentHistory)) state.agentHistory = [];
        state.agentHistory.push({
          role: 'assistant',
          text: catchUpSummary.slice(0, 2200),
          time: nowIso,
        });
        if (state.agentHistory.length > 30) state.agentHistory = state.agentHistory.slice(-30);
      }
      actions.push(`${userId}:focus_shield_expired:${heldMessages.length}held`);
      mutated = true;
    }

    // 1. Run scheduled (or forced) Automations & Perisclaw Briefings with a resilient 45-min catch-up window
    //    (NEVER misses 08:00 AM or 20:00 PM due to timer drift or container restarts!)
    for (const auto of state.automations || []) {
      const isForcedTarget =
        forceBriefing &&
        (automationIdParam
          ? auto.id === automationIdParam
          : auto.type === 'morning_briefing' || state.automations[0]?.id === auto.id);

      const schedMin = parseHmToMinutes(auto.scheduleTimeIst);
      const isWithinWindow =
        schedMin !== null && nowMinutesIst >= schedMin && nowMinutesIst <= schedMin + 45;

      const isScheduledDue =
        auto.active &&
        auto.lastRunDateIst !== ist.dateStr &&
        (!Array.isArray(auto.days) || auto.days.length === 0 || auto.days.includes(ist.day)) &&
        isWithinWindow;

      if (!isForcedTarget && !isScheduledDue) continue;

      let replyText = '';
      if (auto.type === 'morning_briefing' || auto.type === 'commitment_digest') {
        const lowerName = (auto.name || '').toLowerCase();
        const kind: 'morning' | 'evening' | 'weekly' =
          briefingKindParam ||
          (auto.type === 'morning_briefing' || lowerName.includes('morning')
            ? 'morning'
            : lowerName.includes('week')
              ? 'weekly'
              : 'evening');
        const brief = await generatePerisclawBriefing({ state, userId, kind });
        replyText = brief.text;
      } else {
        const agentRes = await runQuantumClawAgent({
          state,
          userId,
          prompt: auto.prompt || 'morning briefing',
          senderName: state.settings.ownerName,
          senderPhone: ownerPhone,
          source: 'automation',
        });
        replyText = agentRes.reply;
      }

      const targets =
        Array.isArray(auto.targetPhones) && auto.targetPhones.length > 0
          ? auto.targetPhones
          : [ownerPhone];

      let anyDelivered = false;
      for (const rawTarget of targets) {
        const targetPhone = String(rawTarget || '').replace(/[^\d]/g, '');
        if (!targetPhone || !replyText) continue;
        const sent = await deliverProactiveToOwner(targetPhone, replyText, userId);
        if (sent.ok) {
          anyDelivered = true;
          actions.push(`${userId}:briefing:${auto.name}->${targetPhone}(${sent.via})`);
        }
      }

      if (anyDelivered) {
        auto.lastRunDateIst = ist.dateStr;
        if (!Array.isArray(state.agentHistory)) state.agentHistory = [];
        state.agentHistory.push({
          role: 'assistant',
          text: replyText.slice(0, 2200),
          time: nowIso,
        });
        if (state.agentHistory.length > 30) state.agentHistory = state.agentHistory.slice(-30);
        mutated = true;
      }
      if (forceBriefing) break;
    }

    // 1b. Perisclaw-Style Smart Daytime Hourly Pulse (09:30–19:30 IST, silent if nothing new!)
    const pulseEnabled = state.settings.hourlyPulseEnabled !== false;
    const pulseIntervalMin = Math.max(30, Math.min(240, Number(state.settings.hourlyPulseIntervalMinutes) || 60));
    const isWorkingHoursIst = nowMinutesIst >= 9 * 60 + 30 && nowMinutesIst <= 19 * 60 + 30;
    const lastPulseMs = state.lastHourlyPulseAt ? Date.parse(state.lastHourlyPulseAt) : 0;
    const isPulseDue =
      forcePulse || (pulseEnabled && isWorkingHoursIst && nowMs - lastPulseMs >= pulseIntervalMin * 60_000);

    if (isPulseDue) {
      state.lastHourlyPulseAt = nowIso;
      mutated = true;
      const pulse = await generateSmartHourlyPulse({ state, userId, force: forcePulse });
      if (pulse.shouldSend && pulse.text) {
        const sent = await deliverProactiveToOwner(ownerPhone, pulse.text, userId);
        if (sent.ok) {
          if (pulse.stagedDraft) {
            pulse.stagedDraft.metaMessageId = sent.messageId;
            pulse.stagedDraft.notifiedAt = nowIso;
          }
          if (!Array.isArray(state.agentHistory)) state.agentHistory = [];
          state.agentHistory.push({
            role: 'assistant',
            text: pulse.text.slice(0, 2200),
            time: nowIso,
          });
          if (state.agentHistory.length > 30) state.agentHistory = state.agentHistory.slice(-30);
          actions.push(`${userId}:hourly_pulse:${pulse.notifiedCount}items(${sent.via})`);
        }
      }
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
        await deliverProactiveToOwner(
          ownerPhone,
          `⚠️ *Mission Escalation — ${mission.title}*\n*${mission.targetName}* hasn't replied after ${nudges} follow-ups.\n\nWant me to try another angle, message someone else, or mark this mission done?`,
          userId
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

      const sent = await deliverProactiveToOwner(ownerPhone, formatPerisclawDraftCard(draft), userId);
      if (sent.ok) {
        draft.metaMessageId = sent.messageId;
        draft.notifiedAt = nowIso;
        if (!Array.isArray(state.agentHistory)) state.agentHistory = [];
        state.agentHistory.push({
          role: 'assistant',
          text: `Mission draft for ${draft.targetName} (+${draft.targetPhone}): "${draft.message}"`,
          time: nowIso,
        });
        if (state.agentHistory.length > 24) state.agentHistory = state.agentHistory.slice(-24);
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
        const sent = await deliverProactiveToOwner(ownerPhone, text, userId);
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
          await deliverProactiveToOwner(
            ownerPhone,
            `✅ *Scheduled WhatsApp Sent* to *${rem.targetName || rem.targetPhone}* (+${rem.targetPhone}):\n"${rem.message}"`,
            userId
          ).catch(() => {});
          actions.push(`${userId}:scheduled_wa:${rem.targetPhone}`);
        } else {
          rem.error = sendRes.error;
          await deliverProactiveToOwner(
            ownerPhone,
            `⚠️ *Scheduled WhatsApp Failed* for *${rem.targetName || rem.targetPhone}*: ${sendRes.error}`,
            userId
          ).catch(() => {});
        }
        mutated = true;
      }
    }

    // 2c. Pre-Call Google Meet Briefings (15-20 min before) & 10-Minute Pre-Call Person Dossier Auto-Delivery (5-15 min before)
    if (state.settings.googleOAuth?.accessToken) {
      const soon = await listUpcomingMeetingsSoon(state, 18, userId).catch(() => ({ ok: false, events: [] }));
      if (soon.ok && soon.events && soon.events.length > 0) {
        if (!Array.isArray(state.briefedCalendarEventIds)) state.briefedCalendarEventIds = [];
        if (!Array.isArray(state.preCallDossierSentEventIds)) state.preCallDossierSentEventIds = [];

        for (const ev of soon.events) {
          // 10-Minute Pre-Call Person Dossier (5-15 min window before start)
          const startMs = Date.parse(ev.start || '');
          const minsUntilStart = !Number.isNaN(startMs) ? (startMs - nowMs) / 60_000 : -1;
          if (
            minsUntilStart >= 5 &&
            minsUntilStart <= 15 &&
            !state.preCallDossierSentEventIds.includes(ev.id)
          ) {
            const personQuery = extractMeetingPersonQuery(
              ev,
              state.settings.googleOAuth?.email,
              state.settings.ownerName
            );
            if (personQuery) {
              const dossier = await buildPersonDossier(state, personQuery, userId).catch(() => null);
              if (dossier?.ok && dossier.formattedBrief) {
                const dossierMsg = [
                  `🎯 *10-Min Pre-Call Dossier — ${ev.summary}*`,
                  ev.meetLink ? `Google Meet: ${ev.meetLink}` : '',
                  '',
                  dossier.formattedBrief,
                ]
                  .filter(Boolean)
                  .join('\n');
                const sentDossier = await deliverProactiveToOwner(ownerPhone, dossierMsg, userId).catch(
                  () => ({ ok: false })
                );
                if (sentDossier.ok) {
                  state.preCallDossierSentEventIds.push(ev.id);
                  if (state.preCallDossierSentEventIds.length > 50) {
                    state.preCallDossierSentEventIds = state.preCallDossierSentEventIds.slice(-50);
                  }
                  actions.push(`${userId}:precall_dossier:${ev.id}:${dossier.name}`);
                  mutated = true;
                }
              }
            }
          }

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
          await deliverProactiveToOwner(ownerPhone, lines.join('\n'), userId).catch(() => {});
          actions.push(`${userId}:precall_brief:${ev.id}`);
          mutated = true;
        }
      }

      // 2d. 15-Minute Gmail Intake into /today Matters (skips promotions/social/spam)
      const lastIntakeMs = state.lastGmailIntakeAt ? Date.parse(state.lastGmailIntakeAt) : 0;
      if (nowMs - lastIntakeMs >= 15 * 60_000) {
        state.lastGmailIntakeAt = nowIso;
        mutated = true;
        const gmailRes = await fetchUnreadImportantEmails(state, 4, userId).catch(() => ({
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
      // 2e-contacts. 6-Hour Google Contacts Phonebook Sync (restores exact saved names like "Pavana Office", "Akarsh Office", "NH" over WhatsApp pushNames like "paaavz"!)
      const lastContactsSyncMs = (state as unknown as { lastGoogleContactsSyncAt?: string }).lastGoogleContactsSyncAt
        ? Date.parse((state as unknown as { lastGoogleContactsSyncAt?: string }).lastGoogleContactsSyncAt || '0')
        : 0;
      if (nowMs - lastContactsSyncMs >= 6 * 60 * 60_000) {
        const gcRes = await listGoogleContacts(state, 2000, userId).catch(() => ({ ok: false, contacts: [] }));
        if (gcRes.ok && gcRes.contacts && gcRes.contacts.length > 0) {
          const phoneMap = new Map<string, string>();
          for (const c of state.contacts || []) {
            if (c.phone && c.name) phoneMap.set(c.phone.replace(/\D/g, ''), c.name);
          }
          let renamedChats = 0;
          for (const gc of gcRes.contacts) {
            phoneMap.set(gc.phone, gc.name);
          }
          state.contacts = Array.from(phoneMap.entries()).map(([phone, name]) => ({ phone, name }));
          for (const chat of state.chats) {
            if (chat.isGroup || !chat.phone) continue;
            const d = chat.phone.replace(/\D/g, '');
            const realName = phoneMap.get(d) || (d.length >= 10 ? phoneMap.get(`91${d.slice(-10)}`) : undefined);
            if (realName && realName !== chat.name) {
              chat.name = realName;
              renamedChats++;
            }
          }
          (state as unknown as { lastGoogleContactsSyncAt?: string }).lastGoogleContactsSyncAt = nowIso;
          actions.push(`${userId}:google_contacts_sync:${gcRes.contacts.length}contacts/${renamedChats}renamed`);
          mutated = true;
        }
      }

      // 2e. 15-Minute Google Meet Transcript Auto-Sync into Qone Flow Meeting Context Vault!
      const lastMeetMs = state.lastMeetSyncAt ? Date.parse(state.lastMeetSyncAt) : 0;
      if (nowMs - lastMeetMs >= 15 * 60_000) {
        state.lastMeetSyncAt = nowIso;
        mutated = true;
        const meetRes = await fetchRecentGoogleMeetTranscripts(
          state,
          state.syncedMeetDriveFileIds || [],
          userId
        ).catch(() => ({ ok: false, transcripts: [] }));
        if (meetRes.ok && meetRes.transcripts && meetRes.transcripts.length > 0) {
          if (!Array.isArray(state.syncedMeetDriveFileIds)) state.syncedMeetDriveFileIds = [];
          for (const tr of meetRes.transcripts) {
            const { entry } = await ingestMeetingContext(state, {
              rawText: tr.text,
              source: 'gmeet',
              titleHint: tr.name,
            });
            state.syncedMeetDriveFileIds.push(tr.id);
            await deliverProactiveToOwner(ownerPhone, formatPostMeetingActionCard(entry), userId).catch(() => {});
            actions.push(`${userId}:meet_sync:${tr.id}`);
          }
          if (state.syncedMeetDriveFileIds.length > 100) {
            state.syncedMeetDriveFileIds = state.syncedMeetDriveFileIds.slice(-100);
          }
        }
      }
    }

    // 2f. Auto-Disconnect WhatsApp Recovery Alert (alerts tenant on Meta Cloud API with 1-tap QR link if session drops!)
    try {
      const stRes = await fetch(`${WORKER_BASE}/status?userId=${encodeURIComponent(userId)}`, {
        signal: AbortSignal.timeout(4000),
      });
      if (stRes.ok) {
        const st = (await stRes.json()) as { waLoggedIn?: boolean; waState?: string; uptimeSec?: number };
        const lastAlertMs = state.settings.lastDisconnectAlertAt
          ? Date.parse(state.settings.lastDisconnectAlertAt)
          : 0;
        if (
          !st.waLoggedIn &&
          st.waState === 'qr_ready' &&
          (st.uptimeSec || 0) > 120 &&
          nowMs - lastAlertMs > 3 * 60 * 60_000
        ) {
          const baseUrl = (
            process.env.PUBLIC_BASE_URL ||
            state.settings.publicBaseUrl ||
            'https://qone.agentarjun.tech'
          ).replace(/\/+$/, '');
          await deliverProactiveToOwner(
            ownerPhone,
            `⚠️ *Qone WhatsApp Session Disconnected*\nYour linked WhatsApp needs a quick 5-second QR scan so Qone can keep syncing & sending messages.\n\nReconnect here: ${baseUrl}/today`,
            userId
          ).catch(() => {});
          state.settings.lastDisconnectAlertAt = nowIso;
          actions.push(`${userId}:disconnect_alert`);
          mutated = true;
        }
      }
    } catch {
      // non-fatal
    }

    // 2g. Cross-Day Commitment Extraction & Approaching-Deadline Auto-Nudge (working hours 08:00–21:00 IST)
    if (nowMinutesIst >= 8 * 60 && nowMinutesIst <= 21 * 60) {
      const scanRes = await syncCrossDayCommitments(state).catch(() => ({ added: 0, closed: 0, totalOpen: 0 }));
      if (scanRes.added > 0 || scanRes.closed > 0) {
        actions.push(`${userId}:commitments:+${scanRes.added}/closed:${scanRes.closed}`);
        mutated = true;
      }
      const nudges = await buildApproachingDeadlineNudges(state).catch(() => []);
      for (const n of nudges) {
        const sent = await deliverProactiveToOwner(ownerPhone, n.text, userId);
        if (sent.ok) {
          if (n.draft) {
            n.draft.metaMessageId = sent.messageId;
            n.draft.notifiedAt = nowIso;
          }
          if (!Array.isArray(state.agentHistory)) state.agentHistory = [];
          state.agentHistory.push({
            role: 'assistant',
            text: n.text.slice(0, 2000),
            time: nowIso,
          });
          if (state.agentHistory.length > 30) state.agentHistory = state.agentHistory.slice(-30);
          actions.push(`${userId}:deadline_nudge:${n.matter.title}(${sent.via})`);
          mutated = true;
        }
      }
    }

    // 3. Push any unnotified pending approval drafts to tenant owner via Qone (+91 91879 51540)
    const unnotified = (state.approvals || []).filter((a) => a.status === 'pending' && !a.notifiedAt).slice(0, 2);
    for (const draft of unnotified) {
      const sent = await deliverProactiveToOwner(ownerPhone, formatPerisclawDraftCard(draft), userId);
      if (sent.ok) {
        draft.metaMessageId = sent.messageId;
        draft.notifiedAt = nowIso;
        if (!Array.isArray(state.agentHistory)) state.agentHistory = [];
        state.agentHistory.push({
          role: 'assistant',
          text: `Pending draft for ${draft.targetName} (+${draft.targetPhone}): "${draft.message}"`,
          time: nowIso,
        });
        if (state.agentHistory.length > 24) state.agentHistory = state.agentHistory.slice(-24);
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
