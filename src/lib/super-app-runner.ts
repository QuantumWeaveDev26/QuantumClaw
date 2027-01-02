import { ClawWorkspace, PhoneActionTask } from './types';
import { searchWhatsAppMessages, validateAndSanitizeReply } from './wa-search';
import { getGmailMessageDetail, listGmailMessages } from './google-workspace';
import { redactSecrets } from './secret-guard';

export interface SuperAppCatalogEntry {
  name: string;
  category: string;
  webUrl: string;
  myOrdersUrl: string;
  buildDeepLink: (query: string) => string;
  buildSearchWebUrl: (query: string) => string;
}

export type SuperAppKey =
  | 'abhibus'
  | 'redbus'
  | 'swiggy'
  | 'zomato'
  | 'blinkit'
  | 'zepto'
  | 'amazon'
  | 'irctc'
  | 'makemytrip'
  | 'uber'
  | 'ola'
  | 'rapido'
  | 'bookmyshow'
  | 'jio'
  | 'airtel';

export const SUPER_APP_CATALOG: Record<SuperAppKey, SuperAppCatalogEntry> = {
  abhibus: {
    name: 'AbhiBus',
    category: 'Bus & Travel',
    webUrl: 'https://www.abhibus.com',
    myOrdersUrl: 'https://www.abhibus.com/mybookings',
    buildDeepLink: () => 'abhibus://home',
    buildSearchWebUrl: () => 'https://www.abhibus.com',
  },
  redbus: {
    name: 'RedBus',
    category: 'Bus & Travel',
    webUrl: 'https://www.redbus.in/',
    myOrdersUrl: 'https://www.redbus.in/Home/PrintTicket',
    buildDeepLink: (query: string) => {
      const q = (query || '').trim();
      return q ? `redbus://search?q=${encodeURIComponent(q)}` : 'redbus://';
    },
    buildSearchWebUrl: (query: string) => {
      const q = (query || '').trim();
      return q
        ? `https://www.redbus.in/bus-tickets?q=${encodeURIComponent(q)}`
        : 'https://www.redbus.in/Home/PrintTicket';
    },
  },
  swiggy: {
    name: 'Swiggy',
    category: 'Food & Instamart',
    webUrl: 'https://www.swiggy.com/',
    myOrdersUrl: 'https://www.swiggy.com/my-account/orders',
    buildDeepLink: (query: string) => {
      const q = (query || '').trim();
      return q ? `swiggy://explore?query=${encodeURIComponent(q)}` : 'swiggy://';
    },
    buildSearchWebUrl: (query: string) => {
      const q = (query || '').trim();
      return q
        ? `https://www.swiggy.com/search?query=${encodeURIComponent(q)}`
        : 'https://www.swiggy.com/my-account/orders';
    },
  },
  zomato: {
    name: 'Zomato',
    category: 'Food Delivery & Dining',
    webUrl: 'https://www.zomato.com/',
    myOrdersUrl: 'https://www.zomato.com/users/orders',
    buildDeepLink: (query: string) => {
      const q = (query || '').trim();
      return q ? `zomato://search?q=${encodeURIComponent(q)}` : 'zomato://';
    },
    buildSearchWebUrl: (query: string) => {
      const q = (query || '').trim();
      return q
        ? `https://www.zomato.com/search?q=${encodeURIComponent(q)}`
        : 'https://www.zomato.com/users/orders';
    },
  },
  blinkit: {
    name: 'Blinkit',
    category: 'Quick Commerce',
    webUrl: 'https://blinkit.com/',
    myOrdersUrl: 'https://blinkit.com/account/orders',
    buildDeepLink: (query: string) => {
      const q = (query || '').trim();
      return q ? `blinkit://s/?q=${encodeURIComponent(q)}` : 'blinkit://';
    },
    buildSearchWebUrl: (query: string) => {
      const q = (query || '').trim();
      return q
        ? `https://blinkit.com/s/?q=${encodeURIComponent(q)}`
        : 'https://blinkit.com/account/orders';
    },
  },
  zepto: {
    name: 'Zepto',
    category: 'Quick Commerce',
    webUrl: 'https://www.zeptonow.com',
    myOrdersUrl: 'https://www.zeptonow.com',
    buildDeepLink: () => 'zepto://',
    buildSearchWebUrl: (query: string) => {
      const q = (query || '').trim();
      return q
        ? `https://www.zeptonow.com/search?query=${encodeURIComponent(q)}`
        : 'https://www.zeptonow.com';
    },
  },
  amazon: {
    name: 'Amazon India',
    category: 'E-Commerce',
    webUrl: 'https://www.amazon.in/',
    myOrdersUrl: 'https://www.amazon.in/gp/your-account/order-history',
    buildDeepLink: (query: string) => {
      const q = (query || '').trim();
      return q
        ? `https://www.amazon.in/s?k=${encodeURIComponent(q)}`
        : 'https://www.amazon.in/gp/your-account/order-history';
    },
    buildSearchWebUrl: (query: string) => {
      const q = (query || '').trim();
      return q
        ? `https://www.amazon.in/s?k=${encodeURIComponent(q)}`
        : 'https://www.amazon.in/gp/your-account/order-history';
    },
  },
  irctc: {
    name: 'IRCTC Rail',
    category: 'Train Travel',
    webUrl: 'https://www.irctc.co.in/nget/train-search',
    myOrdersUrl: 'https://www.irctc.co.in/nget/booking/check-pnr-status',
    buildDeepLink: (query: string) => {
      const pnr = (query || '').match(/\b\d{10}\b/)?.[0];
      return pnr
        ? `https://www.irctc.co.in/nget/booking/check-pnr-status?pnr=${pnr}`
        : 'https://www.irctc.co.in/nget/train-search';
    },
    buildSearchWebUrl: (query: string) => {
      const pnr = (query || '').match(/\b\d{10}\b/)?.[0];
      return pnr
        ? `https://www.irctc.co.in/nget/booking/check-pnr-status?pnr=${pnr}`
        : 'https://www.irctc.co.in/nget/train-search';
    },
  },
  makemytrip: {
    name: 'MakeMyTrip',
    category: 'Flights & Hotels',
    webUrl: 'https://www.makemytrip.com/',
    myOrdersUrl: 'https://www.makemytrip.com/mytrips/',
    buildDeepLink: (query: string) => {
      const q = (query || '').trim();
      return q
        ? `mmt://search?q=${encodeURIComponent(q)}`
        : 'https://www.makemytrip.com/mytrips/';
    },
    buildSearchWebUrl: (query: string) => {
      const q = (query || '').trim();
      return q
        ? `https://www.makemytrip.com/flights/?q=${encodeURIComponent(q)}`
        : 'https://www.makemytrip.com/mytrips/';
    },
  },
  uber: {
    name: 'Uber',
    category: 'Rides & Cabs',
    webUrl: 'https://m.uber.com/',
    myOrdersUrl: 'https://riders.uber.com/trips',
    buildDeepLink: (query: string) => {
      const q = (query || '').trim();
      return q
        ? `uber://?action=setPickup&pickup=my_location&dropoff[formatted_address]=${encodeURIComponent(q)}`
        : 'uber://';
    },
    buildSearchWebUrl: (query: string) => {
      const q = (query || '').trim();
      return q
        ? `https://m.uber.com/looking?dropoff=${encodeURIComponent(q)}`
        : 'https://riders.uber.com/trips';
    },
  },
  ola: {
    name: 'Ola',
    category: 'Rides & Cabs',
    webUrl: 'https://book.olacabs.com',
    myOrdersUrl: 'https://book.olacabs.com',
    buildDeepLink: () => 'olacabs://',
    buildSearchWebUrl: () => 'https://book.olacabs.com',
  },
  rapido: {
    name: 'Rapido',
    category: 'Bike Taxi & Auto',
    webUrl: 'https://www.rapido.bike',
    myOrdersUrl: 'https://www.rapido.bike',
    buildDeepLink: () => 'rapido://',
    buildSearchWebUrl: () => 'https://www.rapido.bike',
  },
  bookmyshow: {
    name: 'BookMyShow',
    category: 'Movies & Events',
    webUrl: 'https://in.bookmyshow.com/',
    myOrdersUrl: 'https://in.bookmyshow.com/my-profile/booking-history',
    buildDeepLink: (query: string) => {
      const q = (query || '').trim();
      return q ? `bookmyshow://search?q=${encodeURIComponent(q)}` : 'bookmyshow://';
    },
    buildSearchWebUrl: (query: string) => {
      const q = (query || '').trim();
      return q
        ? `https://in.bookmyshow.com/explore/home?q=${encodeURIComponent(q)}`
        : 'https://in.bookmyshow.com/my-profile/booking-history';
    },
  },
  jio: {
    name: 'MyJio',
    category: 'Telecom & Fiber',
    webUrl: 'https://www.jio.com/selfcare/login/',
    myOrdersUrl: 'https://www.jio.com/selfcare/plans/',
    buildDeepLink: () => 'myjio://',
    buildSearchWebUrl: () => 'https://www.jio.com/selfcare/recharge/mobility/',
  },
  airtel: {
    name: 'Airtel Thanks',
    category: 'Telecom & Broadband',
    webUrl: 'https://www.airtel.in/',
    myOrdersUrl: 'https://www.airtel.in/myaccount/',
    buildDeepLink: () => 'airtelthanks://',
    buildSearchWebUrl: () => 'https://www.airtel.in/recharge-online',
  },
};

const PHONE_TASK_APPS = new Set<PhoneActionTask['app']>([
  'abhibus',
  'redbus',
  'swiggy',
  'zomato',
  'blinkit',
  'zepto',
  'uber',
  'ola',
  'rapido',
  'amazon',
  'irctc',
  'makemytrip',
  'maps',
  'upi',
  'dialer',
  'web',
]);

function detectExplicitBrandAppKey(appHint?: string, query?: string): SuperAppKey | null {
  const combined = `${appHint || ''} ${query || ''}`.toLowerCase();
  // Match AbhiBus strictly BEFORE RedBus!
  if (/\b(abhibus|abhi\s+bus)\b/.test(combined)) return 'abhibus';
  if (/\b(redbus|red\s+bus)\b/.test(combined)) return 'redbus';
  if (/\b(rapido)\b/.test(combined)) return 'rapido';
  if (/\b(zepto)\b/.test(combined)) return 'zepto';
  if (/\b(ola|olacabs|ola\s+cabs?)\b/.test(combined)) return 'ola';
  if (/\b(swiggy|instamart)\b/.test(combined)) return 'swiggy';
  if (/\b(zomato)\b/.test(combined)) return 'zomato';
  if (/\b(blinkit|grofers)\b/.test(combined)) return 'blinkit';
  if (/\b(amazon|amzn)\b/.test(combined)) return 'amazon';
  if (/\b(irctc|train|rail|pnr|vande\s+bharat|shatabdi|rajdhani)\b/.test(combined)) return 'irctc';
  if (/\b(makemytrip|mmt|flight|indigo|air\s+india|akasa|vistara|spicejet|hotel\s+booking|goibibo)\b/.test(combined)) return 'makemytrip';
  if (/\b(uber)\b/.test(combined)) return 'uber';
  if (/\b(bookmyshow|bms|movie\s+ticket|pvr|inox)\b/.test(combined)) return 'bookmyshow';
  if (/\b(jio|myjio|jiofiber)\b/.test(combined)) return 'jio';
  if (/\b(airtel)\b/.test(combined)) return 'airtel';

  const exact = (appHint || '').trim().toLowerCase() as SuperAppKey;
  if (exact && Object.prototype.hasOwnProperty.call(SUPER_APP_CATALOG, exact)) {
    return exact;
  }
  return null;
}

export function detectAppKey(appHint?: string, query?: string): SuperAppKey | null {
  const explicit = detectExplicitBrandAppKey(appHint, query);
  if (explicit) return explicit;

  const combined = `${appHint || ''} ${query || ''}`.toLowerCase();
  if (/\b(bus\s+ticket|sleeper\s+bus|volvo\s+bus|boarding\s+point)\b/.test(combined)) return 'redbus';
  if (/\b(bike\s+taxi)\b/.test(combined)) return 'rapido';
  if (/\b(cab|ride)\b/.test(combined)) return 'uber';
  return null;
}

function sanitizeSuperAppSummaryText(raw: string): string {
  let out = validateAndSanitizeReply(raw);
  // Strip any markdown links [label](url): preserve only clean bare https:// URLs and remove custom schemes
  out = out.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    const cleanLabel = String(label || '').trim();
    const cleanUrl = String(url || '').trim();
    if (/^https?:\/\//i.test(cleanUrl)) {
      if (!cleanLabel || cleanLabel === cleanUrl || /^https?:\/\//i.test(cleanLabel)) {
        return cleanUrl;
      }
      return `${cleanLabel}: ${cleanUrl}`;
    }
    return cleanLabel;
  });
  // Strip any bare custom-scheme URLs (e.g. redbus://, abhibus://, swiggy://, intent://), keeping only http(s)://
  out = out.replace(/\b(?!https?:\/\/)[a-z][a-z0-9+.-]{1,20}:\/\/[^\s<>()]+/gi, '');
  return out
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function toPhoneTaskApp(appKey: SuperAppKey | null): PhoneActionTask['app'] {
  if (appKey && PHONE_TASK_APPS.has(appKey as PhoneActionTask['app'])) {
    return appKey as PhoneActionTask['app'];
  }
  return 'web';
}

function extractStructuredBookingDetails(corpus: string): Record<string, string> {
  const clean = corpus.replace(/\r\n/g, '\n');
  const flat = clean.replace(/\s+/g, ' ');
  const details: Record<string, string> = {};

  // 1. PNR / Ticket ID
  const pnrMatch =
    flat.match(/\b(?:pnr|ticket\s*(?:no\.?|number|id|#)|tin)\s*[:#-]?\s*([A-Z0-9-]{5,20})\b/i) ||
    flat.match(/\bbooking\s*(?:ref|reference|id|no\.?|#)\s*[:#-]?\s*([A-Z0-9-]{5,20})\b/i);
  if (pnrMatch?.[1] && !/^(?:status|is|for|your|details|number|confirmed)$/i.test(pnrMatch[1])) {
    details['PNR / Ticket ID'] = pnrMatch[1].trim();
  }

  // 2. Order ID
  const orderMatch = flat.match(
    /\b(?:order\s*(?:id|no|number|#)|awb\s*(?:no|#)?)\s*[:#-]?\s*([A-Z0-9-]{5,24})\b/i
  );
  if (orderMatch?.[1] && !/^(?:is|has|was|placed|confirmed|delivered|summary)$/i.test(orderMatch[1])) {
    details['Order ID'] = orderMatch[1].trim();
  }

  // 3. Bus / Train / Flight Operator
  const operatorMatch =
    clean.match(
      /\b(?:operator|travels|bus\s+operator|airline|carrier|train\s+name|flight)\s*[:\-]\s*([^\n,|]{3,55})/i
    ) ||
    flat.match(
      /\b((?:vrl|srs|orange|kaveri|intrcity|zingbus|jabbar|kpn|national|sharma|morning\s+star|seabird|sugama|praveen|kallada)\s*(?:travels|logistics|buses|smartbus)?|(?:indigo|air\s+india|akasa\s+air|vistara|spicejet)\s+[A-Z0-9]{2,6}|(?:vande\s+bharat|shatabdi|rajdhani|duronto|express)\s*\(?[0-9]{0,5}\)?)\b/i
    );
  if (operatorMatch?.[1]) {
    details['Operator'] = operatorMatch[1].trim().replace(/\s+/g, ' ');
  }

  // 4. Departure / Boarding Time
  const depTimeMatch =
    clean.match(
      /\b(?:departure|dep\.?\s*time|boarding\s+time|departs?\s+(?:at|on)|reporting\s+time|pickup\s+time)\s*[:\-]?\s*([0-9]{1,2}[:.][0-9]{2}\s*(?:AM|PM)?(?:\s*(?:on|,)?\s*[0-9]{1,2}\s+[A-Za-z]{3,9})?|[0-9]{1,2}\s*(?:AM|PM))/i
    ) ||
    flat.match(/\b(\d{1,2}:\d{2}\s*(?:AM|PM))\s*(?:IST)?\b/i);
  if (depTimeMatch?.[1]) {
    details['Departure / Boarding Time'] = depTimeMatch[1].trim();
  }

  // 5. Boarding Point
  const boardingMatch = clean.match(
    /\b(?:boarding\s*(?:point|at|location|address)|pickup\s*(?:point|location)|pick-?up\s+at)\s*[:\-]\s*([^\n|]{3,80})/i
  );
  if (boardingMatch?.[1]) {
    details['Boarding Point'] = boardingMatch[1].trim().replace(/\s+/g, ' ');
  }

  // 6. Seat No (skip optional No./Number/# before separator; require at least one digit so literal words like "Number", "No", "is", "at" never match)
  const seatMatch =
    flat.match(
      /\bseat(?:\s*(?:nos?\.?|numbers?|#))?\s*[:\-]?\s*([A-Z]{0,2}\d{1,3}[A-Z]?(?:\s*,\s*[A-Z]{0,2}\d{1,3}[A-Z]?)*)\b/i
    ) ||
    flat.match(
      /\b(?:seats|coach\s*\/?\s*seat|berth(?:\s*(?:no\.?|number|#))?)\s*[:#\-]?\s*([A-Z]{0,2}\d{1,3}[A-Z]?(?:\s*[,/&]\s*[A-Z]{0,2}\d{1,3}[A-Z]?)*)\b/i
    );
  if (
    seatMatch?.[1] &&
    /\d/.test(seatMatch[1]) &&
    !/^(?:number|numbers|no|nos|is|are|at|booked|confirmed|available|map|details|type)$/i.test(
      seatMatch[1].trim()
    )
  ) {
    details['Seat No'] = seatMatch[1].trim();
  }

  // 7. Driver / Delivery Partner Phone
  const driverPhoneMatch = flat.match(
    /\b(?:driver|conductor|captain|delivery\s*(?:partner|executive|agent)|bus\s*staff|contact\s*no\.?)\s*(?:phone|mobile|no\.?|number|contact)?\s*[:\-]?\s*(\+?91[\s-]?)?([6-9]\d{9})\b/i
  );
  if (driverPhoneMatch?.[2]) {
    details['Driver Phone'] = `+91${driverPhoneMatch[2]}`;
  }

  // 8. Delivery ETA
  const etaMatch =
    clean.match(
      /\b(?:arriving\s+(?:by|on|in)|expected\s+delivery|delivery\s+(?:by|eta|expected)|estimated\s+(?:delivery|arrival)|eta)\s*[:\-]?\s*([^\n.]{3,55})/i
    );
  if (etaMatch?.[1]) {
    details['Delivery ETA'] = etaMatch[1].trim().replace(/\s+/g, ' ');
  }

  // 9. Amount Paid
  const amountMatch = flat.match(
    /\b(?:amount\s*paid|total\s*(?:paid|fare|amount)?|fare|paid|order\s+total)\s*[:\-]?\s*(?:₹|\brs\.?\s*|\binr\s*)(\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/i
  ) || flat.match(/(?:₹|\brs\.?\s*|\binr\s*)(\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/i);
  if (amountMatch?.[1]) {
    const val = Number(amountMatch[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val > 0 && val <= 10_000_000) {
      details['Amount Paid'] = `₹${val.toLocaleString('en-IN')}`;
    }
  }

  return details;
}

export async function checkBookingOrOrderMultiSource(
  state: ClawWorkspace,
  params: { app?: string; query: string; userId?: string }
): Promise<{
  ok: boolean;
  app: string;
  foundInMessages: boolean;
  extractedDetails: Record<string, string>;
  whatsappHits: Array<{ chatName: string; timestampIst: string; body: string }>;
  gmailHits: Array<{ subject: string; from: string; date: string; snippet: string }>;
  portalUrl: string;
  phoneTaskSuggestion: {
    app: PhoneActionTask['app'];
    title: string;
    deepLinkUrl: string;
    fallbackWebUrl: string;
  };
  summaryText: string;
}> {
  const userId = params.userId || 'owner';
  const cleanQuery = String(params.query || '').trim();
  const explicitAppKey = detectExplicitBrandAppKey(params.app, cleanQuery);
  const initialAppKey = detectAppKey(params.app, cleanQuery);
  const initialCatalogEntry = initialAppKey ? SUPER_APP_CATALOG[initialAppKey] : null;
  const isGenericBusQuery =
    !explicitAppKey && /\b(bus|sleeper|volvo|boarding\s+point)\b/i.test(`${params.app || ''} ${cleanQuery}`);

  // Build focused search terms for WhatsApp and Gmail
  const waQueries = Array.from(
    new Set(
      [
        ...(isGenericBusQuery ? ['AbhiBus', 'abhibus', 'RedBus', 'redbus'] : []),
        ...(initialCatalogEntry ? [initialCatalogEntry.name, initialAppKey!] : []),
        ...(cleanQuery ? [cleanQuery] : []),
      ].filter((q) => q && q.trim().length >= 2)
    )
  );
  if (waQueries.length === 0) waQueries.push('booking', 'order', 'ticket');

  const gmailTerms: string[] = [];
  if (isGenericBusQuery) {
    gmailTerms.push('(AbhiBus OR RedBus OR bus)');
  } else if (initialCatalogEntry) {
    gmailTerms.push(initialCatalogEntry.name);
  }
  if (cleanQuery && (!initialCatalogEntry || !cleanQuery.toLowerCase().includes(initialAppKey!))) {
    gmailTerms.push(cleanQuery);
  }
  const gmailQuery = `${gmailTerms.join(' ') || 'booking OR order OR ticket'} (ticket OR booking OR order OR PNR OR tracking OR delivery OR confirmed OR invoice)`;

  const googleConnected = Boolean(state.settings.googleOAuth?.accessToken);

  // Search WhatsApp (includePromotional: true!) AND Gmail in parallel
  const [waRes, gmailListRes] = await Promise.all([
    Promise.resolve(
      searchWhatsAppMessages(state, {
        queries: waQueries,
        includePromotional: true,
        maxChats: 8,
        maxMessagesPerChat: 6,
      })
    ),
    googleConnected
      ? listGmailMessages(state, gmailQuery, 6, userId).catch(() => ({
          ok: false as const,
          messages: [],
        }))
      : Promise.resolve({ ok: false as const, messages: [] }),
  ]);

  const whatsappHits: Array<{ chatName: string; timestampIst: string; body: string }> = [];
  for (const chatResult of waRes.results || []) {
    for (const m of chatResult.matches.slice(-3)) {
      whatsappHits.push({
        chatName: chatResult.chatName,
        timestampIst: m.timestampIst,
        body: redactSecrets(m.body || '').slice(0, 400),
      });
    }
  }
  const topWaHits = whatsappHits.slice(0, 6);

  const gmailRawList = gmailListRes.ok ? gmailListRes.messages || [] : [];
  const gmailHits = gmailRawList.slice(0, 5).map((gm) => ({
    subject: redactSecrets(gm.subject || '(No subject)'),
    from: gm.from || '',
    date: gm.date || '',
    snippet: redactSecrets(gm.snippet || '').slice(0, 260),
  }));

  // Read top matching Gmail full body so PNR, boarding point, driver phone, seat no, ETA are captured accurately
  let topGmailBody = '';
  if (googleConnected && gmailRawList.length > 0) {
    const detail = await getGmailMessageDetail(state, gmailRawList[0].id, userId).catch(() => ({
      ok: false as const,
    }));
    if (detail.ok && detail.message?.body) {
      topGmailBody = redactSecrets(detail.message.body).slice(0, 4500);
    }
  }

  // Extract structured fields across top WhatsApp hits + full Gmail body
  const combinedCorpus = [
    ...topWaHits.map((h) => h.body),
    topGmailBody,
    ...gmailHits.map((g) => `${g.subject} ${g.snippet}`),
  ]
    .filter(Boolean)
    .join('\n\n');

  const extractedDetails = extractStructuredBookingDetails(combinedCorpus);
  const foundInMessages = topWaHits.length > 0 || gmailHits.length > 0;

  // If no explicit brand was requested in the prompt, infer the real provider from matched messages (e.g., AbhiBus vs RedBus)
  const matchedBrandKey = !explicitAppKey
    ? detectExplicitBrandAppKey(
        '',
        [
          ...topWaHits.map((h) => `${h.chatName} ${h.body}`),
          ...gmailHits.map((g) => `${g.from} ${g.subject} ${g.snippet}`),
          topGmailBody.slice(0, 800),
        ].join(' ')
      )
    : null;
  const appKey = explicitAppKey || matchedBrandKey || initialAppKey;
  const catalogEntry = appKey ? SUPER_APP_CATALOG[appKey] : null;
  const appDisplay = catalogEntry?.name || params.app?.trim() || 'Booking / Order';

  const rawPortalUrl = catalogEntry
    ? catalogEntry.myOrdersUrl
    : `https://www.google.com/search?q=${encodeURIComponent(cleanQuery || appDisplay)}`;
  const portalUrl = /^https?:\/\//i.test(rawPortalUrl)
    ? rawPortalUrl
    : `https://www.google.com/search?q=${encodeURIComponent(cleanQuery || appDisplay)}`;

  const phoneTaskApp = toPhoneTaskApp(appKey);
  const deepLinkUrl = catalogEntry
    ? catalogEntry.buildDeepLink(extractedDetails['PNR / Ticket ID'] || cleanQuery)
    : portalUrl;
  const fallbackWebUrl = catalogEntry ? catalogEntry.myOrdersUrl : portalUrl;

  const phoneTaskSuggestion = {
    app: phoneTaskApp,
    title: `Open ${appDisplay}${extractedDetails['PNR / Ticket ID'] ? ` (${extractedDetails['PNR / Ticket ID']})` : ''}`,
    deepLinkUrl,
    fallbackWebUrl,
  };

  // Build crisp Perisclaw summaryText (never emit markdown links or custom-scheme URLs)
  const lines: string[] = [`*${appDisplay} Check*`];
  if (foundInMessages) {
    const detailEntries = Object.entries(extractedDetails);
    if (detailEntries.length > 0) {
      lines.push('');
      for (const [k, v] of detailEntries) {
        lines.push(`• *${k}:* ${v}`);
      }
    }

    if (topWaHits.length > 0) {
      lines.push('', `*WhatsApp Alerts (${topWaHits.length}):*`);
      for (const h of topWaHits.slice(0, 3)) {
        lines.push(`• *${h.chatName}* (${h.timestampIst}): "${h.body.replace(/\s+/g, ' ').slice(0, 150)}"`);
      }
    }

    if (gmailHits.length > 0) {
      lines.push('', `*Gmail Confirmations (${gmailHits.length}):*`);
      for (const g of gmailHits.slice(0, 3)) {
        lines.push(`• *${g.subject}* (${g.date.slice(0, 16)}) — ${g.snippet.slice(0, 120)}`);
      }
    }
  } else {
    lines.push(
      '',
      `No matching ${appDisplay} alerts were found in synced WhatsApp messages${googleConnected ? ' or Gmail' : ' (Gmail not connected)'}.`
    );
  }

  lines.push('', `*Live Tracking / Orders Portal:* ${portalUrl}`);

  return {
    ok: true,
    app: appKey || appDisplay.toLowerCase(),
    foundInMessages,
    extractedDetails,
    whatsappHits: topWaHits,
    gmailHits,
    portalUrl,
    phoneTaskSuggestion,
    summaryText: sanitizeSuperAppSummaryText(lines.join('\n')),
  };
}

function buildPhoneDeepLinks(params: {
  app: PhoneActionTask['app'];
  query?: string;
  customUrl?: string;
}): { deepLinkUrl: string; fallbackWebUrl: string } {
  const q = (params.query || '').trim();
  const custom = (params.customUrl || '').trim();

  if (custom) {
    const isHttp = /^https?:\/\//i.test(custom);
    const catalogFallback =
      Object.prototype.hasOwnProperty.call(SUPER_APP_CATALOG, params.app)
        ? SUPER_APP_CATALOG[params.app as SuperAppKey].buildSearchWebUrl(q)
        : isHttp
          ? custom
          : `https://www.google.com/search?q=${encodeURIComponent(q || custom)}`;
    return {
      deepLinkUrl: custom,
      fallbackWebUrl: isHttp ? custom : catalogFallback,
    };
  }

  if (Object.prototype.hasOwnProperty.call(SUPER_APP_CATALOG, params.app)) {
    const entry = SUPER_APP_CATALOG[params.app as SuperAppKey];
    return {
      deepLinkUrl: entry.buildDeepLink(q),
      fallbackWebUrl: q ? entry.buildSearchWebUrl(q) : entry.myOrdersUrl,
    };
  }

  if (params.app === 'maps') {
    const encoded = encodeURIComponent(q || 'Bengaluru');
    return {
      deepLinkUrl: `geo:0,0?q=${encoded}`,
      fallbackWebUrl: `https://www.google.com/maps/search/?api=1&query=${encoded}`,
    };
  }

  if (params.app === 'upi') {
    const vpa = q.match(/[a-zA-Z0-9._-]+@[a-zA-Z0-9]+/)?.[0] || '';
    const amount = q.match(/(?:₹|\brs\.?|\binr)\s*(\d+(?:\.\d{1,2})?)/i)?.[1] || q.match(/\b(\d+(?:\.\d{1,2})?)\b/)?.[1] || '';
    const upiParams = new URLSearchParams({ cu: 'INR' });
    if (vpa) upiParams.set('pa', vpa);
    if (amount) upiParams.set('am', amount);
    if (q) upiParams.set('tn', q.slice(0, 60));
    return {
      deepLinkUrl: `upi://pay?${upiParams.toString()}`,
      fallbackWebUrl: 'https://pay.google.com/',
    };
  }

  if (params.app === 'dialer') {
    const digits = q.replace(/\D/g, '');
    const dialTarget = digits.length === 10 ? `+91${digits}` : digits ? `+${digits}` : '';
    const telUrl = `tel:${dialTarget}`;
    return {
      deepLinkUrl: telUrl,
      fallbackWebUrl: telUrl,
    };
  }

  // 'web'
  const webUrl = /^https?:\/\//i.test(q)
    ? q
    : q
      ? `https://www.google.com/search?q=${encodeURIComponent(q)}`
      : 'https://www.google.com/';
  return {
    deepLinkUrl: webUrl,
    fallbackWebUrl: webUrl,
  };
}

export function createPhoneActionTask(
  state: ClawWorkspace,
  params: {
    app: PhoneActionTask['app'];
    title: string;
    description: string;
    query?: string;
    customUrl?: string;
  }
): PhoneActionTask {
  const { deepLinkUrl, fallbackWebUrl } = buildPhoneDeepLinks({
    app: params.app,
    query: params.query,
    customUrl: params.customUrl,
  });

  const task: PhoneActionTask = {
    id: `ptask_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    app: params.app,
    title: params.title.trim() || `Open ${params.app}`,
    description: redactSecrets(params.description.trim()),
    deepLinkUrl,
    fallbackWebUrl,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  if (!Array.isArray(state.phoneTasks)) {
    state.phoneTasks = [];
  }
  state.phoneTasks.unshift(task);
  if (state.phoneTasks.length > 30) {
    state.phoneTasks = state.phoneTasks.slice(0, 30);
  }

  return task;
}
