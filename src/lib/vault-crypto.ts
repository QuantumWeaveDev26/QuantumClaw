import crypto from 'crypto';

const VAULT_SECRET_SEED =
  process.env.QCLAW_VAULT_SECRET ||
  process.env.QCLAW_AUTH_SECRET ||
  'Q1_hmac_secret_2026_v1';

let cachedKey: Buffer | null = null;
function getAesKey(): Buffer {
  if (!cachedKey) {
    cachedKey = crypto.scryptSync(VAULT_SECRET_SEED, 'qone-vault-aes256-salt-v1', 32);
  }
  return cachedKey;
}

export function normalizeVaultOrigin(rawUrlOrOrigin: string): string | null {
  const trimmed = String(rawUrlOrOrigin || '').trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function encryptVaultSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getAesKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`;
}

export function decryptVaultSecret(ciphertext?: string | null): string | null {
  if (!ciphertext || !ciphertext.startsWith('v1:')) return null;
  const parts = ciphertext.split(':');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const data = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getAesKey(), iv);
    decipher.setAuthTag(tag);
    const dec = Buffer.concat([decipher.update(data), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
}
