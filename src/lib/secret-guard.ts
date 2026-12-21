import { ClawWorkspace } from './types';

export interface ExposedSecretFinding {
  chatName: string;
  phone: string;
  timestamp: string;
  secretType: string;
  snippet: string;
}

const REDACTED = '[REDACTED_SECRET]';

// 1. OpenAI & common provider API keys (sk-proj-..., sk-svcacct-..., sk-ant-..., sk-...)
const OPENAI_KEY_REGEX = /\bsk-(?:proj-|svcacct-|ant-)?[A-Za-z0-9_-]{20,}\b/g;

// 2. AWS Access Key IDs (AKIA... / ASIA...)
const AWS_ACCESS_KEY_REGEX = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;

// 3. Google API keys (AIza...)
const GOOGLE_API_KEY_REGEX = /\bAIza[0-9A-Za-z_-]{35}\b/g;

// 4. GitHub / Slack / Stripe keys
const GITHUB_TOKEN_REGEX = /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g;
const SLACK_TOKEN_REGEX = /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g;
const STRIPE_KEY_REGEX = /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g;

// 5. JWT tokens (three base64url segments starting with eyJ)
const JWT_REGEX = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

// 6. Bearer tokens (Authorization: Bearer <token>)
const BEARER_TOKEN_REGEX = /(\bBearer[ \t]+)([A-Za-z0-9._~+/=-]{16,})/gi;

// 7. Explicit password / secret / key assignments:
//    "password: xyz", "Password -->> xyz", "pass: xyz", "pwd = xyz", "api_key: xyz", etc.
//    Uses [ \t]* so it never crosses newlines and only matches when an explicit separator is present.
const EXPLICIT_SECRET_ASSIGN_REGEX =
  /(\b(?:password|passwd|pwd|pass|passcode|api[_\s-]?key|secret[_\s-]?key|aws[_\s-]?secret(?:[_\s-]?access)?[_\s-]?key|access[_\s-]?token|auth[_\s-]?token|client[_\s-]?secret)\b[ \t]*(?::|=|-{1,3}>>?|=>>?)[ \t]*)(["']?)([^\s,;'"`()[\]{}]+)\2/gi;

function shouldSkipSecretValue(val: string): boolean {
  if (!val) return true;
  if (val === REDACTED) return true;
  // Never corrupt URLs or rupee amounts
  if (/^https?:\/\//i.test(val)) return true;
  if (/^(?:₹|rs\.?|inr)\d/i.test(val)) return true;
  return false;
}

/**
 * Redacts exposed API keys, AWS keys, JWTs, Bearer tokens, and explicit password/credential
 * assignments as `[REDACTED_SECRET]` without breaking normal messages, URLs, phone numbers,
 * or rupee amounts.
 */
export function redactSecrets(text: string): string {
  if (!text) return text;

  let out = text;

  out = out.replace(OPENAI_KEY_REGEX, REDACTED);
  out = out.replace(AWS_ACCESS_KEY_REGEX, REDACTED);
  out = out.replace(GOOGLE_API_KEY_REGEX, REDACTED);
  out = out.replace(GITHUB_TOKEN_REGEX, REDACTED);
  out = out.replace(SLACK_TOKEN_REGEX, REDACTED);
  out = out.replace(STRIPE_KEY_REGEX, REDACTED);
  out = out.replace(JWT_REGEX, REDACTED);

  out = out.replace(BEARER_TOKEN_REGEX, (full, prefix: string, token: string) => {
    if (shouldSkipSecretValue(token)) return full;
    return `${prefix}${REDACTED}`;
  });

  out = out.replace(
    EXPLICIT_SECRET_ASSIGN_REGEX,
    (full, prefix: string, quote: string, value: string) => {
      if (shouldSkipSecretValue(value)) return full;
      // Avoid redacting trivial boolean/status words after `pass:` like "pass: yes" or "pass: ok"
      if (/\bpass\b/i.test(prefix) && !/\bpassword|passwd|passcode\b/i.test(prefix)) {
        if (/^(?:yes|no|ok|okay|done|true|false|fail|failed|passed|na|n\/a|\d+%)$/i.test(value)) {
          return full;
        }
      }
      return `${prefix}${quote}${REDACTED}${quote}`;
    }
  );

  return out;
}

interface SecretDetector {
  type: string;
  test: (text: string) => boolean;
}

const SECRET_DETECTORS: SecretDetector[] = [
  {
    type: 'OpenAI / API Key',
    test: (t) => {
      OPENAI_KEY_REGEX.lastIndex = 0;
      return OPENAI_KEY_REGEX.test(t);
    },
  },
  {
    type: 'AWS Access Key',
    test: (t) => {
      AWS_ACCESS_KEY_REGEX.lastIndex = 0;
      return AWS_ACCESS_KEY_REGEX.test(t);
    },
  },
  {
    type: 'Google API Key',
    test: (t) => {
      GOOGLE_API_KEY_REGEX.lastIndex = 0;
      return GOOGLE_API_KEY_REGEX.test(t);
    },
  },
  {
    type: 'GitHub Token',
    test: (t) => {
      GITHUB_TOKEN_REGEX.lastIndex = 0;
      return GITHUB_TOKEN_REGEX.test(t);
    },
  },
  {
    type: 'Slack Token',
    test: (t) => {
      SLACK_TOKEN_REGEX.lastIndex = 0;
      return SLACK_TOKEN_REGEX.test(t);
    },
  },
  {
    type: 'Stripe Key',
    test: (t) => {
      STRIPE_KEY_REGEX.lastIndex = 0;
      return STRIPE_KEY_REGEX.test(t);
    },
  },
  {
    type: 'JWT Token',
    test: (t) => {
      JWT_REGEX.lastIndex = 0;
      return JWT_REGEX.test(t);
    },
  },
  {
    type: 'Bearer Token',
    test: (t) => {
      BEARER_TOKEN_REGEX.lastIndex = 0;
      const m = BEARER_TOKEN_REGEX.exec(t);
      return Boolean(m && !shouldSkipSecretValue(m[2]));
    },
  },
  {
    type: 'Plaintext Password / Credential',
    test: (t) => {
      EXPLICIT_SECRET_ASSIGN_REGEX.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = EXPLICIT_SECRET_ASSIGN_REGEX.exec(t)) !== null) {
        const prefix = m[1] || '';
        const val = m[3] || '';
        if (shouldSkipSecretValue(val)) continue;
        if (/\bpass\b/i.test(prefix) && !/\bpassword|passwd|passcode\b/i.test(prefix)) {
          if (/^(?:yes|no|ok|okay|done|true|false|fail|failed|passed|na|n\/a|\d+%)$/i.test(val)) {
            continue;
          }
        }
        return true;
      }
      return false;
    },
  },
];

function buildMaskedSnippet(rawBody: string): string {
  const masked = redactSecrets(rawBody).replace(/\s+/g, ' ').trim();
  const idx = masked.indexOf(REDACTED);
  if (idx === -1) return masked.slice(0, 160);
  const start = Math.max(0, idx - 50);
  const end = Math.min(masked.length, idx + REDACTED.length + 70);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < masked.length ? '...' : '';
  return `${prefix}${masked.slice(start, end)}${suffix}`;
}

/**
 * Scans non-blocked, non-archived chats (last 200 messages each) for exposed plain-text
 * API keys, tokens, or passwords so Qone can proactively warn the user with secrets masked.
 */
export function scanExposedSecretsInChats(state: ClawWorkspace): ExposedSecretFinding[] {
  const findings: ExposedSecretFinding[] = [];
  const seen = new Set<string>();

  for (const chat of state.chats || []) {
    if (!chat || chat.permission === 'blocked' || chat.archived) continue;

    const recentMessages = (chat.messages || []).slice(-200);
    for (const msg of recentMessages) {
      const body = String(msg.body || '');
      if (!body || body.length < 8) continue;

      const matchedTypes: string[] = [];
      for (const detector of SECRET_DETECTORS) {
        if (detector.test(body)) {
          matchedTypes.push(detector.type);
        }
      }
      if (matchedTypes.length === 0) continue;

      const secretType = matchedTypes.join(', ');
      const dedupeKey = `${chat.id}:${msg.id || msg.timestamp}:${secretType}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      findings.push({
        chatName: chat.name || chat.phone || chat.id,
        phone: chat.phone || '',
        timestamp: msg.timestamp || chat.lastTimestamp || '',
        secretType,
        snippet: buildMaskedSnippet(body),
      });
    }
  }

  findings.sort((a, b) => (Date.parse(b.timestamp || '') || 0) - (Date.parse(a.timestamp || '') || 0));
  return findings;
}
