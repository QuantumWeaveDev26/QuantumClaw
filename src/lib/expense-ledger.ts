import { ClawWorkspace, LedgerEntry } from './types';
import {
  appendGoogleSheetRow,
  createGoogleSheet,
  getGmailMessageDetail,
  listGmailMessages,
  readGoogleSheetRows,
  searchGoogleDriveFiles,
} from './google-workspace';
import { redactSecrets } from './secret-guard';
import { validateAndSanitizeReply } from './wa-search';

export interface ExpenseLedgerScanResult {
  entries: LedgerEntry[];
  totalExpenseInr: number;
  totalIncomeInr: number;
  netInr: number;
  byCategory: Record<string, number>;
  upcomingRenewals: LedgerEntry[];
  addedCount: number;
  summaryText: string;
}

const PROMO_NON_TXN_REGEX =
  /\b(pre[\s-]?approved|instant\s+loan|personal\s+loan|loan\s+up\s*to|credit\s+limit|flat\s+\d+%\s*off|up\s*to\s+\d+%\s*off|save\s+(?:up\s*to\s*)?(?:₹|rs\.?|inr)|cashback\s+up\s*to|win\s+up\s*to|starting\s+(?:at|from)\s*(?:₹|rs\.?|inr)|offer\s+valid|limited[\s-]?time\s+offer|apply\s+now|register\s+now|enroll\s+now|workshop\s+for\s+just|webinar|masterclass|eligible\s+for|get\s+up\s*to)\b/i;

const STRONG_TXN_PROOF_REGEX =
  /\b(debited|credited|paid\s+(?:successfully|to|for|via|on)?|payment\s+(?:of|successful|confirmed|received|processed|completed)|spent\s+(?:on|at)|deducted|auto-?debit|upi\s*(?:ref|txn|id)|utr\s*(?:no|id|#|:)?|order\s+(?:confirmed|placed|delivered|#\s*[a-z0-9-]+|id\s*[:#]?\s*[a-z0-9-]+)|booking\s+(?:confirmed|id\s*[:#]?\s*[a-z0-9-]+)|ticket\s+(?:booked|confirmed)|recharge\s+(?:successful|done|of)|bill\s+(?:paid|generated|amount|due)|invoice\s*(?:no|#|number)?\s*[:#]?\s*[a-z0-9-]+|receipt\s+(?:for|from|#)|subscription\s+(?:renewed|billed|charged)|a\/c\s*xx\d+|txn\s*(?:id|ref|of)|transferred\s+(?:₹|rs\.?|inr))\b/i;

const EXPENSE_VERB_REGEX =
  /\b(debited|paid|spent|deducted|charged|billed|auto-?debit|withdrawn|purchased|order\s+(?:confirmed|placed|total|amount|delivered)|booking\s+(?:confirmed|total|amount)|recharge|bill\s+(?:amount|generated|paid|due)|sent\s+(?:₹|rs\.?|inr)|transferred\s+to|payment\s+of|subscription)\b/i;

const INCOME_VERB_REGEX =
  /\b(credited\s+(?:to\s+your|with|by|into|in\s+your)|payment\s+received|received\s+(?:₹|rs\.?|inr|payment|from)|deposited|refund\s+(?:credited|processed|received)|payout\s+credited|salary\s+credited)\b/i;

const DEBIT_TO_MERCHANT_REGEX =
  /\bdebited\b[\s\S]{0,120}\bcredited\s+to\b/i;

const KNOWN_VENDORS: Array<{ pattern: RegExp; name: string; category: LedgerEntry['category'] }> = [
  { pattern: /\bswiggy\s*instamart\b/i, name: 'Swiggy Instamart', category: 'food' },
  { pattern: /\bswiggy\b/i, name: 'Swiggy', category: 'food' },
  { pattern: /\bzomato\b/i, name: 'Zomato', category: 'food' },
  { pattern: /\bblinkit\b/i, name: 'Blinkit', category: 'food' },
  { pattern: /\bzepto\b/i, name: 'Zepto', category: 'food' },
  { pattern: /\bbigbasket\b/i, name: 'BigBasket', category: 'food' },
  { pattern: /\blicious\b/i, name: 'Licious', category: 'food' },
  { pattern: /\bdomino'?s\b/i, name: "Domino's", category: 'food' },
  { pattern: /\bstarbucks\b/i, name: 'Starbucks', category: 'food' },
  { pattern: /\bredbus\b/i, name: 'RedBus', category: 'travel' },
  { pattern: /\babhibus\b/i, name: 'AbhiBus', category: 'travel' },
  { pattern: /\birctc\b/i, name: 'IRCTC', category: 'travel' },
  { pattern: /\bindigo\b/i, name: 'IndiGo', category: 'travel' },
  { pattern: /\bair\s*india\b/i, name: 'Air India', category: 'travel' },
  { pattern: /\bakasa\b/i, name: 'Akasa Air', category: 'travel' },
  { pattern: /\bvistara\b/i, name: 'Vistara', category: 'travel' },
  { pattern: /\bspicejet\b/i, name: 'SpiceJet', category: 'travel' },
  { pattern: /\bmakemytrip\b/i, name: 'MakeMyTrip', category: 'travel' },
  { pattern: /\bgoibibo\b/i, name: 'Goibibo', category: 'travel' },
  { pattern: /\bcleartrip\b/i, name: 'Cleartrip', category: 'travel' },
  { pattern: /\bixigo\b/i, name: 'ixigo', category: 'travel' },
  { pattern: /\buber\b/i, name: 'Uber', category: 'travel' },
  { pattern: /\bola\b/i, name: 'Ola', category: 'travel' },
  { pattern: /\brapido\b/i, name: 'Rapido', category: 'travel' },
  { pattern: /\boyo\b/i, name: 'OYO', category: 'travel' },
  { pattern: /\bairbnb\b/i, name: 'Airbnb', category: 'travel' },
  { pattern: /\bjiofiber\b/i, name: 'JioFiber', category: 'telecom' },
  { pattern: /\b(?:myjio|jio\s*home|jio)\b/i, name: 'Jio', category: 'telecom' },
  { pattern: /\bairtel\b/i, name: 'Airtel', category: 'telecom' },
  { pattern: /\b(?:vodafone|vi\s+postpaid|vi\s+prepaid)\b/i, name: 'Vi', category: 'telecom' },
  { pattern: /\bbsnl\b/i, name: 'BSNL', category: 'telecom' },
  { pattern: /\bact\s+fibernet\b/i, name: 'ACT Fibernet', category: 'telecom' },
  { pattern: /\btata\s+play\b/i, name: 'Tata Play', category: 'telecom' },
  { pattern: /\bopenai|chatgpt\b/i, name: 'OpenAI', category: 'software' },
  { pattern: /\banthropic|claude\b/i, name: 'Anthropic', category: 'software' },
  { pattern: /\bcursor\b/i, name: 'Cursor', category: 'software' },
  { pattern: /\bgithub\b/i, name: 'GitHub', category: 'software' },
  { pattern: /\bvercel\b/i, name: 'Vercel', category: 'software' },
  { pattern: /\bcloudflare\b/i, name: 'Cloudflare', category: 'software' },
  { pattern: /\baws|amazon\s+web\s+services\b/i, name: 'AWS', category: 'software' },
  { pattern: /\bgoogle\s+(?:cloud|workspace|one)\b/i, name: 'Google Cloud/Workspace', category: 'software' },
  { pattern: /\bcanva\b/i, name: 'Canva', category: 'software' },
  { pattern: /\badobe\b/i, name: 'Adobe', category: 'software' },
  { pattern: /\bhostinger\b/i, name: 'Hostinger', category: 'software' },
  { pattern: /\bgodaddy\b/i, name: 'GoDaddy', category: 'software' },
  { pattern: /\bshopify\b/i, name: 'Shopify', category: 'software' },
  { pattern: /\belevenlabs\b/i, name: 'ElevenLabs', category: 'software' },
  { pattern: /\bsupabase\b/i, name: 'Supabase', category: 'software' },
  { pattern: /\bnetflix\b/i, name: 'Netflix', category: 'software' },
  { pattern: /\bspotify\b/i, name: 'Spotify', category: 'software' },
  { pattern: /\bhotstar\b/i, name: 'Disney+ Hotstar', category: 'software' },
  { pattern: /\bamazon(?:\.in|\s+pay)?\b/i, name: 'Amazon', category: 'other' },
  { pattern: /\bflipkart\b/i, name: 'Flipkart', category: 'other' },
  { pattern: /\bbookmyshow\b/i, name: 'BookMyShow', category: 'other' },
  { pattern: /\bbescom|tata\s+power|adani\s+electricity|mseb\b/i, name: 'Electricity Bill', category: 'bills' },
  { pattern: /\brazorpay\b/i, name: 'Razorpay', category: 'client_payment' },
];

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

function formatIstDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function extractIndianCurrencyAmount(text: string): number | null {
  if (!text) return null;
  const regex =
    /(?:₹|\brs\.?\s*|\binr\s*)(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/gi;
  const found: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const val = Number((m[1] || '').replace(/,/g, ''));
    if (Number.isFinite(val) && val >= 1 && val <= 100_000_000) {
      found.push(val);
    }
  }
  if (found.length === 0) return null;
  // Prefer the first transaction amount (usually the debited/paid amount rather than available balance)
  return +found[0].toFixed(2);
}

function extractRefOrUtr(text: string): string | undefined {
  const patterns = [
    /\b(?:utr|upi\s*ref(?:\s*no)?|ref(?:\s*no|\s*id)?|rrn|txn\s*id|transaction\s*id)\s*[:#-]?\s*([A-Z0-9-]{6,26})\b/i,
    /\b(?:order\s*(?:id|no|#)|booking\s*(?:id|no|#)|invoice\s*(?:id|no|#)|pnr\s*(?:no|#)?)\s*[:#-]?\s*([A-Z0-9-]{5,24})\b/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1] && !/^(?:is|the|for|your|has|was|and|from|date|time|paid|amount)$/i.test(m[1])) {
      return m[1].trim();
    }
  }
  return undefined;
}

function parseDateExpressionToIso(raw: string, baseDateMs: number): string | undefined {
  const clean = raw.trim().replace(/(\d)(st|nd|rd|th)\b/gi, '$1');

  // YYYY-MM-DD
  const isoMatch = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const dt = new Date(Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]), 6, 0, 0));
    if (!Number.isNaN(dt.getTime())) return dt.toISOString();
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = clean.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]) - 1;
    let year = Number(dmyMatch[3]);
    if (year < 100) year += 2000;
    const dt = new Date(Date.UTC(year, month, day, 6, 0, 0));
    if (!Number.isNaN(dt.getTime()) && dt.getUTCDate() === day) return dt.toISOString();
  }

  // DD Mon YYYY or DD Mon
  const dMonY = clean.match(/^(\d{1,2})\s+([a-z]{3,9})(?:,?\s+(\d{2,4}))?$/i);
  if (dMonY) {
    const day = Number(dMonY[1]);
    const month = MONTH_MAP[dMonY[2].toLowerCase()];
    if (month !== undefined) {
      const base = new Date(baseDateMs || Date.now());
      let year = dMonY[3] ? Number(dMonY[3]) : base.getUTCFullYear();
      if (year < 100) year += 2000;
      let dt = new Date(Date.UTC(year, month, day, 6, 0, 0));
      // If no explicit year and parsed date is > 60 days before baseDate, roll to next year
      if (!dMonY[3] && dt.getTime() < baseDateMs - 60 * 86_400_000) {
        dt = new Date(Date.UTC(year + 1, month, day, 6, 0, 0));
      }
      if (!Number.isNaN(dt.getTime())) return dt.toISOString();
    }
  }

  // Mon DD, YYYY
  const monDY = clean.match(/^([a-z]{3,9})\s+(\d{1,2})(?:,?\s+(\d{2,4}))?$/i);
  if (monDY) {
    const month = MONTH_MAP[monDY[1].toLowerCase()];
    const day = Number(monDY[2]);
    if (month !== undefined) {
      const base = new Date(baseDateMs || Date.now());
      let year = monDY[3] ? Number(monDY[3]) : base.getUTCFullYear();
      if (year < 100) year += 2000;
      let dt = new Date(Date.UTC(year, month, day, 6, 0, 0));
      if (!monDY[3] && dt.getTime() < baseDateMs - 60 * 86_400_000) {
        dt = new Date(Date.UTC(year + 1, month, day, 6, 0, 0));
      }
      if (!Number.isNaN(dt.getTime())) return dt.toISOString();
    }
  }

  return undefined;
}

function extractRenewalIso(text: string, txnDateMs: number): string | undefined {
  const datePattern =
    '(?:\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[/-]\\d{1,2}[/-]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*(?:,?\\s+\\d{2,4})?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{2,4})?)';
  const renewRegex = new RegExp(
    `\\b(?:valid\\s+(?:till|until|upto|up\\s+to|through)|expires?\\s+on|expiring\\s+on|renews?\\s+on|next\\s+(?:billing|renewal)\\s+(?:date|on)|due\\s+(?:date|by|on))\\s*[:\\-]?\\s*(${datePattern})`,
    'i'
  );
  const m = text.match(renewRegex);
  if (m?.[1]) {
    const parsed = parseDateExpressionToIso(m[1], txnDateMs);
    if (parsed) return parsed;
  }

  // Handle "validity: 28 days" / "valid for 84 days"
  const daysMatch = text.match(/\b(?:valid(?:ity)?\s*(?:for|:)?\s*)(\d{1,3})\s*days?\b/i);
  if (daysMatch?.[1] && txnDateMs > 0) {
    const days = Number(daysMatch[1]);
    if (days >= 7 && days <= 366) {
      return new Date(txnDateMs + days * 86_400_000).toISOString();
    }
  }

  return undefined;
}

function classifyDirection(text: string): 'expense' | 'income' {
  // Indian bank UPI SMS: "Rs 500 debited from A/c XX123 and credited to Swiggy" => expense!
  if (DEBIT_TO_MERCHANT_REGEX.test(text)) return 'expense';

  const hasIncome = INCOME_VERB_REGEX.test(text);
  const hasExpense = EXPENSE_VERB_REGEX.test(text);

  if (hasIncome && !hasExpense) return 'income';
  if (hasExpense && !hasIncome) return 'expense';
  if (hasIncome && hasExpense) {
    const incIdx = text.search(INCOME_VERB_REGEX);
    const expIdx = text.search(EXPENSE_VERB_REGEX);
    return incIdx < expIdx ? 'income' : 'expense';
  }
  return 'expense';
}

function detectVendorAndCategory(params: {
  text: string;
  sourceChatName: string;
  direction: 'expense' | 'income';
}): { vendor: string; category: LedgerEntry['category'] } {
  const combined = `${params.sourceChatName} ${params.text}`;

  for (const item of KNOWN_VENDORS) {
    if (item.pattern.test(combined)) {
      const cat: LedgerEntry['category'] =
        params.direction === 'income' && item.category === 'other'
          ? 'client_payment'
          : item.category;
      return { vendor: item.name, category: cat };
    }
  }

  // Try extracting merchant from "paid to <Merchant>" / "to VPA <name>" / "at <Merchant>" / "from <Client>"
  let vendor = '';
  const merchantMatch =
    params.text.match(
      /\b(?:paid\s+to|transferred\s+to|credited\s+to|sent\s+to|spent\s+at|purchase\s+at|order\s+from|billed\s+by)\s+([A-Za-z0-9&.' -]{2,36}?)(?=\s+(?:on|via|using|ref|utr|upi|for|worth|rs\.?|inr|₹|\.)|$)/i
    ) ||
    params.text.match(/\breceived\s+from\s+([A-Za-z0-9&.' -]{2,36}?)(?=\s+(?:on|via|ref|utr|for|\.)|$)/i);

  if (merchantMatch?.[1]) {
    vendor = merchantMatch[1].trim().replace(/[-:,]+$/, '');
  }

  if (!vendor) {
    // Strip email address angle brackets if Gmail sender
    vendor = params.sourceChatName
      .replace(/<[^>]+>/g, '')
      .replace(/["']/g, '')
      .trim()
      .slice(0, 42);
  }
  if (!vendor) vendor = 'Unknown Vendor';

  // Category inference from keywords
  let category: LedgerEntry['category'] = 'other';
  if (
    /\b(flight|train|bus|cab|taxi|metro|hotel|pnr|boarding|ticket|fastag|airport|travel|trip)\b/i.test(
      combined
    )
  ) {
    category = 'travel';
  } else if (
    /\b(food|restaurant|cafe|coffee|dinner|lunch|breakfast|grocery|groceries|biryani|pizza|meal)\b/i.test(
      combined
    )
  ) {
    category = 'food';
  } else if (
    /\b(recharge|broadband|fiber|postpaid|prepaid|dth|sim|data\s+pack|telecom|mobile\s+bill)\b/i.test(
      combined
    )
  ) {
    category = 'telecom';
  } else if (
    /\b(subscription|saas|cloud|server|domain|hosting|api\s+credits|license|plan\s+renew|software|workspace|ai\s+pro)\b/i.test(
      combined
    )
  ) {
    category = 'software';
  } else if (
    /\b(electricity|power\s+bill|water\s+bill|gas\s+bill|rent|maintenance|insurance|emi|credit\s+card\s+bill|utility|gst|tax)\b/i.test(
      combined
    )
  ) {
    category = 'bills';
  } else if (
    params.direction === 'income' ||
    /\b(retainer|client|milestone|advance\s+for|project\s+payment|brandmint|qwai|invoice\s+paid)\b/i.test(
      combined
    )
  ) {
    category = 'client_payment';
  }

  return { vendor, category };
}

function parseTransactionCandidate(params: {
  text: string;
  dateIso: string;
  source: 'whatsapp' | 'gmail';
  sourceChatName: string;
  uniqueSeed: string;
}): LedgerEntry | null {
  const body = (params.text || '').replace(/\s+/g, ' ').trim();
  if (!body || body.length < 8) return null;

  const hasStrongProof = STRONG_TXN_PROOF_REGEX.test(body);
  if (!hasStrongProof) return null;

  // Reject pure promo / loan / discount ads unless unambiguous debit/credit/UTR proof is present
  if (
    PROMO_NON_TXN_REGEX.test(body) &&
    !/\b(debited|credited|utr|upi\s*ref|a\/c\s*xx|order\s+confirmed|booking\s+confirmed|payment\s+successful)\b/i.test(
      body
    )
  ) {
    return null;
  }

  const amountInr = extractIndianCurrencyAmount(body);
  if (!amountInr || amountInr <= 0) return null;

  const direction = classifyDirection(body);
  const { vendor, category } = detectVendorAndCategory({
    text: body,
    sourceChatName: params.sourceChatName,
    direction,
  });
  const refId = extractRefOrUtr(body);
  const txnMs = Date.parse(params.dateIso) || Date.now();
  const recurringRenewalIso = extractRenewalIso(body, txnMs);

  const safeDateIso = Number.isNaN(Date.parse(params.dateIso))
    ? new Date().toISOString()
    : new Date(params.dateIso).toISOString();

  return {
    id: `led_${params.source}_${params.uniqueSeed.replace(/[^a-zA-Z0-9]/g, '').slice(-14)}_${Math.round(amountInr)}`,
    dateIso: safeDateIso,
    vendor,
    amountInr,
    direction,
    category,
    source: params.source,
    sourceChatName: params.sourceChatName,
    ...(refId ? { refId } : {}),
    ...(recurringRenewalIso ? { recurringRenewalIso } : {}),
    notes: redactSecrets(body).slice(0, 180),
  };
}

function buildDedupeKey(entry: LedgerEntry): string {
  if (entry.refId && entry.refId.length >= 5) {
    return `ref:${entry.refId.toLowerCase()}|${Math.round(entry.amountInr)}`;
  }
  const day = (entry.dateIso || '').slice(0, 10);
  const vendorKey = (entry.vendor || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 18);
  return `sig:${day}|${entry.direction}|${Math.round(entry.amountInr)}|${vendorKey}`;
}

export async function scanExpenseLedger(
  state: ClawWorkspace,
  opts?: { daysBack?: number; includeGmail?: boolean; userId?: string }
): Promise<ExpenseLedgerScanResult> {
  const daysBack = Math.min(Math.max(1, opts?.daysBack ?? 30), 365);
  const includeGmail = opts?.includeGmail ?? true;
  const userId = opts?.userId || 'owner';
  const nowMs = Date.now();
  const cutoffMs = nowMs - daysBack * 86_400_000;

  const discovered: LedgerEntry[] = [];

  // 1. Scan synced WhatsApp chats (INCLUDING transactional service chats like banks, UPI, Swiggy, Jio, RedBus, Amazon, IRCTC; excluding blocked/archived!)
  for (const chat of state.chats || []) {
    if (!chat || chat.permission === 'blocked' || chat.archived) continue;
    const chatName = chat.name || chat.verifiedBusinessName || chat.phone || chat.id;
    const msgs = chat.messages || [];

    for (const msg of msgs) {
      const tsMs = Date.parse(msg.timestamp || '') || 0;
      if (tsMs > 0 && tsMs < cutoffMs) continue;
      const entry = parseTransactionCandidate({
        text: msg.body || '',
        dateIso: msg.timestamp || chat.lastTimestamp || new Date().toISOString(),
        source: 'whatsapp',
        sourceChatName: chatName,
        uniqueSeed: `${chat.id}_${msg.id || tsMs}`,
      });
      if (entry) discovered.push(entry);
    }
  }

  // 2. Scan recent Gmail receipts if includeGmail & Google connected
  if (includeGmail && state.settings.googleOAuth?.accessToken) {
    try {
      const gmailQuery = `(receipt OR invoice OR UPI OR debited OR paid OR order OR booking OR recharge) newer_than:${daysBack}d`;
      const gmailRes = await listGmailMessages(state, gmailQuery, 25, userId);
      if (gmailRes.ok && Array.isArray(gmailRes.messages)) {
        const needsFullBody: typeof gmailRes.messages = [];

        for (const gm of gmailRes.messages) {
          const combined = `${gm.subject || ''} ${gm.snippet || ''}`;
          const parsed = parseTransactionCandidate({
            text: combined,
            dateIso: gm.date || new Date().toISOString(),
            source: 'gmail',
            sourceChatName: gm.from || 'Gmail',
            uniqueSeed: gm.id,
          });
          if (parsed) {
            discovered.push(parsed);
          } else if (
            STRONG_TXN_PROOF_REGEX.test(combined) &&
            !extractIndianCurrencyAmount(combined) &&
            needsFullBody.length < 4
          ) {
            needsFullBody.push(gm);
          }
        }

        // Fetch full body for up to 4 strong receipt emails whose snippet omitted the Rupee total
        if (needsFullBody.length > 0) {
          const details = await Promise.all(
            needsFullBody.map((gm) =>
              getGmailMessageDetail(state, gm.id, userId).catch(() => ({ ok: false as const }))
            )
          );
          for (const d of details) {
            if (!d.ok || !d.message) continue;
            const parsed = parseTransactionCandidate({
              text: `${d.message.subject} ${d.message.body.slice(0, 2200)}`,
              dateIso: d.message.date || new Date().toISOString(),
              source: 'gmail',
              sourceChatName: d.message.from || 'Gmail',
              uniqueSeed: d.message.id,
            });
            if (parsed) discovered.push(parsed);
          }
        }
      }
    } catch {
      // Non-fatal: continue with WhatsApp ledger entries
    }
  }

  // 3. Merge deduplicated entries into state.ledgerEntries (preserve manual entries, cap at 500)
  const existing = Array.isArray(state.ledgerEntries) ? [...state.ledgerEntries] : [];
  const seenKeys = new Set<string>();
  const merged: LedgerEntry[] = [];

  for (const e of existing) {
    if (!e || typeof e.amountInr !== 'number') continue;
    const key = buildDedupeKey(e);
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      merged.push(e);
    }
  }

  let addedCount = 0;
  for (const item of discovered) {
    const key = buildDedupeKey(item);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    merged.push(item);
    addedCount++;
  }

  merged.sort((a, b) => (Date.parse(b.dateIso || '') || 0) - (Date.parse(a.dateIso || '') || 0));

  // Cap at 500 while preserving manual entries
  if (merged.length > 500) {
    const manuals = merged.filter((e) => e.source === 'manual');
    const autoBudget = Math.max(0, 500 - manuals.length);
    const autos = merged.filter((e) => e.source !== 'manual').slice(0, autoBudget);
    const combined = [...manuals, ...autos].sort(
      (a, b) => (Date.parse(b.dateIso || '') || 0) - (Date.parse(a.dateIso || '') || 0)
    );
    state.ledgerEntries = combined.slice(0, 500);
  } else {
    state.ledgerEntries = merged;
  }

  // 4. Filter entries for the requested window & compute metrics
  const entries = state.ledgerEntries.filter((e) => {
    const ts = Date.parse(e.dateIso || '') || 0;
    return ts >= cutoffMs;
  });

  let totalExpenseInr = 0;
  let totalIncomeInr = 0;
  const byCategory: Record<string, number> = {};

  for (const e of entries) {
    if (e.direction === 'income') {
      totalIncomeInr += e.amountInr;
    } else {
      totalExpenseInr += e.amountInr;
    }
    byCategory[e.category] = +((byCategory[e.category] || 0) + e.amountInr).toFixed(2);
  }

  totalExpenseInr = +totalExpenseInr.toFixed(2);
  totalIncomeInr = +totalIncomeInr.toFixed(2);
  const netInr = +(totalIncomeInr - totalExpenseInr).toFixed(2);

  // Upcoming renewals within next 7 days (including due today)
  const sevenDaysAheadMs = nowMs + 7 * 86_400_000;
  const upcomingRenewals = state.ledgerEntries
    .filter((e) => {
      if (!e.recurringRenewalIso) return false;
      const rMs = Date.parse(e.recurringRenewalIso);
      return !Number.isNaN(rMs) && rMs >= nowMs - 86_400_000 && rMs <= sevenDaysAheadMs;
    })
    .sort(
      (a, b) =>
        (Date.parse(a.recurringRenewalIso || '') || 0) -
        (Date.parse(b.recurringRenewalIso || '') || 0)
    );

  // 5. Crisp Perisclaw summaryText
  const lines: string[] = [
    `*Expense & Revenue Ledger (Last ${daysBack}d)*`,
    '',
    `• *Spent:* ${formatInr(totalExpenseInr)}  |  *Received:* ${formatInr(totalIncomeInr)}  |  *Net:* ${netInr >= 0 ? '+' : '-'}${formatInr(Math.abs(netInr))}`,
    `• *Transactions:* ${entries.length} total${addedCount > 0 ? ` (${addedCount} new synced)` : ''}`,
  ];

  const topCats = Object.entries(byCategory)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  if (topCats.length > 0) {
    lines.push(
      '',
      `*By Category:* ${topCats.map(([cat, amt]) => `${cat.replace('_', ' ')}: ${formatInr(amt)}`).join(' · ')}`
    );
  }

  if (upcomingRenewals.length > 0) {
    lines.push('', `*Upcoming Renewals (Next 7 Days):*`);
    for (const r of upcomingRenewals.slice(0, 5)) {
      lines.push(
        `• *${r.vendor}* (${formatInr(r.amountInr)}) — renews/expires ${formatIstDate(r.recurringRenewalIso)}`
      );
    }
  }

  if (entries.length > 0) {
    lines.push('', `*Latest Entries:*`);
    for (const e of entries.slice(0, 6)) {
      const sign = e.direction === 'income' ? '+' : '-';
      lines.push(
        `• ${formatIstDate(e.dateIso)} · *${e.vendor}* ${sign}${formatInr(e.amountInr)} (${e.category.replace('_', ' ')}, ${e.source})`
      );
    }
  } else {
    lines.push('', 'No UPI receipts, invoices, or transaction alerts found in this window.');
  }

  return {
    entries,
    totalExpenseInr,
    totalIncomeInr,
    netInr,
    byCategory,
    upcomingRenewals,
    addedCount,
    summaryText: validateAndSanitizeReply(lines.join('\n')),
  };
}

export async function syncLedgerToGoogleSheet(
  state: ClawWorkspace,
  userId: string,
  sheetName = 'Qone Expense & Revenue Ledger'
): Promise<{ ok: boolean; sheetUrl?: string; rowsAppended?: number; error?: string }> {
  const entries = Array.isArray(state.ledgerEntries) ? state.ledgerEntries : [];
  if (entries.length === 0) {
    return {
      ok: false,
      error: 'No ledger entries available to sync yet. Run an expense ledger scan first.',
    };
  }

  const headers = [
    'Date (IST)',
    'Direction',
    'Vendor',
    'Amount (INR)',
    'Category',
    'Source',
    'Chat / Sender',
    'Ref / UTR',
    'Renewal Date',
    'Notes',
    'Entry ID',
  ];

  const toRow = (e: LedgerEntry): string[] => [
    formatIstDate(e.dateIso),
    e.direction,
    e.vendor,
    String(e.amountInr),
    e.category,
    e.source,
    e.sourceChatName,
    e.refId || '',
    e.recurringRenewalIso ? formatIstDate(e.recurringRenewalIso) : '',
    redactSecrets(e.notes || '').slice(0, 140),
    e.id,
  ];

  const searchRes = await searchGoogleDriveFiles(
    state,
    sheetName,
    'application/vnd.google-apps.spreadsheet',
    5,
    false,
    userId
  );
  if (!searchRes.ok) {
    return { ok: false, error: searchRes.error || 'Could not access Google Drive.' };
  }

  const existingSheet = (searchRes.files || []).find(
    (f) => f.name.trim().toLowerCase() === sheetName.trim().toLowerCase()
  ) || searchRes.files?.[0];

  if (!existingSheet) {
    const rows = entries.slice(0, 200).map(toRow);
    const created = await createGoogleSheet(
      state,
      { title: sheetName, headers, rows },
      userId
    );
    if (!created.ok) {
      return { ok: false, error: created.error || 'Failed to create Google Sheet.' };
    }
    return {
      ok: true,
      sheetUrl: created.spreadsheetUrl,
      rowsAppended: rows.length,
    };
  }

  // Read existing sheet to avoid appending duplicates
  const existingRowsRes = await readGoogleSheetRows(state, existingSheet.id, 'A1:K600', userId);
  const existingIds = new Set<string>();
  const existingSignatures = new Set<string>();
  if (existingRowsRes.ok && Array.isArray(existingRowsRes.rows)) {
    for (const r of existingRowsRes.rows.slice(1)) {
      if (r[10]) existingIds.add(String(r[10]).trim());
      if (r[0] && r[2] && r[3]) {
        existingSignatures.add(`${r[0]}|${r[1]}|${r[2]}|${r[3]}`.toLowerCase());
      }
    }
  }

  const toAppend = entries.filter((e) => {
    if (existingIds.has(e.id)) return false;
    const sig = `${formatIstDate(e.dateIso)}|${e.direction}|${e.vendor}|${e.amountInr}`.toLowerCase();
    return !existingSignatures.has(sig);
  });

  let rowsAppended = 0;
  for (const e of toAppend.slice(0, 100)) {
    const appendRes = await appendGoogleSheetRow(state, existingSheet.id, toRow(e), 'A1', userId);
    if (!appendRes.ok) {
      return {
        ok: rowsAppended > 0,
        sheetUrl: existingSheet.webViewLink || `https://docs.google.com/spreadsheets/d/${existingSheet.id}/edit`,
        rowsAppended,
        error: appendRes.error,
      };
    }
    rowsAppended++;
  }

  return {
    ok: true,
    sheetUrl:
      existingSheet.webViewLink ||
      `https://docs.google.com/spreadsheets/d/${existingSheet.id}/edit`,
    rowsAppended,
  };
}
