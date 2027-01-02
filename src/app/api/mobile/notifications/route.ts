import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';
import { getActiveExposedSecretWarnings } from '@/lib/commitment-tracker';
import { rankTopNeedsYou } from '@/lib/wa-search';
import { redactSecrets } from '@/lib/secret-guard';
import { resolveAndroidApp } from '@/lib/phone-autopilot';
import { ApprovalDraft, MobileAppPrefs } from '@/lib/types';

export const dynamic = 'force-dynamic';

export interface MobileNotificationCard {
  id: string;
  channel: 'approvals' | 'deadlines' | 'security' | 'urgent' | 'phone_action' | 'focus_vip';
  title: string;
  body: string;
  deepLinkUrl?: string;
  fallbackWebUrl?: string;
  actionLabel?: string;
  targetUrl: string;
  priority: 'high' | 'normal';
  createdAt: string;
}

function parseHhMmToMinutes(value?: string): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function isQuietHoursActiveIst(prefs: MobileAppPrefs, now = new Date()): boolean {
  const startMin = parseHhMmToMinutes(prefs.quietHoursStartIst);
  const endMin = parseHhMmToMinutes(prefs.quietHoursEndIst);
  if (startMin === null || endMin === null || startMin === endMin) return false;

  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  const currentMin = parseHhMmToMinutes(formatted);
  if (currentMin === null) return false;

  // Overnight window (e.g., 22:30 -> 07:30)
  if (startMin > endMin) {
    return currentMin >= startMin || currentMin < endMin;
  }
  // Same-day window (e.g., 13:00 -> 14:30)
  return currentMin >= startMin && currentMin < endMin;
}

function approvalChannelLabel(channel?: ApprovalDraft['channel']): string {
  switch (channel) {
    case 'email':
      return 'Email';
    case 'whatsapp_status':
      return 'WhatsApp Status';
    case 'whatsapp_batch':
      return 'WhatsApp Batch';
    default:
      return 'WhatsApp';
  }
}

export async function GET(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const state = getWorkspace(userId);
    const now = new Date();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();

    const prefs: MobileAppPrefs = state.mobilePrefs || {};
    const notifySecrets = prefs.notifySecrets !== false;
    const notifyDeadlines = prefs.notifyDeadlines !== false;
    const notifyApprovals = prefs.notifyApprovals !== false;
    const notifyUrgentChats = prefs.notifyUrgentChats !== false;

    const notifications: MobileNotificationCard[] = [];

    // 0. High-priority Phone Autopilot jobs (awaiting payment/OTP confirmation or newly queued)
    const tenMinMs = 10 * 60 * 1000;
    const sixtyMinMs = 60 * 60 * 1000;
    const activePhoneJobs = (state.phoneAutomationJobs || [])
      .filter((job) => {
        if (!job) return false;
        if (job.status === 'awaiting_payment') {
          const ts = Date.parse(job.updatedAt || job.createdAt || '');
          return Number.isNaN(ts) || nowMs - ts <= sixtyMinMs;
        }
        if (job.status === 'queued') {
          const ts = Date.parse(job.createdAt || '');
          return !Number.isNaN(ts) && nowMs - ts <= tenMinMs;
        }
        return false;
      })
      .slice(0, 3);

    for (const job of activePhoneJobs) {
      const resolved = resolveAndroidApp(job.app || job.targetPackage);
      const appName = resolved?.name || job.app.toUpperCase();
      if (job.status === 'awaiting_payment') {
        notifications.push({
          id: `pjob-${job.id}-pay`,
          channel: 'phone_action',
          title: `Tap Pay to Confirm — ${appName}`,
          body: redactSecrets(job.resultSummary || job.goal || 'Paused before payment/OTP on your phone.')
            .replace(/\s+/g, ' ')
            .slice(0, 160),
          ...(resolved?.webUrl ? { fallbackWebUrl: resolved.webUrl } : {}),
          actionLabel: 'Review & Pay',
          targetUrl: '/today?tab=work',
          priority: 'high',
          createdAt: job.updatedAt || job.createdAt || nowIso,
        });
      } else {
        notifications.push({
          id: `pjob-${job.id}-queued`,
          channel: 'phone_action',
          title: `Phone Autopilot Queued — ${appName}`,
          body: redactSecrets(job.goal || `Running task on ${appName}`)
            .replace(/\s+/g, ' ')
            .slice(0, 160),
          ...(resolved?.webUrl ? { fallbackWebUrl: resolved.webUrl } : {}),
          actionLabel: `Open ${appName}`,
          targetUrl: '/today?tab=work',
          priority: 'high',
          createdAt: job.createdAt || nowIso,
        });
      }
    }

    // 0a. High-priority queued Phone App deep-link action cards (up to 3 pending)
    const pendingPhoneTasks = (state.phoneTasks || [])
      .filter((t) => t && t.status === 'pending')
      .slice(0, 3);
    for (const t of pendingPhoneTasks) {
      notifications.push({
        id: 'phone-' + t.id,
        channel: 'phone_action',
        title: t.title,
        body: t.description,
        deepLinkUrl: t.deepLinkUrl,
        fallbackWebUrl: t.fallbackWebUrl,
        actionLabel: 'Open ' + t.app.toUpperCase(),
        targetUrl: '/today?tab=work',
        priority: 'high',
        createdAt: t.createdAt || nowIso,
      });
    }

    // 0b. High-priority Focus Shield VIP / Emergency breakthrough messages
    if (state.focusShield?.active && Array.isArray(state.focusShield.heldMessages)) {
      const vipHeld = state.focusShield.heldMessages.filter((m) => m.isVip).slice(0, 5);
      for (const m of vipHeld) {
        const tsKey = Date.parse(m.timestamp || '') || 0;
        notifications.push({
          id: `focus-vip-${m.chatId}-${tsKey}`,
          channel: 'focus_vip',
          title: `VIP Breakthrough (${state.focusShield.label}): ${m.chatName}`,
          body: redactSecrets(m.body || '')
            .replace(/\s+/g, ' ')
            .slice(0, 140),
          targetUrl: '/today?tab=inbox',
          priority: 'high',
          createdAt: m.timestamp || nowIso,
        });
      }
    }

    // 1. High-priority exposed-secret security warnings
    if (notifySecrets) {
      const secretWarnings = getActiveExposedSecretWarnings(state);
      for (const warning of secretWarnings) {
        notifications.push({
          id: `sec:${warning.secretId}`,
          channel: 'security',
          title: `Security alert: ${warning.secretType} in ${warning.chatName}`,
          body:
            warning.snippet ||
            `Sensitive credential detected in ${warning.chatName}. Rotate immediately and dismiss.`,
          targetUrl: '/today?tab=today&section=security',
          priority: 'high',
          createdAt: warning.timestamp || nowIso,
        });
      }
    }

    // 2. Open commitments due within 4 hours or overdue
    if (notifyDeadlines) {
      const fourHoursMs = 4 * 60 * 60 * 1000;
      const urgentDeadlines = (state.matters || [])
        .filter((m) => {
          if (m.done || !m.dueAtIso) return false;
          const dueMs = Date.parse(m.dueAtIso);
          if (Number.isNaN(dueMs)) return false;
          return dueMs - nowMs <= fourHoursMs;
        })
        .sort((a, b) => Date.parse(a.dueAtIso || '') - Date.parse(b.dueAtIso || ''))
        .slice(0, 5);

      for (const matter of urgentDeadlines) {
        const dueMs = Date.parse(matter.dueAtIso || '');
        const isOverdue = !Number.isNaN(dueMs) && dueMs <= nowMs;
        const minsLeft = !Number.isNaN(dueMs) ? Math.max(1, Math.round((dueMs - nowMs) / 60_000)) : 0;
        const prefix = isOverdue
          ? 'Overdue'
          : minsLeft < 60
            ? `Due in ${minsLeft}m`
            : `Due in ${Math.round(minsLeft / 60)}h`;

        notifications.push({
          id: `due:${matter.id}`,
          channel: 'deadlines',
          title: `${prefix}: ${matter.title}`,
          body: `${matter.chatName}${matter.dueLabel ? ` · ${matter.dueLabel}` : ''} — ${redactSecrets(
            matter.summary || matter.title
          )
            .replace(/\s+/g, ' ')
            .slice(0, 140)}`,
          targetUrl: '/today?tab=today&section=commitments',
          priority: 'high',
          createdAt: matter.dueAtIso || matter.updatedAt || nowIso,
        });
      }
    }

    // 3. Pending approval drafts (up to 5)
    if (notifyApprovals) {
      const pendingApprovals = (state.approvals || [])
        .filter((a) => a.status === 'pending')
        .slice(0, 5);

      for (const draft of pendingApprovals) {
        const label = approvalChannelLabel(draft.channel);
        const preview = redactSecrets(draft.message || draft.reason || '')
          .replace(/\s+/g, ' ')
          .slice(0, 140);
        notifications.push({
          id: `apr:${draft.id}`,
          channel: 'approvals',
          title: `Approve ${label} to ${draft.targetName}`,
          body: preview || 'Draft ready for your approval before sending.',
          targetUrl: '/today?tab=today&section=approvals',
          priority: 'high',
          createdAt: draft.createdAt || nowIso,
        });
      }
    }

    // 4. Top 3 urgent needs_you human chats
    if (notifyUrgentChats) {
      const ranked = rankTopNeedsYou(state, 3);
      for (const item of ranked.items) {
        const snippet = redactSecrets(item.lastMessage || '')
          .replace(/\s+/g, ' ')
          .slice(0, 140);
        notifications.push({
          id: `chat:${item.chatId}:${Date.parse(item.lastTimestamp || '') || 0}`,
          channel: 'urgent',
          title: `${item.chatName} is waiting on you`,
          body: snippet || 'New unread message needs your reply.',
          targetUrl: '/today?tab=inbox',
          priority: item.score >= 75 ? 'high' : 'normal',
          createdAt: item.lastTimestamp || nowIso,
        });
      }
    }

    const quietHoursActive = isQuietHoursActiveIst(prefs, now);

    return NextResponse.json({
      ok: true,
      userId,
      badgeCount: notifications.length,
      quietHoursActive,
      notifications,
      prefs: state.mobilePrefs || {},
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load mobile notifications';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
