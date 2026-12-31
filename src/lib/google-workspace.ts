import { ClawWorkspace, GoogleOAuthTokens } from './types';
import { saveWorkspace } from './store';
import { signOAuthTenantToken } from './tenants';

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/contacts',
];

export function getGoogleOAuthConfig(state: ClawWorkspace, requestOrigin?: string) {
  const clientId = (process.env.GOOGLE_CLIENT_ID || state.settings.googleClientId || '').trim();
  const clientSecret = (
    process.env.GOOGLE_CLIENT_SECRET ||
    state.settings.googleClientSecret ||
    ''
  ).trim();
  const baseUrl = (
    process.env.PUBLIC_BASE_URL ||
    state.settings.publicBaseUrl ||
    requestOrigin ||
    'http://localhost:3010'
  ).replace(/\/+$/, '');
  const redirectUri = `${baseUrl}/api/oauth/google/callback`;
  return { clientId, clientSecret, baseUrl, redirectUri };
}

export function buildGoogleConnectUrl(
  state: ClawWorkspace,
  requestOrigin?: string,
  userId?: string
): string {
  const { baseUrl } = getGoogleOAuthConfig(state, requestOrigin);
  if (userId) {
    const signed = signOAuthTenantToken(userId);
    return `${baseUrl}/api/oauth/google/start?t=${encodeURIComponent(signed)}`;
  }
  return `${baseUrl}/api/oauth/google/start`;
}

export function disconnectGoogleAccount(state: ClawWorkspace, userId = 'owner'): { previousEmail?: string } {
  const previousEmail = state.settings.googleOAuth?.email;
  delete state.settings.googleOAuth;
  const googleIds = new Set(['app-gmail', 'app-gcal', 'app-gdrive', 'app-gsheets', 'app-gcontacts']);
  for (const app of state.connectedApps || []) {
    if (googleIds.has(app.id)) {
      app.connected = false;
      app.connectedAt = undefined;
    }
  }
  state.briefedCalendarEventIds = [];
  state.syncedMeetDriveFileIds = [];
  state.lastGmailIntakeAt = undefined;
  state.lastMeetSyncAt = undefined;
  saveWorkspace(state, userId);
  return { previousEmail };
}

export function buildGoogleOAuthConsentUrl(
  state: ClawWorkspace,
  requestOrigin?: string,
  userId = 'owner'
): string | null {
  const { clientId, redirectUri } = getGoogleOAuthConfig(state, requestOrigin);
  if (!clientId) return null;

  const signedState = signOAuthTenantToken(userId, 60 * 60 * 1000);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'select_account consent',
    include_granted_scopes: 'true',
    state: signedState,
  });

  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleAuthCode(
  state: ClawWorkspace,
  code: string,
  requestOrigin: string | undefined,
  userId: string
): Promise<{ ok: boolean; email?: string; error?: string }> {
  const { clientId, clientSecret, redirectUri } = getGoogleOAuthConfig(state, requestOrigin);
  if (!clientId || !clientSecret) {
    return { ok: false, error: 'Google OAuth Client ID and Client Secret are not configured.' };
  }

  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const tokenData = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };

  if (!tokenRes.ok || !tokenData.access_token) {
    return {
      ok: false,
      error: tokenData.error_description || tokenData.error || `Google OAuth HTTP ${tokenRes.status}`,
    };
  }

  // Fetch connected Google account email
  let email = state.settings.googleOAuth?.email || '';
  try {
    const infoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const info = (await infoRes.json().catch(() => ({}))) as { email?: string };
    if (info.email) email = info.email;
  } catch {
    // non-fatal
  }

  const nowIso = new Date().toISOString();
  const tokens: GoogleOAuthTokens = {
    email,
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token || state.settings.googleOAuth?.refreshToken,
    expiresAt: Date.now() + Math.max(60, Number(tokenData.expires_in || 3500) - 60) * 1000,
    scope: tokenData.scope || GOOGLE_SCOPES.join(' '),
    connectedAt: nowIso,
  };

  state.settings.googleOAuth = tokens;

  // Mark all 5 Google apps (Gmail, Calendar, Drive, Sheets, Contacts) as connected in the workspace
  const googleIds = new Set(['app-gmail', 'app-gcal', 'app-gdrive', 'app-gsheets', 'app-gcontacts']);
  for (const app of state.connectedApps) {
    if (googleIds.has(app.id)) {
      app.connected = true;
      app.connectedAt = nowIso;
    }
  }

  saveWorkspace(state, userId);
  return { ok: true, email };
}

export async function getValidGoogleAccessToken(
  state: ClawWorkspace,
  userId: string
): Promise<{ ok: boolean; accessToken?: string; email?: string; error?: string }> {
  const oauth = state.settings.googleOAuth;
  if (!oauth?.accessToken) {
    return {
      ok: false,
      error: 'Google account is not connected yet. Send "connect google" to link Gmail, Sheets, Calendar & Drive.',
    };
  }

  if (oauth.expiresAt && Date.now() < oauth.expiresAt - 30_000) {
    return { ok: true, accessToken: oauth.accessToken, email: oauth.email };
  }

  if (!oauth.refreshToken) {
    return {
      ok: false,
      error: 'Google session expired. Send "connect google" to reconnect your Google account.',
    };
  }

  const { clientId, clientSecret } = getGoogleOAuthConfig(state);
  if (!clientId || !clientSecret) {
    return { ok: false, error: 'Google Client ID / Secret missing for token refresh.' };
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: oauth.refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    return {
      ok: false,
      error: data.error_description || 'Failed to refresh Google access token. Send "connect google" to re-link.',
    };
  }

  oauth.accessToken = data.access_token;
  oauth.expiresAt = Date.now() + Math.max(60, Number(data.expires_in || 3500) - 60) * 1000;
  saveWorkspace(state, userId);
  return { ok: true, accessToken: oauth.accessToken, email: oauth.email };
}

// ---------------------------------------------------------------------------
// 1. GMAIL: List / Search & Send (Approval-First!)
// ---------------------------------------------------------------------------

const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  ndash: '–',
  mdash: '—',
  bull: '•',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  inr: '₹',
};

function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const codePoint = Number.parseInt(entity.slice(2), 16);
      if (!Number.isNaN(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
      return match;
    }
    if (entity.startsWith('#')) {
      const codePoint = Number.parseInt(entity.slice(1), 10);
      if (!Number.isNaN(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
      return match;
    }
    const lower = entity.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, lower)
      ? NAMED_HTML_ENTITIES[lower]
      : match;
  });
}

function htmlToReadableText(html: string): string {
  if (!html) return '';
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|tr|li|h[1-6]|blockquote|section|article|header|footer|table)>/gi, '\n')
    .replace(/<\/(?:td|th)>/gi, '  ')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(stripped)
    .replace(/\u00A0/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  return decoded
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface GmailSummaryItem {
  id: string;
  threadId?: string;
  from: string;
  to?: string;
  subject: string;
  date: string;
  snippet: string;
  labelIds?: string[];
}

export async function listGmailMessages(
  state: ClawWorkspace,
  query = 'in:inbox',
  maxResults = 10,
  userId = 'owner'
): Promise<{ ok: boolean; messages?: GmailSummaryItem[]; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const limit = Math.min(25, Math.max(1, Number(maxResults) || 10));
  const listUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${limit}&q=${encodeURIComponent(
    query
  )}`;
  const listRes = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${auth.accessToken}` },
  });
  const listJson = (await listRes.json().catch(() => ({}))) as {
    messages?: { id: string; threadId?: string }[];
    error?: { message?: string };
  };
  if (!listRes.ok) {
    return { ok: false, error: listJson.error?.message || `Gmail API HTTP ${listRes.status}` };
  }

  const ids = (listJson.messages || []).slice(0, limit);
  const items: GmailSummaryItem[] = [];
  const BATCH_SIZE = 6;

  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const batch = ids.slice(i, i + BATCH_SIZE);
    const batchItems = await Promise.all(
      batch.map(async (m): Promise<GmailSummaryItem> => {
        try {
          const detailRes = await fetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
              m.id
            )}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`,
            { headers: { Authorization: `Bearer ${auth.accessToken}` } }
          );
          const detail = (await detailRes.json().catch(() => ({}))) as {
            threadId?: string;
            labelIds?: string[];
            snippet?: string;
            payload?: { headers?: { name: string; value: string }[] };
          };
          const headers = detail.payload?.headers || [];
          const getHeader = (name: string) =>
            headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

          return {
            id: m.id,
            threadId: detail.threadId || m.threadId,
            from: getHeader('From') || 'Unknown sender',
            to: getHeader('To') || '',
            subject: getHeader('Subject') || '(No subject)',
            date: getHeader('Date') || '',
            snippet: decodeHtmlEntities((detail.snippet || '').trim()),
            labelIds: Array.isArray(detail.labelIds) ? detail.labelIds : [],
          };
        } catch {
          return {
            id: m.id,
            threadId: m.threadId,
            from: 'Unknown sender',
            to: '',
            subject: '(No subject)',
            date: '',
            snippet: '',
            labelIds: [],
          };
        }
      })
    );
    items.push(...batchItems);
  }

  return { ok: true, messages: items };
}

interface GmailMimePart {
  mimeType?: string;
  body?: { data?: string; size?: number };
  parts?: GmailMimePart[];
}

export async function getGmailMessageDetail(
  state: ClawWorkspace,
  messageId: string,
  userId = 'owner'
): Promise<{
  ok: boolean;
  message?: {
    id: string;
    threadId?: string;
    messageIdHeader?: string;
    from: string;
    to: string;
    subject: string;
    date: string;
    body: string;
  };
  error?: string;
}> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const res = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`,
    { headers: { Authorization: `Bearer ${auth.accessToken}` } }
  );
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    threadId?: string;
    snippet?: string;
    payload?: GmailMimePart & {
      headers?: { name: string; value: string }[];
    };
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Gmail get HTTP ${res.status}` };
  }

  const headers = data.payload?.headers || [];
  const getH = (n: string) => headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value || '';

  const decodeB64 = (raw?: string) => {
    if (!raw) return '';
    try {
      return Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8');
    } catch {
      return '';
    }
  };

  const plainParts: string[] = [];
  const htmlParts: string[] = [];
  const walkMimeTree = (part?: GmailMimePart) => {
    if (!part) return;
    const mime = (part.mimeType || '').toLowerCase();
    if (part.body?.data) {
      if (mime === 'text/plain' || mime.startsWith('text/plain;')) {
        const decoded = decodeB64(part.body.data).trim();
        if (decoded) plainParts.push(decoded);
      } else if (mime === 'text/html' || mime.startsWith('text/html;')) {
        const decoded = decodeB64(part.body.data).trim();
        if (decoded) htmlParts.push(decoded);
      }
    }
    if (Array.isArray(part.parts)) {
      for (const child of part.parts) {
        walkMimeTree(child);
      }
    }
  };
  walkMimeTree(data.payload);

  const plainText = plainParts.join('\n\n').trim();
  const htmlText = htmlParts.length > 0 ? htmlToReadableText(htmlParts.join('\n')) : '';

  let bodyText = '';
  if (plainText.length > 30) {
    bodyText = plainText;
  } else if (htmlText) {
    bodyText = htmlText;
  } else if (plainText) {
    bodyText = plainText;
  } else if (data.payload?.body?.data) {
    const rawFallback = decodeB64(data.payload.body.data).trim();
    bodyText = /<[a-z][\s\S]*>/i.test(rawFallback) ? htmlToReadableText(rawFallback) : rawFallback;
  }

  const finalBody = (bodyText || decodeHtmlEntities(data.snippet || '')).trim().slice(0, 8000);

  return {
    ok: true,
    message: {
      id: data.id || messageId,
      threadId: data.threadId,
      messageIdHeader: getH('Message-ID'),
      from: getH('From') || 'Unknown sender',
      to: getH('To') || '',
      subject: getH('Subject') || '(No subject)',
      date: getH('Date') || '',
      body: finalBody,
    },
  };
}

export async function sendGmailMessage(
  state: ClawWorkspace,
  params: {
    to: string;
    cc?: string[];
    subject: string;
    body: string;
    threadId?: string;
    inReplyTo?: string;
    attachment?: { fileName: string; mimeType: string; buffer: Buffer };
  },
  userId = 'owner'
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const ccHeader =
    Array.isArray(params.cc) && params.cc.filter(Boolean).length > 0
      ? `Cc: ${params.cc.filter(Boolean).join(', ')}`
      : '';

  let rawEmail = '';
  if (params.attachment) {
    const boundary = `qone_mail_${Date.now()}`;
    const b64File = params.attachment.buffer.toString('base64').replace(/(.{76})/g, '$1\r\n');
    const headers = [
      `To: ${params.to}`,
      ...(ccHeader ? [ccHeader] : []),
      `Subject: ${params.subject}`,
      ...(params.inReplyTo ? [`In-Reply-To: ${params.inReplyTo}`, `References: ${params.inReplyTo}`] : []),
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      '',
      params.body,
      '',
      `--${boundary}`,
      `Content-Type: ${params.attachment.mimeType}; name="${params.attachment.fileName}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${params.attachment.fileName}"`,
      '',
      b64File,
      '',
      `--${boundary}--`,
    ];
    rawEmail = headers.join('\r\n');
  } else {
    const rawLines = [
      `To: ${params.to}`,
      ...(ccHeader ? [ccHeader] : []),
      `Subject: ${params.subject}`,
      ...(params.inReplyTo ? [`In-Reply-To: ${params.inReplyTo}`, `References: ${params.inReplyTo}`] : []),
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      '',
      params.body,
    ];
    rawEmail = rawLines.join('\r\n');
  }

  const encoded = Buffer.from(rawEmail, 'utf-8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const payload: Record<string, unknown> = { raw: encoded };
  if (params.threadId) payload.threadId = params.threadId;

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Gmail send HTTP ${res.status}` };
  }
  return { ok: true, id: data.id };
}

// ---------------------------------------------------------------------------
// 2. GOOGLE DRIVE & GOOGLE SHEETS
// ---------------------------------------------------------------------------

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  webViewLink: string;
}

export function resolveDriveMimeType(fileType?: string): string | undefined {
  const t = (fileType || '').trim().toLowerCase();
  if (!t || t === 'all' || t === 'any' || t === 'file' || t === 'files') return undefined;
  if (t.includes('folder') || t.includes('dir')) return 'application/vnd.google-apps.folder';
  if (t.includes('form')) return 'application/vnd.google-apps.form';
  if (t.includes('sheet') || t.includes('spreadsheet') || t.includes('excel'))
    return 'application/vnd.google-apps.spreadsheet';
  if (t.includes('doc') || t.includes('word')) return 'application/vnd.google-apps.document';
  if (t.includes('slide') || t.includes('presentation') || t.includes('ppt'))
    return 'application/vnd.google-apps.presentation';
  if (t.includes('pdf')) return 'application/pdf';
  if (t.includes('image') || t.includes('photo') || t.includes('pic')) return 'image/';
  if (t.startsWith('application/') || t.startsWith('image/') || t.startsWith('video/')) return t;
  return undefined;
}

const GENERIC_DRIVE_QUERY_WORDS = new Set([
  'all',
  'file',
  'files',
  'folder',
  'folders',
  'form',
  'forms',
  'google form',
  'google forms',
  'doc',
  'docs',
  'document',
  'documents',
  'google doc',
  'google docs',
  'sheet',
  'sheets',
  'spreadsheet',
  'spreadsheets',
  'slide',
  'slides',
  'presentation',
  'presentations',
  'pdf',
  'pdfs',
  'image',
  'images',
  'photo',
  'photos',
  'drive',
  'my drive',
  'google drive',
  '*',
]);

export async function searchGoogleDriveFiles(
  state: ClawWorkspace,
  query = '',
  mimeTypeFilter?: string,
  maxResults = 20,
  searchFullText = false,
  userId = 'owner'
): Promise<{ ok: boolean; files?: DriveFileItem[]; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const cleanQuery = query.trim();
  const inferredMime = mimeTypeFilter || (GENERIC_DRIVE_QUERY_WORDS.has(cleanQuery.toLowerCase()) ? resolveDriveMimeType(cleanQuery) : undefined);

  const clauses = ['trashed = false'];
  if (inferredMime) {
    if (inferredMime.endsWith('/')) {
      clauses.push(`mimeType contains '${inferredMime}'`);
    } else {
      clauses.push(`mimeType = '${inferredMime}'`);
    }
  }
  if (cleanQuery && !GENERIC_DRIVE_QUERY_WORDS.has(cleanQuery.toLowerCase())) {
    const safe = cleanQuery.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    if (searchFullText) {
      clauses.push(`(name contains '${safe}' or fullText contains '${safe}')`);
    } else {
      clauses.push(`name contains '${safe}'`);
    }
  }

  const limit = Math.min(30, Math.max(1, maxResults));
  const url = `https://www.googleapis.com/drive/v3/files?pageSize=${limit}&includeItemsFromAllDrives=true&supportsAllDrives=true&orderBy=modifiedTime%20desc&fields=files(id,name,mimeType,modifiedTime,webViewLink)&q=${encodeURIComponent(
    clauses.join(' and ')
  )}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${auth.accessToken}` },
  });
  const data = (await res.json().catch(() => ({}))) as {
    files?: DriveFileItem[];
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Drive API HTTP ${res.status}` };
  }
  return { ok: true, files: data.files || [] };
}

export async function readGoogleDocText(
  state: ClawWorkspace,
  fileIdOrName: string,
  userId = 'owner'
): Promise<{ ok: boolean; title?: string; webViewLink?: string; text?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const rawInput = (fileIdOrName || '').trim();
  if (!rawInput) {
    return { ok: false, error: 'Please provide a Google Doc ID or name.' };
  }

  // Extract Doc ID if a Google Docs URL was passed
  const docUrlMatch = rawInput.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/i);
  let fileId = docUrlMatch ? docUrlMatch[1] : rawInput;
  let title: string | undefined;
  let webViewLink: string | undefined;

  if (/^[a-zA-Z0-9_-]{24,}$/.test(fileId)) {
    try {
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          fileId
        )}?supportsAllDrives=true&fields=id,name,webViewLink`,
        { headers: { Authorization: `Bearer ${auth.accessToken}` } }
      );
      if (metaRes.ok) {
        const meta = (await metaRes.json().catch(() => ({}))) as {
          name?: string;
          webViewLink?: string;
        };
        title = meta.name;
        webViewLink = meta.webViewLink;
      }
    } catch {
      // non-fatal metadata fetch
    }
  } else {
    const search = await searchGoogleDriveFiles(
      state,
      rawInput,
      'application/vnd.google-apps.document',
      3,
      false,
      userId
    );
    if (!search.ok) return { ok: false, error: search.error };
    const found = search.files?.[0];
    if (!found) {
      return { ok: false, error: `Could not find a Google Doc matching "${rawInput}".` };
    }
    fileId = found.id;
    title = found.name;
    webViewLink = found.webViewLink;
  }

  const expRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text/plain`,
    { headers: { Authorization: `Bearer ${auth.accessToken}` } }
  );
  if (!expRes.ok) {
    const errJson = (await expRes.json().catch(() => ({}))) as { error?: { message?: string } };
    return {
      ok: false,
      error: errJson.error?.message || `Google Doc export HTTP ${expRes.status}`,
    };
  }

  const text = (await expRes.text()).trim().slice(0, 10000);
  return {
    ok: true,
    title: title || fileId,
    webViewLink: webViewLink || `https://docs.google.com/document/d/${fileId}/edit`,
    text,
  };
}

export async function readGoogleSheetRows(
  state: ClawWorkspace,
  spreadsheetId: string,
  range = 'A1:H25',
  userId = 'owner'
): Promise<{ ok: boolean; rows?: string[][]; title?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${auth.accessToken}` },
  });
  const data = (await res.json().catch(() => ({}))) as {
    values?: string[][];
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Sheets API HTTP ${res.status}` };
  }
  return { ok: true, rows: data.values || [] };
}

// ---------------------------------------------------------------------------
// 3. GOOGLE CALENDAR
// ---------------------------------------------------------------------------

export interface CalendarEventItem {
  id: string;
  summary: string;
  start: string;
  end: string;
  location?: string;
  htmlLink?: string;
  description?: string;
  attendees?: string[];
  meetLink?: string;
}

export async function listCalendarEvents(
  state: ClawWorkspace,
  daysAhead = 7,
  options?: { daysBack?: number; query?: string; maxResults?: number },
  userId = 'owner'
): Promise<{ ok: boolean; events?: CalendarEventItem[]; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const daysBack = Math.max(0, Number(options?.daysBack || 0));
  const maxResults = Math.min(50, Math.max(1, Number(options?.maxResults ?? 20)));
  const now = Date.now();
  const timeMin = new Date(now - daysBack * 86400_000).toISOString();
  const timeMax = new Date(now + Math.max(0, daysAhead) * 86400_000).toISOString();

  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(maxResults),
    timeMin,
    timeMax,
  });
  if (options?.query?.trim()) {
    params.set('q', options.query.trim());
  }

  const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${auth.accessToken}` },
  });
  const data = (await res.json().catch(() => ({}))) as {
    items?: Array<{
      id: string;
      summary?: string;
      description?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      location?: string;
      htmlLink?: string;
      hangoutLink?: string;
      conferenceData?: {
        entryPoints?: Array<{ entryPointType?: string; uri?: string }>;
      };
      attendees?: Array<{ email?: string; displayName?: string }>;
    }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Calendar API HTTP ${res.status}` };
  }

  return {
    ok: true,
    events: (data.items || []).map((e) => {
      const videoUri = e.conferenceData?.entryPoints?.find((ep) => ep.entryPointType === 'video')?.uri;
      return {
        id: e.id,
        summary: e.summary || '(Untitled event)',
        start: e.start?.dateTime || e.start?.date || '',
        end: e.end?.dateTime || e.end?.date || '',
        location: e.location,
        htmlLink: e.htmlLink,
        description: e.description ? e.description.trim() : undefined,
        attendees: (e.attendees || []).map((a) => a.displayName || a.email || '').filter(Boolean),
        meetLink: e.hangoutLink || videoUri,
      };
    }),
  };
}

export async function createCalendarEvent(
  state: ClawWorkspace,
  params: {
    summary: string;
    startIso: string;
    endIso?: string;
    description?: string;
    attendeeEmails?: string[];
    withGoogleMeet?: boolean;
  },
  userId = 'owner'
): Promise<{ ok: boolean; eventId?: string; htmlLink?: string; meetLink?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const startMs = Date.parse(params.startIso);
  if (Number.isNaN(startMs)) return { ok: false, error: 'Invalid start date/time.' };
  const endIso = params.endIso && !Number.isNaN(Date.parse(params.endIso))
    ? params.endIso
    : new Date(startMs + 30 * 60_000).toISOString();

  const body: Record<string, unknown> = {
    summary: params.summary,
    description: params.description || 'Scheduled via Qone WhatsApp Executive Assistant',
    start: { dateTime: params.startIso, timeZone: state.settings.timezone || 'Asia/Kolkata' },
    end: { dateTime: endIso, timeZone: state.settings.timezone || 'Asia/Kolkata' },
  };
  if (Array.isArray(params.attendeeEmails) && params.attendeeEmails.length > 0) {
    body.attendees = params.attendeeEmails
      .filter((e) => e && e.includes('@'))
      .map((email) => ({ email: email.trim() }));
  }
  if (params.withGoogleMeet !== false) {
    body.conferenceData = {
      createRequest: {
        requestId: `qone-${Date.now()}`,
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    };
  }

  const res = await fetch(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    htmlLink?: string;
    hangoutLink?: string;
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Calendar create HTTP ${res.status}` };
  }
  return {
    ok: true,
    eventId: data.id,
    htmlLink: data.htmlLink,
    meetLink: data.hangoutLink,
  };
}

export async function deleteCalendarEvent(
  state: ClawWorkspace,
  eventId: string,
  userId = 'owner'
): Promise<{ ok: boolean; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${auth.accessToken}` },
    }
  );
  if (!res.ok && res.status !== 204) {
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    return { ok: false, error: data.error?.message || `Calendar delete HTTP ${res.status}` };
  }
  return { ok: true };
}

export async function listGoogleContacts(
  state: ClawWorkspace,
  maxTotal = 2000,
  userId = 'owner'
): Promise<{ ok: boolean; contacts?: Array<{ name: string; phone: string; email?: string }>; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const out: Array<{ name: string; phone: string; email?: string }> = [];
  let nextPageToken = '';

  for (let page = 0; page < 4 && out.length < maxTotal; page++) {
    const url = `https://people.googleapis.com/v1/people/me/connections?personFields=names,phoneNumbers,emailAddresses&pageSize=1000${
      nextPageToken ? `&pageToken=${encodeURIComponent(nextPageToken)}` : ''
    }`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${auth.accessToken}` },
    });
    const data = (await res.json().catch(() => ({}))) as {
      connections?: Array<{
        names?: Array<{ displayName?: string }>;
        phoneNumbers?: Array<{ value?: string; canonicalForm?: string }>;
        emailAddresses?: Array<{ value?: string }>;
      }>;
      nextPageToken?: string;
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        error: data.error?.message || `Google Contacts list HTTP ${res.status}`,
      };
    }
    for (const person of data.connections || []) {
      if (out.length >= maxTotal) break;
      const displayName = (person.names?.[0]?.displayName || '').trim();
      if (!displayName) continue;
      const primaryEmail =
        (person.emailAddresses?.find((e) => e.value && e.value.includes('@'))?.value || '').trim() || undefined;

      const validPhones: string[] = [];
      const seenPhones = new Set<string>();
      for (const pn of person.phoneNumbers || []) {
        let digits = String(pn.canonicalForm || pn.value || '').replace(/\D/g, '');
        if (digits.length === 10) digits = `91${digits}`;
        if (digits.length >= 10 && digits.length <= 13 && !seenPhones.has(digits)) {
          seenPhones.add(digits);
          validPhones.push(digits);
        }
      }

      if (validPhones.length > 0) {
        for (const digits of validPhones) {
          if (out.length >= maxTotal) break;
          out.push(primaryEmail ? { name: displayName, phone: digits, email: primaryEmail } : { name: displayName, phone: digits });
        }
      } else if (primaryEmail) {
        out.push({ name: displayName, phone: '', email: primaryEmail });
      }
    }
    if (!data.nextPageToken) break;
    nextPageToken = data.nextPageToken;
  }

  return { ok: true, contacts: out };
}

export async function createGoogleContact(
  state: ClawWorkspace,
  params: { name: string; phone?: string; email?: string; note?: string },
  userId = 'owner'
): Promise<{ ok: boolean; resourceName?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const body: Record<string, unknown> = {
    names: [{ givenName: params.name.trim() }],
  };
  if (params.phone) body.phoneNumbers = [{ value: params.phone.trim() }];
  if (params.email) body.emailAddresses = [{ value: params.email.trim() }];
  if (params.note) body.biographies = [{ value: params.note.trim() }];

  const res = await fetch('https://people.googleapis.com/v1/people:createContact', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as {
    resourceName?: string;
    error?: { message?: string };
  };
  if (!res.ok) {
    return {
      ok: false,
      error: data.error?.message || `Google Contacts HTTP ${res.status} (re-connect Google once to grant Contacts permission)`,
    };
  }
  return { ok: true, resourceName: data.resourceName };
}

export async function appendGoogleSheetRow(
  state: ClawWorkspace,
  spreadsheetId: string,
  values: string[],
  range = 'A1',
  userId = 'owner'
): Promise<{ ok: boolean; updatedRange?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ values: [values] }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    updates?: { updatedRange?: string };
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Sheets append HTTP ${res.status}` };
  }
  return { ok: true, updatedRange: data.updates?.updatedRange };
}

export async function uploadFileToGoogleDrive(
  state: ClawWorkspace,
  params: { fileName: string; mimeType: string; buffer: Buffer; folderName?: string; folderId?: string },
  userId = 'owner'
): Promise<{
  ok: boolean;
  id?: string;
  name?: string;
  folderName?: string;
  webViewLink?: string;
  needsReconnect?: boolean;
  error?: string;
}> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, needsReconnect: true, error: auth.error };

  let targetFolderId = params.folderId;
  let resolvedFolderName: string | undefined;
  if (!targetFolderId && params.folderName?.trim()) {
    const folderRes = await searchGoogleDriveFiles(
      state,
      params.folderName.trim(),
      'application/vnd.google-apps.folder',
      3,
      false,
      userId
    );
    if (folderRes.ok && folderRes.files && folderRes.files.length > 0) {
      targetFolderId = folderRes.files[0].id;
      resolvedFolderName = folderRes.files[0].name;
    }
  }

  const boundary = `qone_drive_${Date.now()}`;
  const metaObj: Record<string, unknown> = {
    name: params.fileName,
    mimeType: params.mimeType,
  };
  if (targetFolderId) {
    metaObj.parents = [targetFolderId];
  }
  const metadata = JSON.stringify(metaObj);
  const headerPart = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${params.mimeType}\r\n\r\n`,
    'utf-8'
  );
  const footerPart = Buffer.from(`\r\n--${boundary}--`, 'utf-8');
  const body = Buffer.concat([headerPart, params.buffer, footerPart]);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    webViewLink?: string;
    error?: { message?: string; status?: string };
  };
  if (!res.ok) {
    const errMsg = data.error?.message || `Drive upload HTTP ${res.status}`;
    const needsReconnect =
      res.status === 401 ||
      res.status === 403 ||
      /insufficient|permission|scope|unauthorized/i.test(errMsg);
    return {
      ok: false,
      needsReconnect,
      error: needsReconnect
        ? `Google Drive upload permission isn't enabled on your current Google login yet (${errMsg}). Tap the link below once to grant Drive upload access, then resend the file!`
        : errMsg,
    };
  }
  return {
    ok: true,
    id: data.id,
    name: data.name || params.fileName,
    folderName: resolvedFolderName,
    webViewLink: data.webViewLink || (data.id ? `https://drive.google.com/file/d/${data.id}/view` : undefined),
  };
}

export async function fetchUnreadImportantEmails(
  state: ClawWorkspace,
  maxResults = 5,
  userId = 'owner'
) {
  return listGmailMessages(
    state,
    'is:unread in:inbox -category:promotions -category:social -category:updates -from:noreply',
    maxResults,
    userId
  );
}

export async function listUpcomingMeetingsSoon(
  state: ClawWorkspace,
  withinMinutes = 20,
  userId = 'owner'
): Promise<{
  ok: boolean;
  events?: Array<CalendarEventItem & { attendees?: string[]; meetLink?: string }>;
  error?: string;
}> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const now = Date.now();
  const timeMin = new Date(now).toISOString();
  const timeMax = new Date(now + withinMinutes * 60_000).toISOString();
  const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=5&timeMin=${encodeURIComponent(
    timeMin
  )}&timeMax=${encodeURIComponent(timeMax)}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${auth.accessToken}` },
  });
  const data = (await res.json().catch(() => ({}))) as {
    items?: Array<{
      id: string;
      summary?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      location?: string;
      htmlLink?: string;
      hangoutLink?: string;
      attendees?: Array<{ email?: string; displayName?: string }>;
    }>;
    error?: { message?: string };
  };
  if (!res.ok) return { ok: false, error: data.error?.message || `Calendar HTTP ${res.status}` };

  return {
    ok: true,
    events: (data.items || [])
      .filter((e) => e.start?.dateTime)
      .map((e) => ({
        id: e.id,
        summary: e.summary || '(Untitled meeting)',
        start: e.start?.dateTime || '',
        end: e.end?.dateTime || '',
        location: e.location,
        htmlLink: e.htmlLink,
        meetLink: e.hangoutLink,
        attendees: (e.attendees || []).map((a) => a.displayName || a.email || '').filter(Boolean),
      })),
  };
}

// ---------------------------------------------------------------------------
// 4. FULL GOOGLE WORKSPACE WRITE OPS (Folders, Share, Docs, Sheets, Calendar Edit, Meet Transcripts)
// ---------------------------------------------------------------------------

export async function createGoogleDriveFolder(
  state: ClawWorkspace,
  folderName: string,
  parentFolderName?: string,
  userId = 'owner'
): Promise<{ ok: boolean; id?: string; name?: string; webViewLink?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const meta: Record<string, unknown> = {
    name: folderName.trim(),
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentFolderName?.trim()) {
    const parentRes = await searchGoogleDriveFiles(
      state,
      parentFolderName.trim(),
      'application/vnd.google-apps.folder',
      2,
      false,
      userId
    );
    if (parentRes.ok && parentRes.files?.[0]?.id) {
      meta.parents = [parentRes.files[0].id];
    }
  }

  const res = await fetch(
    'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(meta),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    webViewLink?: string;
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Drive folder create HTTP ${res.status}` };
  }
  return {
    ok: true,
    id: data.id,
    name: data.name || folderName.trim(),
    webViewLink: data.webViewLink || (data.id ? `https://drive.google.com/drive/folders/${data.id}` : undefined),
  };
}

export async function listFilesInGoogleDriveFolder(
  state: ClawWorkspace,
  folderName: string,
  maxResults = 25,
  userId = 'owner'
): Promise<{ ok: boolean; folderName?: string; folderLink?: string; files?: DriveFileItem[]; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const folderRes = await searchGoogleDriveFiles(
    state,
    folderName.trim(),
    'application/vnd.google-apps.folder',
    3,
    false,
    userId
  );
  if (!folderRes.ok) return { ok: false, error: folderRes.error };
  const folder = folderRes.files?.[0];
  if (!folder) {
    return { ok: false, error: `No Drive folder found matching "${folderName}".` };
  }

  const q = `'${folder.id}' in parents and trashed = false`;
  const url = `https://www.googleapis.com/drive/v3/files?pageSize=${Math.min(30, maxResults)}&includeItemsFromAllDrives=true&supportsAllDrives=true&orderBy=modifiedTime%20desc&fields=files(id,name,mimeType,modifiedTime,webViewLink)&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${auth.accessToken}` } });
  const data = (await res.json().catch(() => ({}))) as {
    files?: DriveFileItem[];
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Drive folder list HTTP ${res.status}` };
  }
  return {
    ok: true,
    folderName: folder.name,
    folderLink: folder.webViewLink,
    files: data.files || [],
  };
}

export async function shareGoogleDriveFile(
  state: ClawWorkspace,
  params: { fileNameOrId: string; email: string; role?: 'reader' | 'commenter' | 'writer' },
  userId = 'owner'
): Promise<{ ok: boolean; fileName?: string; webViewLink?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  let fileId = params.fileNameOrId.trim();
  let fileName = fileId;
  let webViewLink: string | undefined;

  if (!/^[a-zA-Z0-9_-]{24,}$/.test(fileId)) {
    const search = await searchGoogleDriveFiles(state, fileId, undefined, 3, false, userId);
    if (!search.ok) return { ok: false, error: search.error };
    const found = search.files?.[0];
    if (!found) return { ok: false, error: `Could not find a Drive file matching "${fileId}".` };
    fileId = found.id;
    fileName = found.name;
    webViewLink = found.webViewLink;
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?supportsAllDrives=true&sendNotificationEmail=true`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'user',
        role: params.role || 'reader',
        emailAddress: params.email.trim(),
      }),
    }
  );
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Drive share HTTP ${res.status}` };
  }
  return {
    ok: true,
    fileName,
    webViewLink: webViewLink || `https://drive.google.com/file/d/${fileId}/view`,
  };
}

export async function createGoogleDoc(
  state: ClawWorkspace,
  params: { title: string; content: string; folderName?: string },
  userId = 'owner'
): Promise<{ ok: boolean; id?: string; title?: string; webViewLink?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const metaObj: Record<string, unknown> = {
    name: params.title.trim(),
    mimeType: 'application/vnd.google-apps.document',
  };
  if (params.folderName?.trim()) {
    const folderRes = await searchGoogleDriveFiles(
      state,
      params.folderName.trim(),
      'application/vnd.google-apps.folder',
      2,
      false,
      userId
    );
    if (folderRes.ok && folderRes.files?.[0]?.id) {
      metaObj.parents = [folderRes.files[0].id];
    }
  }

  const boundary = `qone_doc_${Date.now()}`;
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metaObj),
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    '',
    params.content || '',
    `--${boundary}--`,
  ].join('\r\n');

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    webViewLink?: string;
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Google Doc create HTTP ${res.status}` };
  }
  return {
    ok: true,
    id: data.id,
    title: data.name || params.title.trim(),
    webViewLink: data.webViewLink || (data.id ? `https://docs.google.com/document/d/${data.id}/edit` : undefined),
  };
}

export async function createGoogleSheet(
  state: ClawWorkspace,
  params: { title: string; headers?: string[]; rows?: string[][] },
  userId = 'owner'
): Promise<{ ok: boolean; spreadsheetId?: string; title?: string; spreadsheetUrl?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title: params.title.trim() },
    }),
  });
  const created = (await createRes.json().catch(() => ({}))) as {
    spreadsheetId?: string;
    spreadsheetUrl?: string;
    error?: { message?: string };
  };
  if (!createRes.ok || !created.spreadsheetId) {
    return { ok: false, error: created.error?.message || `Google Sheet create HTTP ${createRes.status}` };
  }

  const allRows: string[][] = [];
  if (Array.isArray(params.headers) && params.headers.length > 0) {
    allRows.push(params.headers);
  }
  if (Array.isArray(params.rows) && params.rows.length > 0) {
    allRows.push(...params.rows);
  }
  if (allRows.length > 0) {
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(created.spreadsheetId)}/values/A1:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: allRows }),
      }
    ).catch(() => {});
  }

  return {
    ok: true,
    spreadsheetId: created.spreadsheetId,
    title: params.title.trim(),
    spreadsheetUrl:
      created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`,
  };
}

export async function updateCalendarEvent(
  state: ClawWorkspace,
  params: { eventId: string; summary?: string; startIso?: string; endIso?: string; description?: string },
  userId = 'owner'
): Promise<{ ok: boolean; htmlLink?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const patch: Record<string, unknown> = {};
  if (params.summary) patch.summary = params.summary.trim();
  if (params.description) patch.description = params.description.trim();
  if (params.startIso) {
    const startMs = Date.parse(params.startIso);
    if (!Number.isNaN(startMs)) {
      const endIso =
        params.endIso && !Number.isNaN(Date.parse(params.endIso))
          ? params.endIso
          : new Date(startMs + 30 * 60_000).toISOString();
      patch.start = { dateTime: params.startIso, timeZone: state.settings.timezone || 'Asia/Kolkata' };
      patch.end = { dateTime: endIso, timeZone: state.settings.timezone || 'Asia/Kolkata' };
    }
  }

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(params.eventId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(patch),
    }
  );
  const data = (await res.json().catch(() => ({}))) as { htmlLink?: string; error?: { message?: string } };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Calendar update HTTP ${res.status}` };
  }
  return { ok: true, htmlLink: data.htmlLink };
}

export async function fetchRecentGoogleMeetTranscripts(
  state: ClawWorkspace,
  alreadySyncedIds: string[] = [],
  userId = 'owner'
): Promise<{
  ok: boolean;
  transcripts?: Array<{ id: string; name: string; text: string; modifiedTime: string }>;
  error?: string;
}> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const q =
    "trashed = false and mimeType = 'application/vnd.google-apps.document' and (name contains 'Transcript' or name contains 'Notes by Gemini' or name contains 'Meet' or name contains 'Meeting notes')";
  const url = `https://www.googleapis.com/drive/v3/files?pageSize=6&includeItemsFromAllDrives=true&supportsAllDrives=true&orderBy=modifiedTime%20desc&fields=files(id,name,modifiedTime)&q=${encodeURIComponent(q)}`;
  const listRes = await fetch(url, { headers: { Authorization: `Bearer ${auth.accessToken}` } });
  const listData = (await listRes.json().catch(() => ({}))) as {
    files?: Array<{ id: string; name: string; modifiedTime?: string }>;
    error?: { message?: string };
  };
  if (!listRes.ok) {
    return { ok: false, error: listData.error?.message || `Drive Meet sync HTTP ${listRes.status}` };
  }

  const seen = new Set(alreadySyncedIds);
  const transcripts: Array<{ id: string; name: string; text: string; modifiedTime: string }> = [];

  for (const f of (listData.files || []).slice(0, 4)) {
    if (seen.has(f.id)) continue;
    const expRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}/export?mimeType=text/plain`,
      { headers: { Authorization: `Bearer ${auth.accessToken}` } }
    );
    if (!expRes.ok) continue;
    const text = (await expRes.text()).trim();
    if (text.length < 30) continue;
    transcripts.push({
      id: f.id,
      name: f.name,
      text: text.slice(0, 12000),
      modifiedTime: f.modifiedTime || new Date().toISOString(),
    });
  }

  return { ok: true, transcripts };
}

export type GmailTriageAction =
  | 'archive'
  | 'mark_read'
  | 'mark_unread'
  | 'star'
  | 'unstar'
  | 'add_label'
  | 'remove_label';

/**
 * Safely triage a Gmail message (archive, mark read/unread, star/unstar, or apply/remove a label).
 * NEVER deletes or trashes emails.
 */
export async function modifyGmailMessage(
  state: ClawWorkspace,
  params: { messageId: string; action: GmailTriageAction; labelName?: string },
  userId = 'owner'
): Promise<{
  ok: boolean;
  messageId?: string;
  action?: GmailTriageAction;
  labelApplied?: string;
  needsReconnect?: boolean;
  error?: string;
}> {
  const auth = await getValidGoogleAccessToken(state, userId);
  if (!auth.ok || !auth.accessToken) return { ok: false, needsReconnect: true, error: auth.error };

  const messageId = String(params.messageId || '').trim();
  if (!messageId) return { ok: false, error: 'messageId is required.' };

  const addLabelIds: string[] = [];
  const removeLabelIds: string[] = [];
  let labelApplied: string | undefined;

  if (params.action === 'archive') {
    removeLabelIds.push('INBOX');
  } else if (params.action === 'mark_read') {
    removeLabelIds.push('UNREAD');
  } else if (params.action === 'mark_unread') {
    addLabelIds.push('UNREAD');
  } else if (params.action === 'star') {
    addLabelIds.push('STARRED');
  } else if (params.action === 'unstar') {
    removeLabelIds.push('STARRED');
  } else if (params.action === 'add_label' || params.action === 'remove_label') {
    const cleanLabel = String(params.labelName || '').trim();
    if (!cleanLabel) {
      return { ok: false, error: 'labelName is required for add_label / remove_label.' };
    }
    // Look up existing Gmail labels
    const labelsRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/labels', {
      headers: { Authorization: `Bearer ${auth.accessToken}` },
    });
    const labelsData = (await labelsRes.json().catch(() => ({}))) as {
      labels?: Array<{ id: string; name: string }>;
      error?: { message?: string };
    };
    if (!labelsRes.ok) {
      const msg = labelsData.error?.message || `Gmail labels HTTP ${labelsRes.status}`;
      return {
        ok: false,
        needsReconnect: labelsRes.status === 401 || labelsRes.status === 403,
        error: msg,
      };
    }

    let label = (labelsData.labels || []).find(
      (l) => l.name.toLowerCase() === cleanLabel.toLowerCase()
    );
    if (!label && params.action === 'add_label') {
      const createRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/labels', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: cleanLabel,
          labelListVisibility: 'labelShow',
          messageListVisibility: 'show',
        }),
      });
      const created = (await createRes.json().catch(() => ({}))) as {
        id?: string;
        name?: string;
        error?: { message?: string };
      };
      if (!createRes.ok || !created.id) {
        const msg = created.error?.message || `Gmail label create HTTP ${createRes.status}`;
        return {
          ok: false,
          needsReconnect: createRes.status === 401 || createRes.status === 403,
          error: msg,
        };
      }
      label = { id: created.id, name: created.name || cleanLabel };
    }

    if (!label) {
      return { ok: false, error: `Gmail label "${cleanLabel}" was not found.` };
    }

    labelApplied = label.name;
    if (params.action === 'add_label') addLabelIds.push(label.id);
    else removeLabelIds.push(label.id);
  } else {
    return { ok: false, error: `Unsupported Gmail triage action: ${params.action}` };
  }

  const res = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/modify`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ addLabelIds, removeLabelIds }),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };
  if (!res.ok) {
    const errMsg = data.error?.message || `Gmail modify HTTP ${res.status}`;
    const needsReconnect =
      res.status === 401 ||
      res.status === 403 ||
      /insufficient|scope|permission|unauthorized/i.test(errMsg);
    return {
      ok: false,
      needsReconnect,
      error: needsReconnect
        ? `Gmail modify permission isn't granted on your current Google login yet (${errMsg}). Tap the reconnect link once to grant Gmail label/archive access.`
        : errMsg,
    };
  }
  return { ok: true, messageId: data.id || messageId, action: params.action, labelApplied };
}

export interface FreeSlotResult {
  dateIst: string;
  startIso: string;
  endIso: string;
  labelIst: string;
  durationMinutes: number;
}

export interface CalendarConflictPair {
  dateIst: string;
  eventA: string;
  eventB: string;
  overlapStartIst: string;
  overlapEndIst: string;
}

function formatIstSlotTime(ms: number): string {
  return new Date(ms)
    .toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
    .toLowerCase();
}

/**
 * Pure deterministic solver for IST free calendar slots and overlapping conflicts.
 */
export function computeFreeSlotsAndConflicts(
  events: CalendarEventItem[],
  opts: {
    startDateIst: string;
    days: number;
    durationMinutes: number;
    workStartHourIst: number;
    workEndHourIst: number;
    nowMs?: number;
  }
): { freeSlots: FreeSlotResult[]; conflicts: CalendarConflictPair[] } {
  const durationMs = Math.max(15, Math.min(240, opts.durationMinutes)) * 60_000;
  const nowMs = opts.nowMs ?? Date.now();
  const freeSlots: FreeSlotResult[] = [];
  const conflicts: CalendarConflictPair[] = [];

  const parsedEvents = (events || [])
    .map((e) => {
      const s = Date.parse(e.start || '');
      const en = Date.parse(e.end || '');
      if (Number.isNaN(s) || Number.isNaN(en) || en <= s) return null;
      // Skip all-day date-only events (no 'T') when blocking hourly meeting slots
      if (!String(e.start).includes('T')) return null;
      return { summary: e.summary, startMs: s, endMs: en };
    })
    .filter((x): x is { summary: string; startMs: number; endMs: number } => Boolean(x))
    .sort((a, b) => a.startMs - b.startMs);

  const baseDateMs = Date.parse(`${opts.startDateIst}T00:00:00+05:30`);
  if (Number.isNaN(baseDateMs)) return { freeSlots, conflicts };

  const pad2 = (n: number) => String(n).padStart(2, '0');

  for (let d = 0; d < Math.max(1, Math.min(14, opts.days)); d++) {
    const dayDate = new Date(baseDateMs + d * 86400_000);
    const dateIst = dayDate.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const dayStartMs = Date.parse(`${dateIst}T${pad2(opts.workStartHourIst)}:00:00+05:30`);
    const dayEndMs = Date.parse(`${dateIst}T${pad2(opts.workEndHourIst)}:00:00+05:30`);
    if (Number.isNaN(dayStartMs) || Number.isNaN(dayEndMs) || dayEndMs <= dayStartMs) continue;

    // Clamped events touching this day's work window
    const dayEvents = parsedEvents
      .filter((e) => e.endMs > dayStartMs && e.startMs < dayEndMs)
      .sort((a, b) => a.startMs - b.startMs);

    // Detect pairwise overlaps (double-booked conflicts)
    for (let i = 0; i < dayEvents.length; i++) {
      for (let j = i + 1; j < dayEvents.length; j++) {
        if (dayEvents[j].startMs < dayEvents[i].endMs) {
          const ovStart = Math.max(dayEvents[i].startMs, dayEvents[j].startMs);
          const ovEnd = Math.min(dayEvents[i].endMs, dayEvents[j].endMs);
          conflicts.push({
            dateIst,
            eventA: dayEvents[i].summary,
            eventB: dayEvents[j].summary,
            overlapStartIst: formatIstSlotTime(ovStart),
            overlapEndIst: formatIstSlotTime(ovEnd),
          });
        } else {
          break;
        }
      }
    }

    // Merge busy intervals
    const busy: Array<{ startMs: number; endMs: number }> = [];
    for (const ev of dayEvents) {
      const s = Math.max(dayStartMs, ev.startMs);
      const e = Math.min(dayEndMs, ev.endMs);
      if (busy.length === 0 || s > busy[busy.length - 1].endMs) {
        busy.push({ startMs: s, endMs: e });
      } else {
        busy[busy.length - 1].endMs = Math.max(busy[busy.length - 1].endMs, e);
      }
    }

    // Round cursor up to next 15-min boundary if today is already past workStartHourIst
    let cursor = dayStartMs;
    if (nowMs > cursor && nowMs < dayEndMs) {
      const fifteenMin = 15 * 60_000;
      cursor = Math.ceil(nowMs / fifteenMin) * fifteenMin;
    } else if (nowMs >= dayEndMs) {
      continue;
    }

    for (const block of busy) {
      if (block.startMs - cursor >= durationMs) {
        freeSlots.push({
          dateIst,
          startIso: new Date(cursor).toISOString(),
          endIso: new Date(block.startMs).toISOString(),
          labelIst: `${dateIst} · ${formatIstSlotTime(cursor)} – ${formatIstSlotTime(block.startMs)} IST`,
          durationMinutes: Math.round((block.startMs - cursor) / 60_000),
        });
      }
      cursor = Math.max(cursor, block.endMs);
    }

    if (dayEndMs - cursor >= durationMs) {
      freeSlots.push({
        dateIst,
        startIso: new Date(cursor).toISOString(),
        endIso: new Date(dayEndMs).toISOString(),
        labelIst: `${dateIst} · ${formatIstSlotTime(cursor)} – ${formatIstSlotTime(dayEndMs)} IST`,
        durationMinutes: Math.round((dayEndMs - cursor) / 60_000),
      });
    }
  }

  return { freeSlots, conflicts };
}

export async function findCalendarFreeSlots(
  state: ClawWorkspace,
  params?: {
    dateIso?: string;
    daysAhead?: number;
    durationMinutes?: number;
    workStartHourIst?: number;
    workEndHourIst?: number;
  },
  userId = 'owner'
): Promise<{
  ok: boolean;
  freeSlots?: FreeSlotResult[];
  conflicts?: CalendarConflictPair[];
  eventsChecked?: number;
  error?: string;
}> {
  const daysAhead = Math.max(1, Math.min(14, Number(params?.daysAhead) || 3));
  const durationMinutes = Math.max(15, Math.min(240, Number(params?.durationMinutes) || 30));
  const workStartHourIst = Math.max(6, Math.min(20, Number(params?.workStartHourIst) || 10));
  const workEndHourIst = Math.max(
    workStartHourIst + 1,
    Math.min(23, Number(params?.workEndHourIst) || 19)
  );
  const startDateIst =
    params?.dateIso && /^\d{4}-\d{2}-\d{2}$/.test(params.dateIso.trim())
      ? params.dateIso.trim()
      : new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  // Fetch slightly wider range so any target date within next 14 days is covered
  const cal = await listCalendarEvents(state, Math.max(daysAhead + 3, 14), { maxResults: 50 }, userId);
  if (!cal.ok) return { ok: false, error: cal.error };

  const { freeSlots, conflicts } = computeFreeSlotsAndConflicts(cal.events || [], {
    startDateIst,
    days: daysAhead,
    durationMinutes,
    workStartHourIst,
    workEndHourIst,
  });

  return {
    ok: true,
    freeSlots,
    conflicts,
    eventsChecked: (cal.events || []).length,
  };
}
