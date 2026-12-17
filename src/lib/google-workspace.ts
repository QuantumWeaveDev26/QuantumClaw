import { ClawWorkspace, GoogleOAuthTokens } from './types';
import { saveWorkspace } from './store';

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/gmail.readonly',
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

export function buildGoogleConnectUrl(state: ClawWorkspace, requestOrigin?: string): string {
  const { baseUrl } = getGoogleOAuthConfig(state, requestOrigin);
  return `${baseUrl}/api/oauth/google/start`;
}

export function buildGoogleOAuthConsentUrl(
  state: ClawWorkspace,
  requestOrigin?: string,
  userId = 'owner'
): string | null {
  const { clientId, redirectUri } = getGoogleOAuthConfig(state, requestOrigin);
  if (!clientId) return null;

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state: userId,
  });

  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleAuthCode(
  state: ClawWorkspace,
  code: string,
  requestOrigin?: string,
  userId = 'owner'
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
  state: ClawWorkspace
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
  saveWorkspace(state);
  return { ok: true, accessToken: oauth.accessToken, email: oauth.email };
}

// ---------------------------------------------------------------------------
// 1. GMAIL: List / Search & Send (Approval-First!)
// ---------------------------------------------------------------------------

export interface GmailSummaryItem {
  id: string;
  from: string;
  subject: string;
  date: string;
  snippet: string;
}

export async function listGmailMessages(
  state: ClawWorkspace,
  query = 'in:inbox',
  maxResults = 6
): Promise<{ ok: boolean; messages?: GmailSummaryItem[]; error?: string }> {
  const auth = await getValidGoogleAccessToken(state);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const listUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${maxResults}&q=${encodeURIComponent(
    query
  )}`;
  const listRes = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${auth.accessToken}` },
  });
  const listJson = (await listRes.json().catch(() => ({}))) as {
    messages?: { id: string }[];
    error?: { message?: string };
  };
  if (!listRes.ok) {
    return { ok: false, error: listJson.error?.message || `Gmail API HTTP ${listRes.status}` };
  }

  const ids = (listJson.messages || []).slice(0, maxResults);
  const items: GmailSummaryItem[] = [];

  for (const m of ids) {
    const detailRes = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
      { headers: { Authorization: `Bearer ${auth.accessToken}` } }
    );
    const detail = (await detailRes.json().catch(() => ({}))) as {
      snippet?: string;
      payload?: { headers?: { name: string; value: string }[] };
    };
    const headers = detail.payload?.headers || [];
    const getHeader = (name: string) =>
      headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

    items.push({
      id: m.id,
      from: getHeader('From') || 'Unknown sender',
      subject: getHeader('Subject') || '(No subject)',
      date: getHeader('Date') || '',
      snippet: (detail.snippet || '').trim(),
    });
  }

  return { ok: true, messages: items };
}

export async function sendGmailMessage(
  state: ClawWorkspace,
  params: { to: string; subject: string; body: string }
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const rawLines = [
    `To: ${params.to}`,
    `Subject: ${params.subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    params.body,
  ];
  const encoded = Buffer.from(rawLines.join('\r\n'), 'utf-8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw: encoded }),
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
  maxResults = 20
): Promise<{ ok: boolean; files?: DriveFileItem[]; error?: string }> {
  const auth = await getValidGoogleAccessToken(state);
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
    const safe = cleanQuery.replace(/'/g, "\\'");
    clauses.push(`name contains '${safe}'`);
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

export async function readGoogleSheetRows(
  state: ClawWorkspace,
  spreadsheetId: string,
  range = 'A1:H25'
): Promise<{ ok: boolean; rows?: string[][]; title?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state);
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
}

export async function listCalendarEvents(
  state: ClawWorkspace,
  daysAhead = 7
): Promise<{ ok: boolean; events?: CalendarEventItem[]; error?: string }> {
  const auth = await getValidGoogleAccessToken(state);
  if (!auth.ok || !auth.accessToken) return { ok: false, error: auth.error };

  const timeMin = new Date().toISOString();
  const timeMax = new Date(Date.now() + daysAhead * 86400_000).toISOString();
  const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=10&timeMin=${encodeURIComponent(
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
    }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: data.error?.message || `Calendar API HTTP ${res.status}` };
  }

  return {
    ok: true,
    events: (data.items || []).map((e) => ({
      id: e.id,
      summary: e.summary || '(Untitled event)',
      start: e.start?.dateTime || e.start?.date || '',
      end: e.end?.dateTime || e.end?.date || '',
      location: e.location,
      htmlLink: e.htmlLink,
    })),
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
  }
): Promise<{ ok: boolean; eventId?: string; htmlLink?: string; meetLink?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state);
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
  eventId: string
): Promise<{ ok: boolean; error?: string }> {
  const auth = await getValidGoogleAccessToken(state);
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

export async function createGoogleContact(
  state: ClawWorkspace,
  params: { name: string; phone?: string; email?: string; note?: string }
): Promise<{ ok: boolean; resourceName?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state);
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
  range = 'A1'
): Promise<{ ok: boolean; updatedRange?: string; error?: string }> {
  const auth = await getValidGoogleAccessToken(state);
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
  params: { fileName: string; mimeType: string; buffer: Buffer; folderName?: string; folderId?: string }
): Promise<{
  ok: boolean;
  id?: string;
  name?: string;
  folderName?: string;
  webViewLink?: string;
  needsReconnect?: boolean;
  error?: string;
}> {
  const auth = await getValidGoogleAccessToken(state);
  if (!auth.ok || !auth.accessToken) return { ok: false, needsReconnect: true, error: auth.error };

  let targetFolderId = params.folderId;
  let resolvedFolderName: string | undefined;
  if (!targetFolderId && params.folderName?.trim()) {
    const folderRes = await searchGoogleDriveFiles(
      state,
      params.folderName.trim(),
      'application/vnd.google-apps.folder',
      3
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
  maxResults = 5
) {
  return listGmailMessages(
    state,
    'is:unread in:inbox -category:promotions -category:social -category:updates -from:noreply',
    maxResults
  );
}

export async function listUpcomingMeetingsSoon(
  state: ClawWorkspace,
  withinMinutes = 20
): Promise<{
  ok: boolean;
  events?: Array<CalendarEventItem & { attendees?: string[]; meetLink?: string }>;
  error?: string;
}> {
  const auth = await getValidGoogleAccessToken(state);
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
