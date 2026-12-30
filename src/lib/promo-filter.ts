import { ClawChat } from './types';

/**
 * Comprehensive Promotional, Marketing, Transactional & Automated WhatsApp Bot Filter.
 * Used across WhatsApp sync, Today Matters, Briefings, Proactive Auto-Drafts, and Reminders
 * so commercial/promo blasts NEVER clutter your Today view or trigger notifications.
 */

export const PROMO_BRAND_NAME_REGEX =
  /\b(zomato|swiggy|instamart|blinkit|zepto|bigbasket|dunzo|licious|flipkart|amazon|myntra|nykaa|ajio|meesho|snapdeal|jiomart|tatacliq|croma|reliance\s+digital|lenskart|plum|mamaearth|boat|noise|makemytrip|goibibo|yatra|cleartrip|redbus|irctc|indigo|air\s+india|akasa|vistara|uber|ola|rapido|bookmyshow|district|pvr|inox|paytm|phonepe|gpay|google\s+pay|cred|razorpay|cashfree|navi\s+finserv|bajaj\s+finserv|bajaj|hdfc|icici|sbi|axis\s+bank|kotak|idfc|indusind|yes\s+bank|rbl|hsbc|citi|reserve\s+bank|rbi|mygov|uidai|epfo|airtel|jio|myjio|jio\s+home|vi\s+|vodafone|bsnl|act\s+fibernet|hathway|tata\s+play|star\s+health|policybazaar|acko|digit|lic\s|groww|zerodha|upstox|angel\s+one|kite|coin|naukri|shine|internshala|unacademy|byju|vedantu|scaler|upgrad|physicswallah|coursera|udemy|be10x|growthschool|outskill|spotify|netflix|hotstar|prime\s+video|sony\s+liv|zee5|apollo|1mg|pharmeasy|netmeds|practo|cult\.?fit|urban\s+company|dominos|domino'?s|kfc|mcdonald|pizza\s+hut|burger\s+king|starbucks|maggi|nestle|justdial|indiamart|sulekha|magicbricks|99acres|nobroker|housing\.com|olx|cars24|spinny|bluedart|delhivery|dtdc|shiprocket|ekart|xpressbees|ecom\s+express|hostinger|godaddy|shopify|canva|adobe|wix|perisclaw|qone|whatsapp|meta\s+ai)\b/i;

const TRANSACTIONAL_SERVICE_NAME_REGEX =
  /\b(jio|myjio|jio\s*home|jiofiber|airtel|vi\b|vodafone|bsnl|act\s+fibernet|hathway|tata\s+play|excitel|mtnl|hdfc|icici|sbi|state\s+bank|axis(?:\s+bank)?|kotak|idfc|indusind|yes\s+bank|rbl|hsbc|citi|canara\s+bank|bank\s+of\s+baroda|pnb|federal\s+bank|standard\s+chartered|reserve\s+bank|rbi|amex|phonepe|gpay|google\s+pay|paytm|razorpay|cred|navi(?:\s+finserv)?|cashfree|bajaj\s+finserv|bharatpe|mobikwik|freecharge|zerodha|groww|upstox|angel\s+one|epfo|bluedart|blue\s+dart|delhivery|dtdc|shiprocket|ekart|xpressbees|ecom\s+express|shadowfax|fedex|dhl|aramex|india\s+post|porter|dunzo|amazon|flipkart|makemytrip|goibibo|yatra|cleartrip|easemytrip|redbus|abhibus|irctc|ixigo|indigo|air\s+india|akasa|vistara|spicejet|uber|ola|rapido|agoda|booking\.com|airbnb|oyo)\b/i;

const TRANSACTIONAL_SERVICE_BODY_REGEX =
  /\b(a\/c\s*xx|credited\s+(?:with|by|to)|debited\s+(?:with|by|from)|available\s+bal(?:ance)?|upi\s*(?:ref|id|txn)|awb\s*(?:no|#|:)|out\s+for\s+delivery|delivered\s+successfully|track\s+your\s+(?:order|shipment)|bill\s+is\s+generated|plan\s+expiring|recharge\s+(?:now|successful|due)|pnr\s*(?:no|#|:)?|boarding\s+pass|e-?ticket|flight\s+\w+\d+|statement\s+is\s+ready|auto-?debit|emi\s+due)\b/i;

const PROMO_MESSAGE_BODY_REGEX =
  /\b(unsubscribe|opt[\s-]?out|reply\s+["']?stop["']?|stop\s+to\s+opt|promotional|limited[\s-]?time\s+offer|offer\s+valid|offer\s+ends|flat\s+\d+%\s*off|up\s*to\s+\d+%\s*off|save\s+\d+%|discount\s+code|coupon\s+code|promo\s+code|use\s+code\b|cashback|free\s+delivery|shop\s+now|order\s+now|book\s+now|buy\s+now|claim\s+now|grab\s+now|grab\s+your|register\s+now|enroll\s+now|enrol\s+now|free\s+webinar|live\s+webinar|masterclass|workshop\s+for\s+just|flash\s+sale|mega\s+sale|festive\s+sale|clearance\s+sale|deal\s+of\s+the\s+day|exclusive\s+offer|special\s+offer|pre[\s-]?approved\s+loan|instant\s+loan|personal\s+loan|loan\s+terms|credit\s+card\s+offer|zero\s+cost\s+emi|refer\s*&\s*earn|refer\s+and\s+earn|abhi\s+refer\s+karein|refer\s+karein|congratulations!\s+you|one[\s-]?time\s+password|\botp\b|verification\s+code|do\s+not\s+share\s+this\s+code|a\/c\s+xx|credited\s+(?:with|by|to)|debited\s+(?:with|by|from)|available\s+bal(?:ance)?|order\s+#\d+|order\s+id\s*:|awb\s*(?:no|#|:)|out\s+for\s+delivery|delivered\s+successfully|track\s+your\s+(?:order|shipment)|bill\s+is\s+generated|postpaid\s+bill|mobile\s+postpaid|airtel\s+postpaid|jio\s+postpaid|bill\s+from\s+\w+|monthly\s+statement|stopped\s+you\s+from\s+upgrading|upgrading\s+to\s+[\w\s]+member|silver\s+member|gold\s+member|plan\s+expiring|recharge\s+now|t&c\s+apply|terms\s+(&|and)\s+conditions\s+apply|don'?t\s+miss\s+out|last\s+chance|spots?\s+filling\s+fast|seats?\s+filling\s+fast|hurry\s+up|automated\s+message|this\s+is\s+an\s+auto[\s-]?generated|do\s+not\s+reply|no[\s-]?reply)\b/i;

const BUSINESS_LEAD_CHANNEL_REGEX =
  /\b(quantum\s*weave|new\s+lead\s+arrived|brandmint|qwai|lead\s+alert|discovery\s+call)\b/i;

export function isBusinessLeadAlertChat(chatName?: string, phone?: string, body?: string): boolean {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.endsWith('9187951538')) return true;
  if (BUSINESS_LEAD_CHANNEL_REGEX.test(`${chatName || ''} ${body || ''}`)) return true;
  return false;
}

const PROMO_EMOJI_BLAST_REGEX = /[🎉🔥💥🚀🎁💸📢⚡🤑✨🎯🛍️🏷️]/g;

/**
 * Returns true if a single message / sender is promotional, marketing, OTP, or automated system noise.
 */
export function isPromotionalOrAutomatedMessage(params: {
  chatName?: string;
  phone?: string;
  body?: string;
  isGroup?: boolean;
  ownerPhone?: string;
  hasOwnerReplied?: boolean;
}): boolean {
  const name = (params.chatName || '').trim();
  const body = (params.body || '').trim();
  const phone = (params.phone || '').replace(/\D/g, '');
  const ownerDigits = (params.ownerPhone || '').replace(/\D/g, '');

  // Never classify the user's own CRM / Business Lead channels (e.g. Quantum Weave leads) as promotional spam!
  if (isBusinessLeadAlertChat(name, phone, body)) return false;

  // Self / bot chats are never treated as "needs_you" inbox items
  if (name.toLowerCase().includes('(you)')) return true;
  if (phone.endsWith('9187951540')) return true;
  if (ownerDigits.length >= 10 && phone.endsWith(ownerDigits.slice(-10))) return true;

  // 1. Known brand / bank / courier / edtech / food / ecommerce automated sender
  if (name && PROMO_BRAND_NAME_REGEX.test(name)) {
    return true;
  }

  // 2. Explicit promotional / marketing / OTP / transactional template text
  if (body && PROMO_MESSAGE_BODY_REGEX.test(body)) {
    return true;
  }

  // 3. Unsolicited marketing blast heuristic (long emoji-heavy message with link where owner never replied)
  if (!params.isGroup && !params.hasOwnerReplied && body.length >= 120) {
    const emojiMatches = body.match(PROMO_EMOJI_BLAST_REGEX) || [];
    const hasLink = /https?:\/\/|wa\.me|bit\.ly|tinyurl/i.test(body);
    if (emojiMatches.length >= 3 && hasLink) {
      return true;
    }
    // Unsaved phone number sending long promotional template with multiple emojis
    const looksUnsavedPhone = /^\+?[\d\s\-()∙•·*]{7,}$/.test(name) || !name;
    if (looksUnsavedPhone && emojiMatches.length >= 2 && (hasLink || /\b(offer|free|rs\.?|₹|inr|join|click|link|discount|sale|webinar)\b/i.test(body))) {
      return true;
    }
  }

  return false;
}

/**
 * Evaluates an entire synced chat to decide if it is promotional/automated.
 * Note: If the owner actively replied back-and-forth in a human chat (e.g. discussing an order with a colleague),
 * we respect real human conversations unless the sender itself is a known brand bot or the latest inbound is promo/OTP.
 */
export function isPromotionalChat(chat: ClawChat, ownerPhone?: string): boolean {
  const msgs = chat.messages || [];
  const latestBody = chat.lastMessage || msgs[msgs.length - 1]?.body || '';
  if (isBusinessLeadAlertChat(chat.name, chat.phone, latestBody)) return false;

  const hasOwnerReplied = msgs.some((m) => m.direction === 'outbound');
  const name = (chat.name || '').trim();
  const phone = (chat.phone || '').replace(/\D/g, '');
  const ownerDigits = (ownerPhone || '').replace(/\D/g, '');

  // Self / bot chats are never treated as human inbox items
  if (name.toLowerCase().includes('(you)')) return true;
  if (phone.endsWith('9187951540')) return true;
  if (ownerDigits.length >= 10 && phone.endsWith(ownerDigits.slice(-10))) return true;

  // Known brand bots are always promotional/automated
  const isKnownBrandBot = Boolean(name && PROMO_BRAND_NAME_REGEX.test(name));
  if (isKnownBrandBot) return true;

  // If latest message is inbound and matches promo/OTP/blast patterns, filter it
  const latestIsPromo =
    chat.lastDirection === 'inbound' &&
    isPromotionalOrAutomatedMessage({
      chatName: chat.name,
      phone: chat.phone,
      body: latestBody,
      isGroup: chat.isGroup,
      ownerPhone,
      hasOwnerReplied,
    });
  if (latestIsPromo) return true;

  // Fix sticky chat.isPromotional bug: only trust a previously stored isPromotional flag
  // when the owner has NEVER replied (1-way inbound promo). If the owner actively replied
  // to a non-brand human contact and the latest message is not promo, do not keep it stuck!
  if (chat.isPromotional && !hasOwnerReplied) return true;

  // Check if all recent messages (last 3) are 1-way inbound promo blasts with zero owner replies
  if (!hasOwnerReplied && !chat.isGroup && msgs.length > 0) {
    const recentBodies = msgs
      .slice(-3)
      .map((m) => m.body || '')
      .join(' ');
    if (PROMO_MESSAGE_BODY_REGEX.test(recentBodies)) {
      return true;
    }
  }

  return false;
}

/**
 * Returns true for transactional service accounts: telecoms (Jio, Airtel, Vi, BSNL, MyJio),
 * banks (HDFC, ICICI, SBI, Axis, Kotak, IDFC, RBI), payments (PhonePe, GPay, Paytm, Razorpay,
 * CRED, Navi), and couriers/travel so tools can specifically target them when asked.
 */
export function isTransactionalServiceChat(chat: ClawChat): boolean {
  if (!chat || chat.isGroup) return false;
  const name = (chat.name || '').trim();
  if (name && TRANSACTIONAL_SERVICE_NAME_REGEX.test(name)) {
    return true;
  }

  const msgs = chat.messages || [];
  const hasOwnerReplied = msgs.some((m) => m.direction === 'outbound');
  if (!hasOwnerReplied) {
    const sample = [chat.lastMessage || '', ...msgs.slice(-5).map((m) => m.body || '')].join(' ');
    if (TRANSACTIONAL_SERVICE_BODY_REGEX.test(sample)) {
      return true;
    }
  }

  return false;
}
