import { ClawWorkspace } from './types';
import {
  lookupDirectoryContacts,
  readWhatsAppThread,
  searchWhatsAppMessages,
  validateAndSanitizeReply,
} from './wa-search';
import { listGmailMessages, searchGoogleDriveFiles } from './google-workspace';
import { buildRelationshipRadar } from './relationship-radar';
import { redactSecrets } from './secret-guard';

export interface PersonDossierResult {
  ok: boolean;
  query: string;
  name: string;
  phone?: string;
  email?: string;
  role?: string;
  relationshipHealth?: number;
  estimatedDealInr?: number;
  dmSummary: string;
  groupMentions: Array<{ groupName: string; count: number; latestSnippet: string; latestIst: string }>;
  openCommitments: Array<{ title: string; dueLabel?: string; bucket: string }>;
  recentEmails: Array<{ subject: string; date: string; snippet: string }>;
  driveFiles: Array<{ name: string; webViewLink?: string }>;
  meetingNotes: Array<{ title: string; summary: string }>;
  suggestedOpeningLine: string;
  formattedBrief: string;
}

function normalizeDigits(val?: string): string {
  return String(val || '').replace(/\D/g, '');
}

function last10(val?: string): string {
  const d = normalizeDigits(val);
  return d.length >= 10 ? d.slice(-10) : d;
}

function formatInr(amount: number): string {
  if (amount >= 100_000) return `₹${+(amount / 100_000).toFixed(2)}L`;
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

function formatIstShort(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export async function buildPersonDossier(
  state: ClawWorkspace,
  query: string,
  userId = 'owner'
): Promise<PersonDossierResult> {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return {
      ok: false,
      query: '',
      name: '',
      dmSummary: 'No person name, phone, or email provided.',
      groupMentions: [],
      openCommitments: [],
      recentEmails: [],
      driveFiles: [],
      meetingNotes: [],
      suggestedOpeningLine: '',
      formattedBrief: 'Please provide a person name, phone number, or email to build a Pre-Call Dossier.',
    };
  }

  // 1. Directory lookup across teamDirectory, contacts, and synced chats
  const dir = lookupDirectoryContacts(state, cleanQuery, 10);
  const directContact =
    dir.contacts.find((c) => !c.isGroup) || dir.contacts[0];

  let name = directContact?.name || cleanQuery;
  let phone = directContact?.phone || '';
  const email = directContact?.email || (cleanQuery.includes('@') ? cleanQuery : undefined);
  const role = directContact?.role;

  // 2. Read DM thread (try phone first, then contact name, then raw query)
  let dmThread = readWhatsAppThread(state, {
    chatIdOrNameOrPhone: phone || directContact?.chatId || name || cleanQuery,
    limit: 30,
  });
  if (dmThread.found && dmThread.isGroup && phone) {
    const retryByPhone = readWhatsAppThread(state, {
      chatIdOrNameOrPhone: phone,
      limit: 30,
    });
    if (retryByPhone.found && !retryByPhone.isGroup) {
      dmThread = retryByPhone;
    }
  }

  if (dmThread.found && !dmThread.isGroup) {
    if (dmThread.savedContactName) name = dmThread.savedContactName;
    else if (dmThread.chatName && !/^\+?[\d\s\-()]+$/.test(dmThread.chatName)) name = dmThread.chatName;
    if (!phone && dmThread.phone) phone = dmThread.phone;
  }

  const personLast10 = last10(phone || cleanQuery);
  const nameLower = name.toLowerCase();
  const firstName = name.split(/\s+/)[0] || name;
  const firstNameLower = firstName.toLowerCase();

  // 3. Build search terms to find ALL group mentions + messages where person spoke or was mentioned
  const searchQueries = Array.from(
    new Set(
      [
        name,
        cleanQuery,
        ...(firstName.length >= 3 ? [firstName] : []),
        ...(personLast10.length >= 7 ? [personLast10] : []),
      ].filter((s) => s && s.trim().length >= 2)
    )
  );

  // Run WhatsApp search, Relationship Radar, Gmail & Drive in parallel!
  const googleConnected = Boolean(state.settings.googleOAuth?.accessToken);
  const gmailSearchTerm = email ? `${email} OR "${name}"` : `"${name}"`;
  const driveSearchTerm = name.length >= 3 ? name : cleanQuery;

  const [waSearchRes, radarRes, gmailRes, driveRes] = await Promise.all([
    Promise.resolve(
      searchWhatsAppMessages(state, {
        queries: searchQueries,
        includePromotional: false,
        maxChats: 25,
        maxMessagesPerChat: 15,
      })
    ),
    Promise.resolve(buildRelationshipRadar(state, { limit: 150, onlyAtRisk: false })),
    googleConnected
      ? listGmailMessages(state, gmailSearchTerm, 6, userId).catch(() => ({
          ok: false as const,
          messages: [],
        }))
      : Promise.resolve({ ok: false as const, messages: [] }),
    googleConnected
      ? searchGoogleDriveFiles(state, driveSearchTerm, undefined, 6, true, userId).catch(() => ({
          ok: false as const,
          files: [],
        }))
      : Promise.resolve({ ok: false as const, files: [] }),
  ]);

  // 4. Find EVERY WhatsApp group where this person spoke OR was mentioned
  const groupHitMap = new Map<
    string,
    { groupName: string; count: number; latestSnippet: string; latestIst: string; latestMs: number }
  >();

  // 4a. Direct scan of all accessible group chats (catches senderPhone/senderName even if query didn't appear in body)
  for (const chat of state.chats || []) {
    if (!chat || !chat.isGroup || chat.permission === 'blocked' || chat.archived) continue;
    let count = 0;
    let latestSnippet = '';
    let latestIst = '';
    let latestMs = 0;

    for (const m of chat.messages || []) {
      const mSenderLower = (m.senderName || '').toLowerCase();
      const mBodyLower = (m.body || '').toLowerCase();
      const mPhone10 = last10(m.senderPhone);

      const spokeMatch =
        (personLast10.length >= 7 && mPhone10 === personLast10) ||
        (nameLower.length >= 3 && mSenderLower.includes(nameLower)) ||
        (firstNameLower.length >= 3 &&
          (mSenderLower === firstNameLower || mSenderLower.startsWith(`${firstNameLower} `)));

      const mentionMatch =
        (nameLower.length >= 3 && mBodyLower.includes(nameLower)) ||
        (personLast10.length >= 7 && normalizeDigits(m.body).includes(personLast10));

      if (spokeMatch || mentionMatch) {
        count++;
        const tsMs = Date.parse(m.timestamp || '') || 0;
        if (tsMs >= latestMs) {
          latestMs = tsMs;
          const prefix = spokeMatch ? `${m.senderName || name}: ` : '';
          latestSnippet = redactSecrets(`${prefix}${m.body || ''}`).replace(/\s+/g, ' ').slice(0, 150);
          latestIst = formatIstShort(m.timestamp);
        }
      }
    }

    if (count > 0) {
      groupHitMap.set(chat.id, {
        groupName: chat.name || chat.id,
        count,
        latestSnippet,
        latestIst,
        latestMs,
      });
    }
  }

  // 4b. Merge any additional group hits surfaced by searchWhatsAppMessages
  for (const r of waSearchRes.results || []) {
    if (!r.isGroup || groupHitMap.has(r.chatId)) continue;
    const latest = r.matches[r.matches.length - 1];
    if (!latest) continue;
    groupHitMap.set(r.chatId, {
      groupName: r.chatName,
      count: r.matches.length,
      latestSnippet: redactSecrets(`${latest.senderName}: ${latest.body}`).replace(/\s+/g, ' ').slice(0, 150),
      latestIst: latest.timestampIst,
      latestMs: Date.parse(latest.timestamp || '') || 0,
    });
  }

  const groupMentions = Array.from(groupHitMap.values())
    .sort((a, b) => b.latestMs - a.latestMs || b.count - a.count)
    .slice(0, 8)
    .map(({ groupName, count, latestSnippet, latestIst }) => ({
      groupName,
      count,
      latestSnippet,
      latestIst,
    }));

  // 5. Relationship health & deal size from Relationship Radar
  const radarContact = radarRes.items.find((it) => {
    if (dmThread.chatId && it.chatId === dmThread.chatId) return true;
    if (personLast10.length >= 7 && last10(it.phone) === personLast10) return true;
    return it.chatName.toLowerCase() === nameLower;
  });
  const relationshipHealth = radarContact?.healthScore;
  const estimatedDealInr = radarContact?.estimatedDealInr;

  // 6. Open commitments from state.matters (excluding blocked/archived chats)
  const blockedChatIds = new Set(
    (state.chats || []).filter((c) => c.permission === 'blocked' || c.archived).map((c) => c.id)
  );
  const openCommitments = (state.matters || [])
    .filter((m) => {
      if (m.done) return false;
      if (m.chatId && blockedChatIds.has(m.chatId)) return false;
      if (dmThread.chatId && m.chatId === dmThread.chatId) return true;
      const hay = `${m.chatName} ${m.title} ${m.summary}`.toLowerCase();
      return (
        (nameLower.length >= 3 && hay.includes(nameLower)) ||
        (firstNameLower.length >= 4 && hay.includes(firstNameLower))
      );
    })
    .slice(0, 8)
    .map((m) => ({
      title: redactSecrets(m.title),
      ...(m.dueLabel ? { dueLabel: m.dueLabel } : {}),
      bucket: m.bucket,
    }));

  // 7. Meeting notes from state.meetingContexts
  const meetingNotes = (state.meetingContexts || [])
    .filter((mc) => {
      const hay = `${mc.title} ${mc.clientName || ''} ${(mc.participants || []).join(' ')} ${mc.summary}`.toLowerCase();
      return (
        (nameLower.length >= 3 && hay.includes(nameLower)) ||
        (email && hay.includes(email.toLowerCase())) ||
        (firstNameLower.length >= 4 && hay.includes(firstNameLower))
      );
    })
    .slice(0, 5)
    .map((mc) => ({
      title: mc.title,
      summary: redactSecrets(mc.summary || '').slice(0, 220),
    }));

  // 8. Recent Emails & Drive Files
  const recentEmails = (gmailRes.ok ? gmailRes.messages || [] : []).slice(0, 5).map((gm) => ({
    subject: redactSecrets(gm.subject || '(No subject)'),
    date: gm.date || '',
    snippet: redactSecrets(gm.snippet || '').slice(0, 160),
  }));

  const driveFiles = (driveRes.ok ? driveRes.files || [] : []).slice(0, 5).map((df) => ({
    name: df.name,
    ...(df.webViewLink ? { webViewLink: df.webViewLink } : {}),
  }));

  // 9. DM Summary & Chat Notes
  const chatNote = dmThread.chatId ? state.chatNotes?.[dmThread.chatId] : undefined;
  let dmSummary = 'No direct 1-on-1 WhatsApp DM history found.';
  if (dmThread.found && !dmThread.isGroup && dmThread.messages && dmThread.messages.length > 0) {
    const msgs = dmThread.messages;
    const last3 = msgs.slice(-3);
    const latest = msgs[msgs.length - 1];
    const dirLabel = latest.direction === 'outbound' ? 'You sent last' : `${name} sent last`;
    const highlights = last3
      .map(
        (m) =>
          `${m.direction === 'outbound' ? 'You' : firstName}: "${redactSecrets(m.body).replace(/\s+/g, ' ').slice(0, 110)}"`
      )
      .join(' | ');
    dmSummary = `${dmThread.totalMessages || msgs.length} synced msgs (${dirLabel} on ${latest.timestampIst}). Recent: ${highlights}${chatNote ? ` | Saved note: ${redactSecrets(chatNote)}` : ''}`;
  } else if (chatNote) {
    dmSummary = `Saved note: ${redactSecrets(chatNote)}`;
  }

  // 10. Context-aware Suggested Opening Line
  let suggestedOpeningLine = `Hey ${firstName}, good catching up — wanted to quickly align on where things stand.`;
  if (openCommitments.length > 0) {
    suggestedOpeningLine = `Hey ${firstName}, jumping straight in — wanted to align on "${openCommitments[0].title}"${openCommitments[0].dueLabel ? ` (${openCommitments[0].dueLabel})` : ''} and next steps.`;
  } else if (radarContact?.riskType === 'stalled_quote') {
    suggestedOpeningLine = `Hey ${firstName}, thanks for hopping on — wanted to walk through the proposal${estimatedDealInr ? ` (${formatInr(estimatedDealInr)})` : ''} and answer any questions.`;
  } else if (radarContact?.riskType === 'uncollected_payment') {
    suggestedOpeningLine = `Hey ${firstName}, great connecting — wanted to quickly wrap up the open deliverables and the pending invoice${estimatedDealInr ? ` (${formatInr(estimatedDealInr)})` : ''}.`;
  } else if (recentEmails.length > 0) {
    suggestedOpeningLine = `Hey ${firstName}, saw your recent email on "${recentEmails[0].subject.slice(0, 55)}" — wanted to take that forward on this call.`;
  } else if (groupMentions.length > 0) {
    suggestedOpeningLine = `Hey ${firstName}, saw the latest thread in ${groupMentions[0].groupName} — wanted to sync 1-on-1 before we finalize.`;
  }

  const hasAnyEvidence = Boolean(
    directContact ||
      dmThread.found ||
      groupMentions.length > 0 ||
      openCommitments.length > 0 ||
      recentEmails.length > 0 ||
      driveFiles.length > 0 ||
      meetingNotes.length > 0
  );

  // 11. Format Executive Pre-Call Dossier Brief
  const lines: string[] = [];
  if (!hasAnyEvidence) {
    lines.push(
      `*Pre-Call Dossier: ${cleanQuery}*`,
      '',
      'No synced WhatsApp chats, contacts, commitments, emails, or Drive files matched this person yet.'
    );
  } else {
    const metaBits = [
      role || '',
      phone ? `+${phone}` : '',
      email || '',
    ].filter(Boolean);

    lines.push(`*Pre-Call Dossier: ${name}*`);
    if (metaBits.length > 0) lines.push(metaBits.join(' · '));

    const healthBits: string[] = [];
    if (relationshipHealth !== undefined) healthBits.push(`Health: *${relationshipHealth}/100*`);
    if (estimatedDealInr) healthBits.push(`Est. Deal: *${formatInr(estimatedDealInr)}*`);
    if (radarContact && radarContact.riskType !== 'healthy') {
      healthBits.push(`Signal: *${radarContact.riskType.replace('_', ' ')}* (${radarContact.daysSilent}d silent)`);
    }
    if (healthBits.length > 0) {
      lines.push(healthBits.join('  |  '));
    }

    lines.push('', `*1-on-1 WhatsApp Context:*`, redactSecrets(dmSummary));

    if (openCommitments.length > 0) {
      lines.push('', `*Open Commitments (${openCommitments.length}):*`);
      for (const c of openCommitments.slice(0, 5)) {
        lines.push(`• ${c.title}${c.dueLabel ? ` (${c.dueLabel})` : ''} [${c.bucket}]`);
      }
    }

    if (groupMentions.length > 0) {
      lines.push('', `*Shared Groups & Mentions (${groupMentions.length}):*`);
      for (const g of groupMentions.slice(0, 5)) {
        lines.push(`• *${g.groupName}* (${g.count}x, ${g.latestIst}): "${g.latestSnippet.slice(0, 100)}"`);
      }
    }

    if (meetingNotes.length > 0) {
      lines.push('', `*Past Meeting Notes (${meetingNotes.length}):*`);
      for (const mn of meetingNotes.slice(0, 3)) {
        lines.push(`• *${mn.title}* — ${mn.summary.slice(0, 130)}`);
      }
    }

    if (recentEmails.length > 0) {
      lines.push('', `*Recent Gmail Threads (${recentEmails.length}):*`);
      for (const em of recentEmails.slice(0, 4)) {
        lines.push(`• *${em.subject}* (${em.date.slice(0, 16)}) — ${em.snippet.slice(0, 100)}`);
      }
    }

    if (driveFiles.length > 0) {
      lines.push('', `*Related Drive Files (${driveFiles.length}):*`);
      for (const df of driveFiles.slice(0, 4)) {
        lines.push(`• ${df.name}${df.webViewLink ? ` ${df.webViewLink}` : ''}`);
      }
    }

    lines.push('', `*Suggested Opening Line:*`, `> ${suggestedOpeningLine}`);
  }

  return {
    ok: hasAnyEvidence,
    query: cleanQuery,
    name,
    ...(phone ? { phone } : {}),
    ...(email ? { email } : {}),
    ...(role ? { role } : {}),
    ...(relationshipHealth !== undefined ? { relationshipHealth } : {}),
    ...(estimatedDealInr ? { estimatedDealInr } : {}),
    dmSummary: redactSecrets(dmSummary),
    groupMentions,
    openCommitments,
    recentEmails,
    driveFiles,
    meetingNotes,
    suggestedOpeningLine: redactSecrets(suggestedOpeningLine),
    formattedBrief: validateAndSanitizeReply(redactSecrets(lines.join('\n'))),
  };
}
