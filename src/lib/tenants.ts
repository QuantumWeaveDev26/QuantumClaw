import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { NextRequest } from 'next/server';

export const SESSION_COOKIE_NAME = 'qclaw_session';
const AUTH_SECRET = process.env.QCLAW_AUTH_SECRET || 'Q1_hmac_secret_2026_v1';
const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const USERS_PATH = path.join(DATA_DIR, 'users.json');

export interface QoneUser {
  id: string;
  name: string;
  email: string;
  phone: string; // normalized digits with country code, e.g. 919380815125
  passwordHash: string;
  role: 'owner' | 'member';
  createdAt: string;
}

export interface SessionPayload {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: 'owner' | 'member';
  exp: number;
}

export function normalizeUserPhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export function sanitizeUserId(id?: string | null): string {
  const clean = String(id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return clean || 'owner';
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(12).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, expected] = String(stored || '').split(':');
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(password, salt, 32).toString('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

function loadUsersRaw(): QoneUser[] {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let users: QoneUser[] = [];
  if (fs.existsSync(USERS_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(USERS_PATH, 'utf-8'));
      if (Array.isArray(parsed)) users = parsed;
    } catch {
      users = [];
    }
  }

  // Ensure the primary owner account always exists (100% backwards-compatible with existing data)
  if (!users.some((u) => u.id === 'owner')) {
    const adminEmail = (process.env.QCLAW_ADMIN_EMAIL || 'naveen@qwai.agentarjun.tech').trim().toLowerCase();
    const adminPass = process.env.QCLAW_ADMIN_PASSWORD || 'Qone@2026!';
    const ownerPhone = normalizeUserPhone(process.env.QCLAW_OWNER_PHONE || '919380815125');
    users.unshift({
      id: 'owner',
      name: 'Naveen Reddy',
      email: adminEmail,
      phone: ownerPhone,
      passwordHash: hashPassword(adminPass),
      role: 'owner',
      createdAt: new Date().toISOString(),
    });
    saveUsersRaw(users);
  }

  return users;
}

function saveUsersRaw(users: QoneUser[]): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(USERS_PATH, JSON.stringify(users, null, 2), 'utf-8');
}

export function listUsers(): QoneUser[] {
  return loadUsersRaw();
}

export function findUserById(userId: string): QoneUser | undefined {
  const clean = sanitizeUserId(userId);
  return loadUsersRaw().find((u) => u.id === clean);
}

export function findUserByPhone(phone: string): QoneUser | undefined {
  const digits = normalizeUserPhone(phone);
  if (digits.length < 10) return undefined;
  const last10 = digits.slice(-10);
  return loadUsersRaw().find((u) => normalizeUserPhone(u.phone).slice(-10) === last10);
}

export function registerTenantUser(params: {
  name: string;
  email: string;
  phone: string;
  password: string;
}): { ok: boolean; user?: QoneUser; error?: string } {
  const name = String(params.name || '').trim();
  const email = String(params.email || '').trim().toLowerCase();
  const phone = normalizeUserPhone(params.phone || '');
  const password = String(params.password || '');

  if (!name || name.length < 2) return { ok: false, error: 'Please enter your full name.' };
  if (!email || !email.includes('@')) return { ok: false, error: 'Please enter a valid email address.' };
  if (phone.length < 10) return { ok: false, error: 'Please enter a valid WhatsApp phone number (with country code).' };
  if (password.length < 6) return { ok: false, error: 'Password must be at least 6 characters.' };

  const users = loadUsersRaw();
  if (users.some((u) => u.email.toLowerCase() === email)) {
    return { ok: false, error: 'An account with this email already exists. Please sign in instead.' };
  }
  if (users.some((u) => normalizeUserPhone(u.phone).slice(-10) === phone.slice(-10))) {
    return { ok: false, error: 'An account with this WhatsApp number already exists. Please sign in instead.' };
  }

  const id = `u_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const newUser: QoneUser = {
    id,
    name,
    email,
    phone,
    passwordHash: hashPassword(password),
    role: 'member',
    createdAt: new Date().toISOString(),
  };
  users.push(newUser);
  saveUsersRaw(users);
  return { ok: true, user: newUser };
}

export function authenticateTenantUser(params: {
  email?: string;
  password?: string;
  phone?: string;
  mode?: string;
}): { ok: boolean; user?: QoneUser; error?: string } {
  const users = loadUsersRaw();
  const email = String(params.email || '').trim().toLowerCase();
  const password = String(params.password || '');
  const phone = normalizeUserPhone(params.phone || '');

  if (email) {
    const found = users.find((u) => u.email.toLowerCase() === email);
    if (!found) {
      return { ok: false, error: 'Account not found. Switch to Create Account to sign up.' };
    }
    const adminPass = process.env.QCLAW_ADMIN_PASSWORD || 'Qone@2026!';
    if (verifyPassword(password, found.passwordHash) || (found.id === 'owner' && password === adminPass)) {
      return { ok: true, user: found };
    }
    return { ok: false, error: 'Incorrect password.' };
  }

  if (phone.length >= 10) {
    const found = findUserByPhone(phone);
    if (found && (!password || verifyPassword(password, found.passwordHash))) {
      return { ok: true, user: found };
    }
    return { ok: false, error: 'No account found for that WhatsApp number. Please create an account first.' };
  }

  return { ok: false, error: 'Please enter your email and password.' };
}

function signHmac(payload: string): string {
  return crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('hex');
}

export function signSessionToken(user: QoneUser): string {
  const payloadObj: SessionPayload = {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    exp: Date.now() + 30 * 86400 * 1000,
  };
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return `${payload}.${signHmac(payload)}`;
}

export function verifySessionToken(token?: string | null): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig || signHmac(payload) !== sig) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as Partial<SessionPayload>;
    if (!decoded.exp || Date.now() > decoded.exp) return null;
    // Backwards-compatible with older cookies that didn't carry `id`
    const id = sanitizeUserId(decoded.id || 'owner');
    return {
      id,
      name: decoded.name || 'Owner',
      email: decoded.email || '',
      phone: decoded.phone || '',
      role: decoded.role === 'member' ? 'member' : 'owner',
      exp: decoded.exp,
    };
  } catch {
    return null;
  }
}

export function signOAuthTenantToken(userId: string, ttlMs = 24 * 60 * 60 * 1000): string {
  const cleanId = sanitizeUserId(userId);
  const payloadObj = {
    purpose: 'google_oauth',
    userId: cleanId,
    exp: Date.now() + ttlMs,
    nonce: crypto.randomBytes(6).toString('hex'),
  };
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return `${payload}.${signHmac(payload)}`;
}

export function verifyOAuthTenantToken(token?: string | null): string | null {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = signHmac(payload);
  try {
    if (
      sig.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(sig, 'utf-8'), Buffer.from(expected, 'utf-8'))
    ) {
      return null;
    }
  } catch {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      purpose?: string;
      userId?: string;
      exp?: number;
    };
    if (decoded.purpose !== 'google_oauth') return null;
    if (!decoded.userId || !decoded.exp || Date.now() > decoded.exp) return null;
    return sanitizeUserId(decoded.userId);
  } catch {
    return null;
  }
}

const INTERNAL_WORKER_SECRET =
  process.env.QCLAW_INTERNAL_SECRET || `${AUTH_SECRET}:internal_worker`;

function isTrustedInternalRequest(req: NextRequest): boolean {
  if (req.headers.get('cf-connecting-ip')) {
    return false;
  }
  const secret = req.headers.get('x-qone-internal-secret');
  if (secret && secret === INTERNAL_WORKER_SECRET) {
    return true;
  }
  if (req.headers.get('x-forwarded-for')) {
    return false;
  }
  const host = (req.headers.get('host') || '').toLowerCase();
  return (
    host.startsWith('127.0.0.1:') ||
    host.startsWith('localhost:') ||
    host === '127.0.0.1' ||
    host === 'localhost'
  );
}

export function getAuthenticatedUserId(req: NextRequest): string | null {
  if (isTrustedInternalRequest(req)) {
    const headerId = req.headers.get('x-qone-user-id');
    if (headerId) return sanitizeUserId(headerId);
    const queryId = req.nextUrl.searchParams.get('userId');
    if (queryId && req.headers.get('x-qone-internal') === '1') {
      return sanitizeUserId(queryId);
    }
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = verifySessionToken(token);
  return session?.id || null;
}

export function getRequestUserId(req: NextRequest): string {
  return getAuthenticatedUserId(req) || 'owner';
}
