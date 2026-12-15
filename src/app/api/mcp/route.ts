import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { ApprovalDraft, ClawWorkspace, McpClientGrant } from '@/lib/types';

export const dynamic = 'force-dynamic';

const MCP_SERVER_INFO = {
  name: 'quantumclaw-mcp',
  version: '1.0.0',
  protocolVersion: '2024-11-05',
  description: 'QuantumClaw Executive WhatsApp Assistant MCP Server',
};

const MCP_TOOLS = [
  {
    name: 'list_chats',
    description: 'List non-blocked WhatsApp chats with triage bucket, permission, and last message.',
    requiredScope: 'read_only' as const,
    inputSchema: {
      type: 'object',
      properties: {
        triage: {
          type: 'string',
          enum: ['needs_you', 'waiting', 'later'],
          description: 'Optional triage filter.',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of chats to return (default 20).',
        },
      },
    },
  },
  {
    name: 'get_today_tasks',
    description: 'Get Today triage tasks: chats needing your reply, waiting commitments, and pending approval drafts.',
    requiredScope: 'read_only' as const,
    inputSchema: {
      type: 'object',
      properties: {
        includeDone: {
          type: 'boolean',
          description: 'Include chats already marked as done (default false).',
        },
      },
    },
  },
  {
    name: 'list_missions',
    description: 'List autonomous multi-day follow-up missions.',
    requiredScope: 'read_only' as const,
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['active', 'waiting_reply', 'completed', 'escalated', 'paused'],
          description: 'Optional mission status filter.',
        },
      },
    },
  },
  {
    name: 'draft_whatsapp_message',
    description: 'Create an approval-first WhatsApp outbound draft for a contact (requires read_write scope).',
    requiredScope: 'read_write' as const,
    inputSchema: {
      type: 'object',
      required: ['target', 'message'],
      properties: {
        target: {
          type: 'string',
          description: 'Contact name or phone number.',
        },
        phone: {
          type: 'string',
          description: 'Optional explicit target phone number.',
        },
        message: {
          type: 'string',
          description: 'Message text to draft.',
        },
        reason: {
          type: 'string',
          description: 'Optional context for why this draft is requested.',
        },
      },
    },
  },
];

const READ_ONLY_TOOLS = new Set(['list_chats', 'get_today_tasks', 'list_missions']);
const READ_WRITE_TOOLS = new Set(['draft_whatsapp_message']);

function extractBearerToken(req: NextRequest): string | null {
  const authHeader = req.headers.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function authenticateMcpClient(
  req: NextRequest,
  state: ClawWorkspace
): { ok: true; grant: McpClientGrant } | { ok: false; response: NextResponse } {
  const token = extractBearerToken(req);
  if (!token) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: 'Missing Authorization: Bearer <token> header.' },
        { status: 401 }
      ),
    };
  }
  const grant = state.mcpClients.find((c) => c.token === token);
  if (!grant) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: 'Invalid or revoked MCP bearer token.' },
        { status: 401 }
      ),
    };
  }
  return { ok: true, grant };
}

function executeMcpTool(
  toolName: string,
  args: Record<string, unknown>,
  state: ClawWorkspace,
  grant: McpClientGrant
): { status: number; ok: boolean; data?: unknown; error?: string } {
  if (!READ_ONLY_TOOLS.has(toolName) && !READ_WRITE_TOOLS.has(toolName)) {
    return { status: 404, ok: false, error: `Unknown MCP tool: "${toolName}"` };
  }

  if (READ_WRITE_TOOLS.has(toolName) && grant.scope !== 'read_write') {
    return {
      status: 403,
      ok: false,
      error: `Insufficient scope: "${toolName}" requires read_write access (current grant is read_only).`,
    };
  }

  switch (toolName) {
    case 'list_chats': {
      const triageFilter = typeof args.triage === 'string' ? args.triage : '';
      const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 100);
      const chats = state.chats
        .filter((c) => c.permission !== 'blocked')
        .filter((c) => (!triageFilter ? true : c.triage === triageFilter))
        .slice(0, limit)
        .map((c) => ({
          id: c.id,
          name: c.name,
          phone: c.phone,
          isGroup: c.isGroup,
          permission: c.permission,
          triage: c.triage,
          taskDone: Boolean(c.taskDone),
          snoozedUntil: c.snoozedUntil,
          commitmentNote: c.commitmentNote,
          lastMessage: c.lastMessage,
          lastDirection: c.lastDirection,
          lastTimestamp: c.lastTimestamp,
        }));
      return { status: 200, ok: true, data: { count: chats.length, chats } };
    }

    case 'get_today_tasks': {
      const includeDone = Boolean(args.includeDone);
      const allowedChats = state.chats.filter(
        (c) => c.permission !== 'blocked' && (includeDone || !c.taskDone)
      );
      const needsYou = allowedChats
        .filter((c) => c.triage === 'needs_you')
        .map((c) => ({
          id: c.id,
          name: c.name,
          phone: c.phone,
          commitmentNote: c.commitmentNote,
          lastMessage: c.lastMessage,
          snoozedUntil: c.snoozedUntil,
          taskDone: Boolean(c.taskDone),
        }));
      const waiting = allowedChats
        .filter((c) => c.triage === 'waiting')
        .map((c) => ({
          id: c.id,
          name: c.name,
          phone: c.phone,
          commitmentNote: c.commitmentNote,
          lastMessage: c.lastMessage,
          snoozedUntil: c.snoozedUntil,
          taskDone: Boolean(c.taskDone),
        }));
      const pendingApprovals = state.approvals
        .filter((a) => a.status === 'pending')
        .map((a) => ({
          id: a.id,
          targetName: a.targetName,
          targetPhone: a.targetPhone,
          message: a.message,
          reason: a.reason,
          createdAt: a.createdAt,
        }));

      return {
        status: 200,
        ok: true,
        data: {
          timezone: state.settings.timezone,
          needsYou,
          waiting,
          pendingApprovals,
        },
      };
    }

    case 'list_missions': {
      const statusFilter = typeof args.status === 'string' ? args.status : '';
      const missions = state.missions
        .filter((m) => (!statusFilter ? true : m.status === statusFilter))
        .map((m) => ({
          id: m.id,
          title: m.title,
          goal: m.goal,
          targetName: m.targetName,
          targetPhone: m.targetPhone,
          deadlineIst: m.deadlineIst,
          status: m.status,
          requireApproval: m.requireApproval,
          checkInIntervalHours: m.checkInIntervalHours,
          createdAt: m.createdAt,
        }));
      return { status: 200, ok: true, data: { count: missions.length, missions } };
    }

    case 'draft_whatsapp_message': {
      if (state.settings.globalSendPolicy === 'never') {
        return {
          status: 403,
          ok: false,
          error: 'Sending is paused in Permissions',
        };
      }

      const rawTarget = String(args.target || '').trim();
      const rawPhone = String(args.phone || '').replace(/\D/g, '');
      const message = String(args.message || '').trim();
      const reason = String(args.reason || `Drafted via MCP client "${grant.clientName}"`).trim();

      if ((!rawTarget && !rawPhone) || !message) {
        return {
          status: 400,
          ok: false,
          error: 'target (or phone) and message are required.',
        };
      }

      const targetLower = rawTarget.toLowerCase();
      const targetDigits = rawPhone || rawTarget.replace(/\D/g, '');
      const matchedChat = state.chats.find(
        (c) =>
          (targetDigits.length >= 7 &&
            c.phone.replace(/\D/g, '').endsWith(targetDigits.slice(-10))) ||
          (targetLower && c.name.toLowerCase() === targetLower) ||
          (targetLower.length >= 2 && c.name.toLowerCase().includes(targetLower))
      );

      if (matchedChat && matchedChat.permission === 'blocked') {
        return {
          status: 403,
          ok: false,
          error: `Blocked: "${matchedChat.name}" is blocked in chat permissions.`,
        };
      }

      if (matchedChat && matchedChat.permission === 'read_only') {
        return {
          status: 403,
          ok: false,
          error: `Read-only: "${matchedChat.name}" is set to read_only in chat permissions.`,
        };
      }

      const now = new Date().toISOString();
      const draft: ApprovalDraft = {
        id: `appr-${Date.now()}`,
        targetName: matchedChat?.name || rawTarget || targetDigits,
        targetPhone: matchedChat?.phone || targetDigits,
        message,
        reason,
        source: 'web_agent',
        status: 'pending',
        createdAt: now,
      };
      state.approvals.unshift(draft);

      return {
        status: 200,
        ok: true,
        data: {
          draft,
          note: 'Approval draft created. Owner approval is required before sending.',
        },
      };
    }

    default:
      return { status: 404, ok: false, error: `Unknown MCP tool: "${toolName}"` };
  }
}

export async function GET(req: NextRequest) {
  try {
    const state = getWorkspace();
    const auth = authenticateMcpClient(req, state);
    if (!auth.ok) return auth.response;

    auth.grant.lastUsedAt = new Date().toISOString();
    saveWorkspace(state);

    return NextResponse.json({
      ok: true,
      server: MCP_SERVER_INFO,
      client: {
        id: auth.grant.id,
        clientName: auth.grant.clientName,
        scope: auth.grant.scope,
        lastUsedAt: auth.grant.lastUsedAt,
      },
      tools: MCP_TOOLS,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'MCP metadata error';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const state = getWorkspace();
    const auth = authenticateMcpClient(req, state);
    if (!auth.ok) return auth.response;

    const body = (await req.json()) as Record<string, unknown>;
    const isJsonRpc = body.jsonrpc === '2.0' || typeof body.method === 'string';
    const rpcId = body.id ?? null;

    auth.grant.lastUsedAt = new Date().toISOString();

    if (isJsonRpc) {
      const method = String(body.method || '');
      if (method === 'initialize') {
        saveWorkspace(state);
        return NextResponse.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            protocolVersion: MCP_SERVER_INFO.protocolVersion,
            serverInfo: {
              name: MCP_SERVER_INFO.name,
              version: MCP_SERVER_INFO.version,
            },
            capabilities: {
              tools: {},
            },
          },
        });
      }

      if (method === 'tools/list') {
        saveWorkspace(state);
        return NextResponse.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            tools: MCP_TOOLS.map(({ name, description, inputSchema }) => ({
              name,
              description,
              inputSchema,
            })),
          },
        });
      }

      if (method === 'tools/call') {
        const params = (body.params || {}) as {
          name?: string;
          arguments?: Record<string, unknown>;
        };
        const toolName = String(params.name || '');
        const toolArgs =
          params.arguments && typeof params.arguments === 'object' ? params.arguments : {};

        const exec = executeMcpTool(toolName, toolArgs, state, auth.grant);
        saveWorkspace(state);

        if (!exec.ok) {
          return NextResponse.json(
            {
              jsonrpc: '2.0',
              id: rpcId,
              error: {
                code: exec.status === 403 ? -32003 : exec.status === 404 ? -32601 : -32602,
                message: exec.error || 'Tool execution failed',
              },
            },
            { status: exec.status }
          );
        }

        return NextResponse.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(exec.data, null, 2),
              },
            ],
            structuredContent: exec.data,
          },
        });
      }

      saveWorkspace(state);
      return NextResponse.json(
        {
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32601, message: `Unsupported MCP method: "${method}"` },
        },
        { status: 400 }
      );
    }

    // Simple HTTP tool call: { tool | name, arguments }
    const toolName = String(body.tool || body.name || '');
    const toolArgs =
      body.arguments && typeof body.arguments === 'object'
        ? (body.arguments as Record<string, unknown>)
        : {};

    if (!toolName) {
      return NextResponse.json(
        { ok: false, error: 'Provide either JSON-RPC { method, params } or { tool, arguments }.' },
        { status: 400 }
      );
    }

    const exec = executeMcpTool(toolName, toolArgs, state, auth.grant);
    saveWorkspace(state);

    if (!exec.ok) {
      return NextResponse.json({ ok: false, error: exec.error }, { status: exec.status });
    }

    return NextResponse.json({
      ok: true,
      tool: toolName,
      result: exec.data,
      lastUsedAt: auth.grant.lastUsedAt,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'MCP execution failed';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
