import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, resetWorkspace, saveWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';
import { dispatchWhatsAppSend } from '@/lib/agent-brain';
import {
  activateFocusShield,
  callWorkerEndpoint,
  deactivateFocusShield,
} from '@/lib/agent-tools';
import { buildRelationshipRadar } from '@/lib/relationship-radar';
import { scanExpenseLedger, syncLedgerToGoogleSheet } from '@/lib/expense-ledger';
import { buildPersonDossier } from '@/lib/person-dossier';
import { generateNegotiationOptions } from '@/lib/negotiation-copilot';
import { generateCommuteAudioBriefing } from '@/lib/commute-briefing';
import { createPhoneActionTask } from '@/lib/super-app-runner';
import { createPhoneAutomationJob } from '@/lib/phone-autopilot';
import { disconnectGoogleAccount, findCalendarFreeSlots, sendGmailMessage } from '@/lib/google-workspace';
import { getActiveExposedSecretWarnings, syncCrossDayCommitments } from '@/lib/commitment-tracker';
import { isBusinessLeadAlertChat, isPromotionalChat } from '@/lib/promo-filter';
import { isMetaCloudConfigured, sendMetaCloudProactive } from '@/lib/meta-cloud-wa';
import { encryptVaultSecret, normalizeVaultOrigin } from '@/lib/vault-crypto';
import {
  ApprovalDraft,
  AssistantSkill,
  ChatPermission,
  ClawAutomation,
  ClawMatter,
  ClawMission,
  ClawSettings,
  ClawWorkspace,
  ConnectedApp,
  McpClientGrant,
  McpScope,
  MobileAppPrefs,
  N8nWorkflowSkill,
  PhoneActionTask,
  TeamMemberRole,
  TriageBucket,
  UserLocationSnapshot,
  VaultLogin,
  WatchRule,
  WikiEntry,
} from '@/lib/types';

export const dynamic = 'force-dynamic';

function buildWorkspaceStats(state: ClawWorkspace) {
  const activeChats = state.chats.filter((c) => c.permission !== 'blocked');
  return {
    totalChats: state.chats.length,
    needsYouCount: activeChats.filter((c) => c.triage === 'needs_you').length,
    waitingCount: activeChats.filter((c) => c.triage === 'waiting').length,
    laterCount: activeChats.filter((c) => c.triage === 'later').length,
    pendingApprovals: state.approvals.filter((a) => a.status === 'pending').length,
    activeMissions: state.missions.filter(
      (m) => m.status === 'active' || m.status === 'waiting_reply' || m.status === 'escalated'
    ).length,
    activeAutomations: state.automations.filter((a) => a.active).length,
    wikiCount: state.wiki.length,
    enabledSkillsCount: state.assistantSkills.filter((s) => s.enabled).length,
    savedSkillsCount: Object.keys(state.savedSkills || {}).length,
    connectedAppsCount: state.connectedApps.filter((a) => a.connected).length,
    vaultLoginsCount: state.vaultLogins.length,
    mcpClientsCount: state.mcpClients.length,
    openCommitmentsCount: (state.matters || []).filter((m) => !m.done).length,
    activeWatchRulesCount: (state.watchRules || []).filter((r) => r.active).length,
    archivedChatsCount: (state.chats || []).filter((c) => Boolean(c.archived)).length,
    filteredPromosCount: (state.chats || []).filter((c) => Boolean(c.isPromotional)).length,
    exposedSecretsCount: getActiveExposedSecretWarnings(state).length,
  };
}

function sanitizeWorkspaceForClient(state: ClawWorkspace) {
  return {
    ...state,
    vaultLogins: (state.vaultLogins || []).map((v) => ({
      id: v.id,
      alias: v.alias,
      origin: v.origin,
      username: v.username,
      passwordMasked: v.passwordMasked,
      hasEncryptedSecret: Boolean(v.passwordEncrypted),
      createdAt: v.createdAt,
    })),
  };
}

export async function GET(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const workspace = getWorkspace(userId);
    return NextResponse.json({
      ok: true,
      userId,
      workspace: sanitizeWorkspaceForClient(workspace),
      stats: buildWorkspaceStats(workspace),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load workspace';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const body = (await req.json()) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : '';
    const state = getWorkspace(userId);
    const now = new Date().toISOString();

    switch (action) {
      case 'update_settings': {
        const incoming = (body.settings || body.payload || {}) as Partial<ClawSettings>;
        const prevPhone = (state.settings.ownerPhone || '').replace(/[^\d]/g, '');
        state.settings = {
          ...state.settings,
          ...incoming,
        };
        const nextPhone = (state.settings.ownerPhone || '').replace(/[^\d]/g, '');
        if (nextPhone.length >= 10) {
          const exists = (state.settings.authorizedPhones || []).some(
            (a) => a.phone.replace(/[^\d]/g, '').endsWith(nextPhone.slice(-10))
          );
          if (!exists) {
            state.settings.authorizedPhones = [
              ...(state.settings.authorizedPhones || []),
              { phone: nextPhone, name: state.settings.ownerName || 'Owner', role: 'Owner' },
            ];
          }
          // Send Perisclaw-style welcome message from Qone (+91 91879 51540) when a new phone links
          if (nextPhone !== prevPhone && isMetaCloudConfigured()) {
            const welcome = [
              `Hey! I'm *Qone* — your Executive Assistant on WhatsApp.`,
              `Your number is now linked. You can text or send me voice notes anytime in plain language:`,
              `• "morning briefing" or "what's pending today?"`,
              `• "connect my gmail" (links Gmail, Sheets, Calendar & Drive in 1 click)`,
              `• "draft a reply to <name> saying ..." (I'll always ask your 👍 before sending)`,
            ].join('\n');
            await sendMetaCloudProactive(nextPhone, welcome).catch(() => {});
          }
        }
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'set_chat_permission': {
        const chatId = String(body.chatId || body.id || '');
        const permission = body.permission as ChatPermission;
        if (!chatId || !['read_write', 'read_only', 'blocked'].includes(permission)) {
          return NextResponse.json(
            { ok: false, error: 'Valid chatId and permission are required.' },
            { status: 400 }
          );
        }
        const chat = state.chats.find((c) => c.id === chatId);
        if (!chat) {
          return NextResponse.json({ ok: false, error: 'Chat not found.' }, { status: 404 });
        }
        chat.permission = permission;
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          chat,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'set_chat_triage': {
        const chatId = String(body.chatId || body.id || '');
        const triage = body.triage as TriageBucket;
        if (!chatId || !['needs_you', 'waiting', 'later'].includes(triage)) {
          return NextResponse.json(
            { ok: false, error: 'Valid chatId and triage bucket are required.' },
            { status: 400 }
          );
        }
        const chat = state.chats.find((c) => c.id === chatId);
        if (!chat) {
          return NextResponse.json({ ok: false, error: 'Chat not found.' }, { status: 404 });
        }
        chat.triage = triage;
        if (typeof body.commitmentNote === 'string') {
          chat.commitmentNote = body.commitmentNote.trim() || undefined;
        }
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          chat,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'add_wiki': {
        const raw = (body.entry || body) as Partial<WikiEntry>;
        const title = String(raw.title || '').trim();
        const content = String(raw.content || '').trim();
        if (!title || !content) {
          return NextResponse.json(
            { ok: false, error: 'Title and content are required.' },
            { status: 400 }
          );
        }
        const validCategories: WikiEntry['category'][] = [
          'SOP',
          'Note',
          'Link',
          'Pricing',
          'Client',
          'Voice Note',
        ];
        const category = validCategories.includes(raw.category as WikiEntry['category'])
          ? (raw.category as WikiEntry['category'])
          : 'Note';

        const tags = Array.isArray(raw.tags)
          ? raw.tags.map((t) => String(t).trim()).filter(Boolean)
          : typeof raw.tags === 'string'
          ? (raw.tags as string)
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
          : [];

        const entry: WikiEntry = {
          id: `wiki-${Date.now()}`,
          title,
          category,
          content,
          url: typeof raw.url === 'string' && raw.url.trim() ? raw.url.trim() : undefined,
          tags,
          createdAt: now,
        };
        state.wiki.unshift(entry);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          entry,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'delete_wiki': {
        const id = String(body.id || '');
        state.wiki = state.wiki.filter((w) => w.id !== id);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'create_mission': {
        const raw = (body.mission || body) as Partial<ClawMission>;
        const title = String(raw.title || '').trim();
        const goal = String(raw.goal || '').trim();
        if (!title || !goal) {
          return NextResponse.json(
            { ok: false, error: 'Mission title and goal are required.' },
            { status: 400 }
          );
        }
        const mission: ClawMission = {
          id: `mission-${Date.now()}`,
          title,
          goal,
          targetName: String(raw.targetName || '').trim(),
          targetPhone: String(raw.targetPhone || '').replace(/\D/g, ''),
          deadlineIst: String(raw.deadlineIst || 'In 48 hours IST').trim(),
          status: raw.status || 'active',
          requireApproval:
            typeof raw.requireApproval === 'boolean'
              ? raw.requireApproval
              : state.settings.approvalFirstMode,
          checkInIntervalHours: Math.max(1, Number(raw.checkInIntervalHours) || 24),
          log: [{ time: now, note: 'Mission created from workspace.' }],
          createdAt: now,
        };
        state.missions.unshift(mission);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          mission,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'update_mission': {
        const raw = (body.mission || body) as Partial<ClawMission> & { logNote?: string };
        const id = String(raw.id || body.id || '');
        const mission = state.missions.find((m) => m.id === id);
        if (!mission) {
          return NextResponse.json({ ok: false, error: 'Mission not found.' }, { status: 404 });
        }
        if (typeof raw.title === 'string') mission.title = raw.title.trim();
        if (typeof raw.goal === 'string') mission.goal = raw.goal.trim();
        if (typeof raw.targetName === 'string') mission.targetName = raw.targetName.trim();
        if (typeof raw.targetPhone === 'string')
          mission.targetPhone = raw.targetPhone.replace(/\D/g, '');
        if (typeof raw.deadlineIst === 'string') mission.deadlineIst = raw.deadlineIst.trim();
        if (raw.status) mission.status = raw.status;
        if (typeof raw.requireApproval === 'boolean')
          mission.requireApproval = raw.requireApproval;
        if (typeof raw.checkInIntervalHours === 'number' && raw.checkInIntervalHours > 0) {
          mission.checkInIntervalHours = raw.checkInIntervalHours;
        }
        if (typeof raw.logNote === 'string' && raw.logNote.trim()) {
          mission.log.push({ time: now, note: raw.logNote.trim() });
          mission.lastActionAt = now;
        }
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          mission,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'delete_mission': {
        const id = String(body.id || '');
        state.missions = state.missions.filter((m) => m.id !== id);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'save_automation': {
        const raw = (body.automation || body) as Partial<ClawAutomation>;
        const name = String(raw.name || '').trim();
        if (!name) {
          return NextResponse.json(
            { ok: false, error: 'Automation name is required.' },
            { status: 400 }
          );
        }

        const existingIndex = raw.id
          ? state.automations.findIndex((a) => a.id === raw.id)
          : -1;

        const automation: ClawAutomation = {
          id: existingIndex >= 0 ? state.automations[existingIndex].id : `auto-${Date.now()}`,
          name,
          description: String(raw.description || '').trim(),
          scheduleTimeIst: String(raw.scheduleTimeIst || '09:30').trim(),
          days:
            Array.isArray(raw.days) && raw.days.length > 0
              ? raw.days
              : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          type: raw.type || 'custom_prompt',
          targetPhones: Array.isArray(raw.targetPhones)
            ? raw.targetPhones.map((p) => String(p).replace(/\D/g, '')).filter(Boolean)
            : [state.settings.ownerPhone].filter(Boolean),
          prompt: String(raw.prompt || '').trim(),
          active: typeof raw.active === 'boolean' ? raw.active : true,
          lastRunDateIst:
            existingIndex >= 0 ? state.automations[existingIndex].lastRunDateIst : undefined,
        };

        if (existingIndex >= 0) {
          state.automations[existingIndex] = automation;
        } else {
          state.automations.unshift(automation);
        }

        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          automation,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'toggle_automation': {
        const id = String(body.id || '');
        const automation = state.automations.find((a) => a.id === id);
        if (!automation) {
          return NextResponse.json(
            { ok: false, error: 'Automation not found.' },
            { status: 404 }
          );
        }
        automation.active =
          typeof body.active === 'boolean' ? body.active : !automation.active;
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          automation,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'delete_automation': {
        const id = String(body.id || '');
        state.automations = state.automations.filter((a) => a.id !== id);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'resolve_approval': {
        const id = String(body.id || '');
        const decisionRaw = String(
          body.decision || (body.approved === true ? 'approve' : body.approved === false ? 'reject' : '')
        ).toLowerCase();

        const draft = state.approvals.find((a) => a.id === id);
        if (!draft) {
          return NextResponse.json(
            { ok: false, error: 'Approval draft not found.' },
            { status: 404 }
          );
        }

        if (typeof body.message === 'string' && body.message.trim()) {
          draft.message = body.message.trim();
        }
        if (typeof body.targetPhone === 'string' && body.targetPhone.trim()) {
          draft.targetPhone = body.targetPhone.replace(/\D/g, '');
        }

        if (decisionRaw === 'reject' || decisionRaw === 'rejected' || decisionRaw === 'discard') {
          draft.status = 'rejected';
          draft.resolvedAt = now;
          draft.error = undefined;
          saveWorkspace(state, userId);
          return NextResponse.json({
            ok: true,
            draft,
            workspace: sanitizeWorkspaceForClient(state),
            stats: buildWorkspaceStats(state),
          });
        }

        if (decisionRaw === 'approve' || decisionRaw === 'approved' || decisionRaw === 'send') {
          if (state.settings.globalSendPolicy === 'never') {
            return NextResponse.json(
              {
                ok: false,
                error: 'Sending is paused in Permissions',
                workspace: sanitizeWorkspaceForClient(state),
                stats: buildWorkspaceStats(state),
              },
              { status: 403 }
            );
          }

          const idemKey = draft.idempotencyKey || draft.id;
          if (!state.sentIdempotencyKeys || typeof state.sentIdempotencyKeys !== 'object') {
            state.sentIdempotencyKeys = {};
          }
          if (state.sentIdempotencyKeys[idemKey] || draft.status === 'approved_sent') {
            draft.status = 'approved_sent';
            saveWorkspace(state, userId);
            return NextResponse.json({
              ok: true,
              duplicatePrevented: true,
              draft,
              workspace: sanitizeWorkspaceForClient(state),
              stats: buildWorkspaceStats(state),
            });
          }

          let sendResult: { ok: boolean; error?: string };
          if (draft.channel === 'email' && draft.targetEmail) {
            sendResult = await sendGmailMessage(
              state,
              {
                to: draft.targetEmail,
                cc: draft.cc,
                subject: draft.subject || 'Message from Qone',
                body: draft.message,
                threadId: draft.threadId,
                inReplyTo: draft.inReplyTo,
              },
              userId
            );
          } else if (draft.channel === 'whatsapp_status') {
            const stRes = await callWorkerEndpoint(
              'post-status',
              { userId, text: draft.message },
              20000
            );
            sendResult = { ok: stRes.ok, error: stRes.error };
          } else {
            sendResult = await dispatchWhatsAppSend(draft.targetPhone, draft.message, userId, {
              mentionPhones: draft.mentionPhones,
              quotedMessageId: draft.quotedMessageId,
              quotedText: draft.quotedText,
              quotedFromMe: draft.quotedFromMe,
            });
          }
          draft.resolvedAt = now;
          if (sendResult.ok) {
            draft.status = 'approved_sent';
            draft.error = undefined;
            state.sentIdempotencyKeys[idemKey] = now;
            const idemKeys = Object.keys(state.sentIdempotencyKeys);
            if (idemKeys.length > 250) {
              for (const oldKey of idemKeys.slice(0, idemKeys.length - 250)) {
                delete state.sentIdempotencyKeys[oldKey];
              }
            }
          } else {
            draft.status = 'failed';
            draft.error = sendResult.error;
          }
          saveWorkspace(state, userId);
          return NextResponse.json({
            ok: sendResult.ok,
            draft,
            sendResult,
            error: sendResult.error,
            workspace: sanitizeWorkspaceForClient(state),
            stats: buildWorkspaceStats(state),
          });
        }

        return NextResponse.json(
          { ok: false, error: 'decision must be "approve" or "reject".' },
          { status: 400 }
        );
      }

      case 'add_vault_login': {
        const raw = (body.login || body) as {
          alias?: string;
          origin?: string;
          username?: string;
          password?: string;
        };
        const alias = String(raw.alias || '').trim();
        const rawOrigin = String(raw.origin || '').trim();
        const normalizedOrigin = normalizeVaultOrigin(rawOrigin) || rawOrigin;
        const username = String(raw.username || '').trim();
        const password = String(raw.password || '');
        if (!alias || !normalizedOrigin || !username) {
          return NextResponse.json(
            { ok: false, error: 'Alias, valid origin URL, and username are required.' },
            { status: 400 }
          );
        }
        const passwordMasked = password
          ? '•'.repeat(Math.min(Math.max(password.length, 6), 12))
          : '••••••••';
        const login: VaultLogin = {
          id: `vault-${Date.now()}`,
          alias,
          origin: normalizedOrigin,
          username,
          passwordMasked,
          passwordEncrypted: password ? encryptVaultSecret(password) : undefined,
          createdAt: now,
        };
        state.vaultLogins.unshift(login);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          login: {
            id: login.id,
            alias: login.alias,
            origin: login.origin,
            username: login.username,
            passwordMasked: login.passwordMasked,
            hasEncryptedSecret: Boolean(login.passwordEncrypted),
            createdAt: login.createdAt,
          },
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'delete_vault_login': {
        const id = String(body.id || '');
        state.vaultLogins = state.vaultLogins.filter((v) => v.id !== id);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'disconnect_google': {
        const { previousEmail } = disconnectGoogleAccount(state, userId);
        return NextResponse.json({
          ok: true,
          disconnectedEmail: previousEmail || null,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'reclassify_promos': {
        const ownerDigits = (state.settings.ownerPhone || '').replace(/[^\d]/g, '');
        let markedPromo = 0;
        let activeHuman = 0;
        for (const chat of state.chats || []) {
          if (chat.archived) {
            chat.triage = 'later';
            continue;
          }
          if (isBusinessLeadAlertChat(chat.name, chat.phone, chat.lastMessage)) {
            chat.isPromotional = false;
            chat.triage = 'later';
            activeHuman++;
          } else if (isPromotionalChat(chat, ownerDigits)) {
            chat.isPromotional = true;
            chat.triage = 'later';
            markedPromo++;
          } else {
            chat.isPromotional = false;
            activeHuman++;
          }
        }
        // Clean out legacy paused Sample Vendor demo mission if present
        state.missions = (state.missions || []).filter(
          (m) => !(m.id === 'mission-demo-1' && m.targetName === 'Sample Vendor' && m.status === 'paused')
        );
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          markedPromo,
          activeHuman,
          stats: buildWorkspaceStats(state),
        });
      }

      case 'toggle_app': {
        const id = String(body.id || '');
        const app = state.connectedApps.find((a) => a.id === id);
        if (!app) {
          return NextResponse.json({ ok: false, error: 'App not found.' }, { status: 404 });
        }
        const nextConnected = typeof body.connected === 'boolean' ? body.connected : !app.connected;
        const googleIds = new Set(['app-gmail', 'app-gcal', 'app-gdrive', 'app-gsheets', 'app-gcontacts']);
        if (!nextConnected && googleIds.has(id)) {
          disconnectGoogleAccount(state, userId);
          return NextResponse.json({
            ok: true,
            app,
            workspace: sanitizeWorkspaceForClient(state),
            stats: buildWorkspaceStats(state),
          });
        }
        app.connected = nextConnected;
        app.connectedAt = app.connected ? now : undefined;
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          app,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'add_custom_app': {
        const raw = (body.app || body) as {
          name?: string;
          endpointUrl?: string;
          description?: string;
        };
        const name = String(raw.name || '').trim();
        const endpointUrl = String(raw.endpointUrl || '').trim();
        const description = String(raw.description || '').trim();
        if (!name || !endpointUrl) {
          return NextResponse.json(
            { ok: false, error: 'App name and endpointUrl are required.' },
            { status: 400 }
          );
        }
        const app: ConnectedApp = {
          id: `app-custom-${Date.now()}`,
          name,
          category: 'Custom MCP',
          description: description || `Custom MCP endpoint (${endpointUrl})`,
          connected: true,
          endpointUrl,
          connectedAt: now,
        };
        state.connectedApps.push(app);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          app,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'delete_app': {
        const id = String(body.id || '');
        state.connectedApps = state.connectedApps.filter((a) => a.id !== id);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'create_mcp_client': {
        const clientName = String(body.clientName || '').trim();
        const rawScope = String(body.scope || 'read_only');
        const scope: McpScope = rawScope === 'read_write' ? 'read_write' : 'read_only';
        if (!clientName) {
          return NextResponse.json(
            { ok: false, error: 'clientName is required.' },
            { status: 400 }
          );
        }
        const token = `qclaw_mcp_${crypto.randomBytes(24).toString('hex')}`;
        const client: McpClientGrant = {
          id: `mcp-${Date.now()}`,
          clientName,
          scope,
          token,
          createdAt: now,
        };
        state.mcpClients.unshift(client);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          client,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'revoke_mcp_client': {
        const id = String(body.id || '');
        state.mcpClients = state.mcpClients.filter((c) => c.id !== id);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'save_assistant_skill': {
        const raw = (body.skill || body) as Partial<AssistantSkill>;
        const name = String(raw.name || '').trim();
        const description = String(raw.description || '').trim();
        const instructions = String(raw.instructions || '').trim();
        if (!name || !instructions) {
          return NextResponse.json(
            { ok: false, error: 'Skill name and instructions are required.' },
            { status: 400 }
          );
        }

        const existingIndex = raw.id
          ? state.assistantSkills.findIndex((s) => s.id === raw.id)
          : -1;

        const skill: AssistantSkill = {
          id: existingIndex >= 0 ? state.assistantSkills[existingIndex].id : `skill-${Date.now()}`,
          name,
          type: existingIndex >= 0 ? state.assistantSkills[existingIndex].type : 'custom',
          description,
          instructions,
          enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
          updatedAt: now,
        };

        if (existingIndex >= 0) {
          state.assistantSkills[existingIndex] = skill;
        } else {
          state.assistantSkills.unshift(skill);
        }

        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          skill,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'toggle_assistant_skill': {
        const id = String(body.id || '');
        const skill = state.assistantSkills.find((s) => s.id === id);
        if (!skill) {
          return NextResponse.json(
            { ok: false, error: 'Assistant skill not found.' },
            { status: 404 }
          );
        }
        skill.enabled = typeof body.enabled === 'boolean' ? body.enabled : !skill.enabled;
        skill.updatedAt = now;
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          skill,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'delete_assistant_skill': {
        const id = String(body.id || '');
        state.assistantSkills = state.assistantSkills.filter((s) => s.id !== id);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'update_hard_rules': {
        if (!Array.isArray(body.hardRules)) {
          return NextResponse.json(
            { ok: false, error: 'hardRules must be an array of strings.' },
            { status: 400 }
          );
        }
        state.settings.hardRules = body.hardRules
          .map((r) => String(r).trim())
          .filter(Boolean);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          hardRules: state.settings.hardRules,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'toggle_matter_done': {
        const matterId = String(body.matterId || body.id || '');
        const done = Boolean(body.done);
        state.matters = (state.matters || []).map((m) =>
          m.id === matterId ? { ...m, done } : m
        );
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'set_chat_done': {
        const chatId = String(body.chatId || body.id || '');
        const chat = state.chats.find((c) => c.id === chatId);
        if (!chat) {
          return NextResponse.json({ ok: false, error: 'Chat not found.' }, { status: 404 });
        }
        chat.taskDone = typeof body.done === 'boolean' ? body.done : !chat.taskDone;
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          chat,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'snooze_chat': {
        const chatId = String(body.chatId || body.id || '');
        const chat = state.chats.find((c) => c.id === chatId);
        if (!chat) {
          return NextResponse.json({ ok: false, error: 'Chat not found.' }, { status: 404 });
        }
        chat.snoozedUntil =
          typeof body.snoozedUntil === 'string' && body.snoozedUntil.trim()
            ? body.snoozedUntil.trim()
            : undefined;
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          chat,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'save_team_member': {
        const member = body.member as TeamMemberRole | undefined;
        if (!member?.name?.trim()) {
          return NextResponse.json({ ok: false, error: 'Team member name is required.' }, { status: 400 });
        }
        if (!Array.isArray(state.teamDirectory)) state.teamDirectory = [];
        const id = member.id || `team-${Date.now()}`;
        state.teamDirectory = [
          { ...member, id, phone: (member.phone || '').replace(/\D/g, '') },
          ...state.teamDirectory.filter((t) => t.id !== id),
        ];
        saveWorkspace(state, userId);
        return NextResponse.json({ ok: true, workspace: sanitizeWorkspaceForClient(state), stats: buildWorkspaceStats(state) });
      }

      case 'delete_team_member': {
        const id = String(body.id || '');
        state.teamDirectory = (state.teamDirectory || []).filter((t) => t.id !== id);
        saveWorkspace(state, userId);
        return NextResponse.json({ ok: true, workspace: sanitizeWorkspaceForClient(state), stats: buildWorkspaceStats(state) });
      }

      case 'save_n8n_workflow': {
        const wf = body.workflow as N8nWorkflowSkill | undefined;
        if (!wf?.name?.trim() || !wf?.webhookUrl?.trim()) {
          return NextResponse.json({ ok: false, error: 'Workflow name and webhookUrl are required.' }, { status: 400 });
        }
        if (!Array.isArray(state.n8nWorkflows)) state.n8nWorkflows = [];
        const id = wf.id || `wf-${Date.now()}`;
        state.n8nWorkflows = [
          { ...wf, id, active: wf.active !== false, createdAt: wf.createdAt || now },
          ...state.n8nWorkflows.filter((w) => w.id !== id),
        ];
        saveWorkspace(state, userId);
        return NextResponse.json({ ok: true, workspace: sanitizeWorkspaceForClient(state), stats: buildWorkspaceStats(state) });
      }

      case 'delete_n8n_workflow': {
        const id = String(body.id || '');
        state.n8nWorkflows = (state.n8nWorkflows || []).filter((w) => w.id !== id);
        saveWorkspace(state, userId);
        return NextResponse.json({ ok: true, workspace: sanitizeWorkspaceForClient(state), stats: buildWorkspaceStats(state) });
      }

      case 'generate_flow_api_key': {
        state.settings.qoneFlowApiKey = `qf_${crypto.randomBytes(18).toString('hex')}`;
        saveWorkspace(state, userId);
        return NextResponse.json({ ok: true, workspace: sanitizeWorkspaceForClient(state), stats: buildWorkspaceStats(state) });
      }

      case 'update_billing': {
        const plan = (body.plan as 'free' | 'starter' | 'pro' | 'agency') || 'pro';
        if (!state.billing) {
          state.billing = {
            plan,
            status: 'active',
            referralCode: `QONE-${userId.slice(0, 5).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`,
            referralsCount: 0,
            freeMonthsEarned: 0,
          };
        } else {
          state.billing.plan = plan;
          state.billing.status = 'active';
        }
        if (state.usage) {
          state.usage.dailyLimit = plan === 'agency' ? 5000 : plan === 'pro' ? 1500 : plan === 'starter' ? 500 : 100;
        }
        saveWorkspace(state, userId);
        return NextResponse.json({ ok: true, workspace: sanitizeWorkspaceForClient(state), stats: buildWorkspaceStats(state) });
      }

      case 'sync_commitments': {
        const res = await syncCrossDayCommitments(state, { force: true });
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          ...res,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'add_commitment': {
        const raw = (body.commitment && typeof body.commitment === 'object' ? body.commitment : body) as {
          title?: string;
          summary?: string;
          chatId?: string;
          chatName?: string;
          bucket?: TriageBucket;
          dueAtIso?: string;
          dueLabel?: string;
        };
        const title = String(raw.title || '').trim().slice(0, 120);
        if (!title) {
          return NextResponse.json(
            { ok: false, error: 'Commitment title is required.' },
            { status: 400 }
          );
        }
        const summary = String(raw.summary || title).trim().slice(0, 240);
        const requestedChatId = String(raw.chatId || '').trim();
        const requestedChatName = String(raw.chatName || '').trim();
        const matchedChat =
          (requestedChatId && state.chats.find((c) => c.id === requestedChatId)) ||
          (requestedChatName &&
            state.chats.find((c) => c.name.toLowerCase() === requestedChatName.toLowerCase())) ||
          undefined;
        const bucket: TriageBucket =
          raw.bucket === 'waiting' || raw.bucket === 'later' ? raw.bucket : 'needs_you';
        const validDueIso =
          raw.dueAtIso && !Number.isNaN(Date.parse(String(raw.dueAtIso)))
            ? new Date(String(raw.dueAtIso)).toISOString()
            : undefined;
        const dueLabel =
          typeof raw.dueLabel === 'string' && raw.dueLabel.trim()
            ? raw.dueLabel.trim().slice(0, 40)
            : validDueIso
              ? new Date(validDueIso).toLocaleString('en-IN', {
                  timeZone: 'Asia/Kolkata',
                  day: 'numeric',
                  month: 'short',
                  hour: 'numeric',
                  minute: '2-digit',
                  hour12: true,
                })
              : undefined;

        const commitment: ClawMatter = {
          id: `cmt-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
          title,
          summary,
          chatId: matchedChat?.id || requestedChatId || 'manual',
          chatName: matchedChat?.name || requestedChatName || 'General',
          ...(matchedChat?.avatarUrl ? { avatarUrl: matchedChat.avatarUrl } : {}),
          bucket,
          ...(dueLabel ? { dueLabel } : {}),
          ...(validDueIso ? { dueAtIso: validDueIso } : {}),
          done: false,
          updatedAt: now,
        };
        if (!Array.isArray(state.matters)) state.matters = [];
        state.matters.unshift(commitment);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          commitment,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'snooze_commitment': {
        const id = String(body.id || body.matterId || '').trim();
        if (!id) {
          return NextResponse.json(
            { ok: false, error: 'Commitment id is required.' },
            { status: 400 }
          );
        }
        const matter = (state.matters || []).find((m) => m.id === id);
        if (!matter) {
          return NextResponse.json(
            { ok: false, error: 'Commitment not found.' },
            { status: 404 }
          );
        }
        const nextDueIso =
          typeof body.dueAtIso === 'string' &&
          body.dueAtIso.trim() &&
          !Number.isNaN(Date.parse(body.dueAtIso.trim()))
            ? new Date(body.dueAtIso.trim()).toISOString()
            : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

        matter.dueAtIso = nextDueIso;
        matter.dueLabel =
          typeof body.dueLabel === 'string' && body.dueLabel.trim()
            ? body.dueLabel.trim().slice(0, 40)
            : new Date(nextDueIso).toLocaleString('en-IN', {
                timeZone: 'Asia/Kolkata',
                day: 'numeric',
                month: 'short',
                hour: 'numeric',
                minute: '2-digit',
                hour12: true,
              });
        matter.nudgedAt = undefined;
        matter.updatedAt = now;
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          commitment: matter,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'list_exposed_secrets': {
        const warnings = getActiveExposedSecretWarnings(state);
        return NextResponse.json({
          ok: true,
          warnings,
        });
      }

      case 'dismiss_exposed_secret': {
        const secretId = String(body.secretId || body.id || '').trim();
        if (!secretId) {
          return NextResponse.json(
            { ok: false, error: 'secretId is required.' },
            { status: 400 }
          );
        }
        if (!Array.isArray(state.acknowledgedSecretIds)) {
          state.acknowledgedSecretIds = [];
        }
        if (!state.acknowledgedSecretIds.includes(secretId)) {
          state.acknowledgedSecretIds.push(secretId);
        }
        saveWorkspace(state, userId);
        const warnings = getActiveExposedSecretWarnings(state);
        return NextResponse.json({
          ok: true,
          warnings,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'save_watch_rule': {
        const raw = (
          body.rule && typeof body.rule === 'object'
            ? body.rule
            : body.watchRule && typeof body.watchRule === 'object'
              ? body.watchRule
              : body
        ) as Partial<WatchRule> & { sheetName?: string; note?: string; replyHint?: string };

        const triggerType: WatchRule['triggerType'] =
          raw.triggerType === 'sender' ||
          raw.triggerType === 'media_document' ||
          raw.triggerType === 'any_inbound'
            ? raw.triggerType
            : 'keyword';

        const actionType: WatchRule['actionType'] =
          raw.actionType === 'save_to_wiki' ||
          raw.actionType === 'log_to_sheet' ||
          raw.actionType === 'auto_draft'
            ? raw.actionType
            : 'alert_owner';

        const matchValue = String(raw.matchValue || '').trim();
        if ((triggerType === 'keyword' || triggerType === 'sender') && !matchValue) {
          return NextResponse.json(
            { ok: false, error: 'matchValue is required for keyword or sender watch rules.' },
            { status: 400 }
          );
        }

        const name =
          String(raw.name || '').trim() ||
          `Watch: ${(matchValue || triggerType).slice(0, 32)}`;

        if (!Array.isArray(state.watchRules)) state.watchRules = [];
        const existingIndex = raw.id
          ? state.watchRules.findIndex((r) => r.id === raw.id)
          : -1;
        const existing = existingIndex >= 0 ? state.watchRules[existingIndex] : undefined;

        const rawConfig = raw.actionConfig || {};
        const sheetName = String(rawConfig.sheetName ?? raw.sheetName ?? '').trim();
        const note = String(rawConfig.note ?? raw.note ?? '').trim();
        const replyHint = String(rawConfig.replyHint ?? raw.replyHint ?? '').trim();
        const actionConfig =
          sheetName || note || replyHint
            ? {
                ...(sheetName ? { sheetName } : {}),
                ...(note ? { note } : {}),
                ...(replyHint ? { replyHint } : {}),
              }
            : undefined;

        const rule: WatchRule = {
          id: existing ? existing.id : `watch-${Date.now().toString(36)}`,
          name,
          triggerType,
          matchValue,
          actionType,
          ...(actionConfig ? { actionConfig } : {}),
          active: typeof raw.active === 'boolean' ? raw.active : existing ? existing.active : true,
          triggerCount: existing ? existing.triggerCount : 0,
          ...(existing?.lastTriggeredAt ? { lastTriggeredAt: existing.lastTriggeredAt } : {}),
          createdAt: existing ? existing.createdAt : now,
        };

        if (existingIndex >= 0) {
          state.watchRules[existingIndex] = rule;
        } else {
          state.watchRules.unshift(rule);
        }

        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          rule,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'toggle_watch_rule': {
        const id = String(body.id || '').trim();
        const rule = (state.watchRules || []).find((r) => r.id === id);
        if (!rule) {
          return NextResponse.json(
            { ok: false, error: 'Watch rule not found.' },
            { status: 404 }
          );
        }
        rule.active = typeof body.active === 'boolean' ? body.active : !rule.active;
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          rule,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'delete_watch_rule': {
        const id = String(body.id || '').trim();
        state.watchRules = (state.watchRules || []).filter((r) => r.id !== id);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'get_calendar_free_slots': {
        const dateIso = typeof body.dateIso === 'string' ? body.dateIso.trim() : undefined;
        const daysAhead =
          body.daysAhead !== undefined && Number.isFinite(Number(body.daysAhead))
            ? Number(body.daysAhead)
            : undefined;
        const durationMinutes =
          body.durationMinutes !== undefined && Number.isFinite(Number(body.durationMinutes))
            ? Number(body.durationMinutes)
            : undefined;
        const workStartHourIst =
          body.workStartHourIst !== undefined && Number.isFinite(Number(body.workStartHourIst))
            ? Number(body.workStartHourIst)
            : undefined;
        const workEndHourIst =
          body.workEndHourIst !== undefined && Number.isFinite(Number(body.workEndHourIst))
            ? Number(body.workEndHourIst)
            : undefined;

        const res = await findCalendarFreeSlots(
          state,
          { dateIso, daysAhead, durationMinutes, workStartHourIst, workEndHourIst },
          userId
        );
        return NextResponse.json({
          ok: res.ok,
          freeSlots: res.freeSlots || [],
          conflicts: res.conflicts || [],
          ...(res.error ? { error: res.error } : {}),
        });
      }

      case 'stage_whatsapp_status': {
        if (state.settings.globalSendPolicy === 'never') {
          return NextResponse.json(
            {
              ok: false,
              error: 'Sending is paused in Permissions',
              workspace: sanitizeWorkspaceForClient(state),
              stats: buildWorkspaceStats(state),
            },
            { status: 403 }
          );
        }
        const text = String(body.text || body.message || '').trim();
        if (!text) {
          return NextResponse.json(
            { ok: false, error: 'Status text is required.' },
            { status: 400 }
          );
        }
        const idempotencyKey =
          typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
            ? body.idempotencyKey.trim()
            : `status-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
        const draft: ApprovalDraft = {
          id: `status-${Date.now()}`,
          channel: 'whatsapp_status',
          targetPhone: 'status@broadcast',
          targetName: 'WhatsApp Status (24h)',
          message: text,
          reason: String(body.reason || 'WhatsApp Status update (approval-first)').trim(),
          source: 'web_agent',
          status: 'pending',
          idempotencyKey,
          createdAt: now,
        };
        state.approvals.unshift(draft);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          draft,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'ignore_chat': {
        const chatId = String(body.chatId || body.id || '').trim();
        const phoneQuery = String(body.phone || '').replace(/\D/g, '');
        const chat =
          (chatId && state.chats.find((c) => c.id === chatId)) ||
          (phoneQuery.length >= 10 &&
            state.chats.find((c) => c.phone.replace(/\D/g, '').endsWith(phoneQuery.slice(-10)))) ||
          undefined;
        if (!chat) {
          return NextResponse.json({ ok: false, error: 'Chat not found.' }, { status: 404 });
        }
        chat.permission = 'read_only';
        chat.taskDone = true;
        chat.triage = 'later';
        let closedMattersCount = 0;
        for (const matter of state.matters || []) {
          if (matter.chatId === chat.id && !matter.done) {
            matter.done = true;
            matter.resolvedAt = now;
            closedMattersCount++;
          }
        }
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          chat,
          closedMattersCount,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'unignore_chat': {
        const chatId = String(body.chatId || body.id || '').trim();
        const phoneQuery = String(body.phone || '').replace(/\D/g, '');
        const chat =
          (chatId && state.chats.find((c) => c.id === chatId)) ||
          (phoneQuery.length >= 10 &&
            state.chats.find((c) => c.phone.replace(/\D/g, '').endsWith(phoneQuery.slice(-10)))) ||
          undefined;
        if (!chat) {
          return NextResponse.json({ ok: false, error: 'Chat not found.' }, { status: 404 });
        }
        chat.permission = 'read_write';
        chat.taskDone = false;
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          chat,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'update_mobile_prefs': {
        const incoming = (
          body.prefs && typeof body.prefs === 'object'
            ? body.prefs
            : body.mobilePrefs && typeof body.mobilePrefs === 'object'
              ? body.mobilePrefs
              : null
        ) as Partial<MobileAppPrefs> | null;
        if (!incoming) {
          return NextResponse.json(
            { ok: false, error: 'prefs object is required.' },
            { status: 400 }
          );
        }
        const next: MobileAppPrefs = { ...(state.mobilePrefs || {}) };
        if (typeof incoming.biometricLockEnabled === 'boolean') {
          next.biometricLockEnabled = incoming.biometricLockEnabled;
        }
        if (typeof incoming.notifyApprovals === 'boolean') {
          next.notifyApprovals = incoming.notifyApprovals;
        }
        if (typeof incoming.notifyDeadlines === 'boolean') {
          next.notifyDeadlines = incoming.notifyDeadlines;
        }
        if (typeof incoming.notifySecrets === 'boolean') {
          next.notifySecrets = incoming.notifySecrets;
        }
        if (typeof incoming.notifyUrgentChats === 'boolean') {
          next.notifyUrgentChats = incoming.notifyUrgentChats;
        }
        if (typeof incoming.quietHoursStartIst === 'string') {
          next.quietHoursStartIst = incoming.quietHoursStartIst.trim() || undefined;
        }
        if (typeof incoming.quietHoursEndIst === 'string') {
          next.quietHoursEndIst = incoming.quietHoursEndIst.trim() || undefined;
        }
        state.mobilePrefs = next;
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          prefs: state.mobilePrefs,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'get_relationship_radar': {
        const limit =
          body.limit !== undefined && Number.isFinite(Number(body.limit))
            ? Number(body.limit)
            : undefined;
        const onlyAtRisk = body.onlyAtRisk === true;
        const radar = buildRelationshipRadar(state, { limit, onlyAtRisk });
        return NextResponse.json({
          ok: true,
          radar,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'generate_commute_briefing': {
        const res = await generateCommuteAudioBriefing(state, userId, {
          sendToWhatsApp: Boolean(body.sendToWhatsApp),
          voice: typeof body.voice === 'string' ? body.voice : undefined,
        });
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: res.ok,
          briefing: res.record,
          ...(res.error ? { error: res.error } : {}),
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'generate_negotiation_options': {
        const res = await generateNegotiationOptions(state, {
          targetNameOrPhone: String(body.targetNameOrPhone || ''),
          objectionContext: body.objectionContext ? String(body.objectionContext) : undefined,
          floorPriceHint: body.floorPriceHint ? String(body.floorPriceHint) : undefined,
        });
        return NextResponse.json({
          ...res,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'scan_expense_ledger': {
        const res = await scanExpenseLedger(state, {
          daysBack: Number(body.daysBack) || 60,
          includeGmail: body.includeGmail !== false,
          userId,
        });
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          ...res,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'sync_ledger_to_sheet': {
        const res = await syncLedgerToGoogleSheet(
          state,
          userId,
          typeof body.sheetName === 'string' ? body.sheetName : undefined
        );
        return NextResponse.json({
          ...res,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'build_person_dossier': {
        const res = await buildPersonDossier(state, String(body.query || ''), userId);
        return NextResponse.json({
          ...res,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'enable_focus_shield': {
        const focusShield = activateFocusShield(state, {
          durationMinutes: Number(body.durationMinutes) || 60,
          label: typeof body.label === 'string' ? body.label : undefined,
          vipPhones: Array.isArray(body.vipPhones) ? body.vipPhones.map(String) : undefined,
          vipNamesOrPhones: Array.isArray(body.vipNamesOrPhones)
            ? body.vipNamesOrPhones.map(String)
            : undefined,
          autoAckMessage:
            typeof body.autoAckMessage === 'string' ? body.autoAckMessage : undefined,
        });
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          focusShield,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'disable_focus_shield': {
        const { heldMessages, catchUpSummary } = deactivateFocusShield(state);
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          heldMessages,
          heldCount: heldMessages.length,
          catchUpSummary,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'dispatch_phone_task': {
        const validApps = new Set<PhoneActionTask['app']>([
          'redbus',
          'swiggy',
          'zomato',
          'blinkit',
          'uber',
          'amazon',
          'irctc',
          'maps',
          'upi',
          'dialer',
          'web',
        ]);
        const rawApp = String(body.app || 'web').trim().toLowerCase() as PhoneActionTask['app'];
        const app: PhoneActionTask['app'] = validApps.has(rawApp) ? rawApp : 'web';
        const title = String(body.title || `Open ${app.toUpperCase()}`).trim();
        const description = String(body.description || body.query || title).trim();
        const task = createPhoneActionTask(state, {
          app,
          title,
          description,
          query: typeof body.query === 'string' ? body.query : undefined,
          customUrl: typeof body.customUrl === 'string' ? body.customUrl : undefined,
        });
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          task,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'update_phone_task': {
        const id = String(body.id || '').trim();
        const status = String(body.status || '').trim() as PhoneActionTask['status'];
        if (!id || !['pending', 'opened', 'completed', 'dismissed'].includes(status)) {
          return NextResponse.json(
            { ok: false, error: 'Valid phone task id and status are required.' },
            { status: 400 }
          );
        }
        const task = (state.phoneTasks || []).find((t) => t.id === id);
        if (!task) {
          return NextResponse.json({ ok: false, error: 'Phone task not found.' }, { status: 404 });
        }
        task.status = status;
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          task,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'create_phone_automation_job': {
        const raw = (
          body.job && typeof body.job === 'object' ? body.job : body
        ) as {
          app?: string;
          goal?: string;
          targetPackage?: string;
          maxSteps?: number;
        };
        const goal = String(raw.goal || '').trim();
        if (!goal) {
          return NextResponse.json(
            { ok: false, error: 'goal is required to create a phone automation job.' },
            { status: 400 }
          );
        }
        const app = String(raw.app || '').trim() || 'app';
        const targetPackage =
          typeof raw.targetPackage === 'string' && raw.targetPackage.trim()
            ? raw.targetPackage.trim()
            : undefined;
        const maxSteps =
          raw.maxSteps !== undefined && Number.isFinite(Number(raw.maxSteps))
            ? Number(raw.maxSteps)
            : undefined;

        const job = createPhoneAutomationJob(state, {
          app,
          goal,
          targetPackage,
          maxSteps,
        });
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          job,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'cancel_phone_automation_job': {
        const jobId = String(body.jobId || body.id || '').trim();
        const jobs = Array.isArray(state.phoneAutomationJobs) ? state.phoneAutomationJobs : [];
        let cancelledCount = 0;

        if (jobId) {
          const target = jobs.find((j) => j.id === jobId);
          if (!target) {
            return NextResponse.json(
              { ok: false, error: 'Phone automation job not found.' },
              { status: 404 }
            );
          }
          if (
            target.status === 'queued' ||
            target.status === 'running' ||
            target.status === 'awaiting_payment'
          ) {
            target.status = 'cancelled';
            target.lastActionNote = 'Cancelled from workspace';
            target.updatedAt = now;
            cancelledCount++;
          }
        } else {
          for (const j of jobs) {
            if (j && (j.status === 'queued' || j.status === 'running')) {
              j.status = 'cancelled';
              j.lastActionNote = 'Cancelled from workspace';
              j.updatedAt = now;
              cancelledCount++;
            }
          }
        }

        if (cancelledCount > 0) {
          saveWorkspace(state, userId);
        }
        return NextResponse.json({
          ok: true,
          cancelledCount,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'update_location': {
        const raw = (
          body.location && typeof body.location === 'object' ? body.location : body
        ) as Record<string, unknown>;
        const rawLat = raw.lat;
        const rawLng = raw.lng;
        const lat =
          rawLat !== undefined && rawLat !== null && rawLat !== '' ? Number(rawLat) : Number.NaN;
        const lng =
          rawLng !== undefined && rawLng !== null && rawLng !== '' ? Number(rawLng) : Number.NaN;

        if (
          !Number.isFinite(lat) ||
          !Number.isFinite(lng) ||
          lat < -90 ||
          lat > 90 ||
          lng < -180 ||
          lng > 180
        ) {
          return NextResponse.json(
            { ok: false, error: 'Valid numeric lat (-90..90) and lng (-180..180) are required.' },
            { status: 400 }
          );
        }

        const rawAcc = raw.accuracyMeters;
        const accNum =
          rawAcc !== undefined && rawAcc !== null && rawAcc !== '' ? Number(rawAcc) : Number.NaN;
        const accuracyMeters = Number.isFinite(accNum) && accNum >= 0 ? accNum : undefined;

        const rawSource = typeof raw.source === 'string' ? raw.source.trim() : '';
        const source: UserLocationSnapshot['source'] =
          rawSource === 'android_gps' || rawSource === 'web_gps' || rawSource === 'manual'
            ? rawSource
            : 'web_gps';

        const cleanStr = (v: unknown, max: number) =>
          typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

        const area = cleanStr(raw.area, 120);
        const city = cleanStr(raw.city, 120);
        const regionState = cleanStr(raw.state, 120);
        const postalCode = cleanStr(raw.postalCode, 32);
        const address = cleanStr(raw.address, 300);

        const location: UserLocationSnapshot = {
          lat,
          lng,
          ...(accuracyMeters !== undefined ? { accuracyMeters } : {}),
          ...(area ? { area } : {}),
          ...(city ? { city } : {}),
          ...(regionState ? { state: regionState } : {}),
          ...(postalCode ? { postalCode } : {}),
          ...(address ? { address } : {}),
          source,
          updatedAt: now,
        };

        state.lastKnownLocation = location;
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          location,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'clear_stale_approvals': {
        const rawMode = String(body.mode || 'stale').toLowerCase();
        const mode: 'stale' | 'automation' | 'all' =
          rawMode === 'automation' || rawMode === 'all' ? rawMode : 'stale';
        const olderThanHours = Math.max(1, Math.min(720, Number(body.olderThanHours) || 48));
        const thresholdMs = olderThanHours * 3_600_000;
        const nowMs = Date.now();
        let clearedCount = 0;

        for (const draft of state.approvals || []) {
          if (draft.status !== 'pending') continue;
          const ageMs = Math.max(0, nowMs - (Date.parse(draft.createdAt || '') || nowMs));
          const shouldClear =
            (mode === 'stale' && ageMs >= thresholdMs) ||
            (mode === 'automation' && draft.source === 'automation') ||
            mode === 'all';
          if (shouldClear) {
            draft.status = 'rejected';
            draft.resolvedAt = now;
            draft.error =
              mode === 'stale'
                ? `Auto-expired after ${olderThanHours}h without approval`
                : mode === 'automation'
                  ? 'Dismissed automation draft'
                  : 'Dismissed in bulk';
            clearedCount++;
          }
        }
        saveWorkspace(state, userId);
        return NextResponse.json({
          ok: true,
          clearedCount,
          workspace: sanitizeWorkspaceForClient(state),
          stats: buildWorkspaceStats(state),
        });
      }

      case 'reset_account': {
        if (body.confirm !== 'DELETE') {
          return NextResponse.json(
            { ok: false, error: 'Account reset requires confirm: "DELETE".' },
            { status: 400 }
          );
        }
        const fresh = resetWorkspace(userId);
        return NextResponse.json({
          ok: true,
          workspace: fresh,
          stats: buildWorkspaceStats(fresh),
        });
      }

      default:
        return NextResponse.json(
          { ok: false, error: `Unknown workspace action: "${action}"` },
          { status: 400 }
        );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Workspace mutation failed';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
