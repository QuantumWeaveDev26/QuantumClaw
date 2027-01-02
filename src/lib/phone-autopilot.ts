import { ClawWorkspace, PhoneAutomationJob, PhoneUiNode } from './types';

export interface AndroidAppDirectoryEntry {
  key: string;
  name: string;
  packageName: string;
  aliases: string[];
  webUrl: string;
}

export const ANDROID_APP_DIRECTORY: AndroidAppDirectoryEntry[] = [
  {
    key: 'abhibus',
    name: 'AbhiBus',
    packageName: 'com.app.abhibus',
    aliases: ['abhibus', 'abhi bus'],
    webUrl: 'https://www.abhibus.com',
  },
  {
    key: 'redbus',
    name: 'RedBus',
    packageName: 'in.redbus.android',
    aliases: ['redbus', 'red bus'],
    webUrl: 'https://www.redbus.in',
  },
  {
    key: 'zomato',
    name: 'Zomato',
    packageName: 'com.application.zomato',
    aliases: ['zomato'],
    webUrl: 'https://www.zomato.com',
  },
  {
    key: 'swiggy',
    name: 'Swiggy',
    packageName: 'in.swiggy.android',
    aliases: ['swiggy', 'instamart'],
    webUrl: 'https://www.swiggy.com',
  },
  {
    key: 'blinkit',
    name: 'Blinkit',
    packageName: 'com.grofers.customerapp',
    aliases: ['blinkit', 'grofers'],
    webUrl: 'https://blinkit.com',
  },
  {
    key: 'zepto',
    name: 'Zepto',
    packageName: 'com.zeptoconsumerapp.android',
    aliases: ['zepto'],
    webUrl: 'https://www.zeptonow.com',
  },
  {
    key: 'uber',
    name: 'Uber',
    packageName: 'com.ubercab',
    aliases: ['uber'],
    webUrl: 'https://m.uber.com',
  },
  {
    key: 'rapido',
    name: 'Rapido',
    packageName: 'com.rapido.passenger',
    aliases: ['rapido'],
    webUrl: 'https://www.rapido.bike',
  },
  {
    key: 'ola',
    name: 'Ola',
    packageName: 'com.olacabs.customer',
    aliases: ['ola', 'ola cabs'],
    webUrl: 'https://book.olacabs.com',
  },
  {
    key: 'amazon',
    name: 'Amazon',
    packageName: 'in.amazon.mShop.android.shopping',
    aliases: ['amazon', 'amazon india'],
    webUrl: 'https://www.amazon.in',
  },
  {
    key: 'flipkart',
    name: 'Flipkart',
    packageName: 'com.flipkart.android',
    aliases: ['flipkart'],
    webUrl: 'https://www.flipkart.com',
  },
  {
    key: 'irctc',
    name: 'IRCTC Rail Connect',
    packageName: 'cris.org.in.prs.ima',
    aliases: ['irctc', 'train', 'rail connect'],
    webUrl: 'https://www.irctc.co.in',
  },
  {
    key: 'makemytrip',
    name: 'MakeMyTrip',
    packageName: 'com.makemytrip',
    aliases: ['makemytrip', 'mmt'],
    webUrl: 'https://www.makemytrip.com',
  },
  {
    key: 'bookmyshow',
    name: 'BookMyShow',
    packageName: 'com.bt.bms',
    aliases: ['bookmyshow', 'bms'],
    webUrl: 'https://in.bookmyshow.com',
  },
  {
    key: 'jio',
    name: 'MyJio',
    packageName: 'com.jio.myjio',
    aliases: ['myjio', 'jio'],
    webUrl: 'https://www.jio.com/selfcare/dashboard/',
  },
  {
    key: 'airtel',
    name: 'Airtel Thanks',
    packageName: 'com.myairtelapp',
    aliases: ['airtel', 'airtel thanks'],
    webUrl: 'https://www.airtel.in',
  },
  {
    key: 'maps',
    name: 'Google Maps',
    packageName: 'com.google.android.apps.maps',
    aliases: ['google maps', 'maps'],
    webUrl: 'https://maps.google.com',
  },
];

export function resolveAndroidApp(appOrQuery: string): AndroidAppDirectoryEntry | null {
  const lower = String(appOrQuery || '').trim().toLowerCase();
  if (!lower) return null;
  for (const entry of ANDROID_APP_DIRECTORY) {
    if (entry.key === lower || entry.packageName.toLowerCase() === lower) return entry;
    if (entry.aliases.some((a) => lower.includes(a))) return entry;
  }
  return null;
}

export function createPhoneAutomationJob(
  state: ClawWorkspace,
  params: { app: string; goal: string; targetPackage?: string; maxSteps?: number }
): PhoneAutomationJob {
  const resolved = resolveAndroidApp(params.app) || resolveAndroidApp(params.goal);
  const now = new Date().toISOString();
  const job: PhoneAutomationJob = {
    id: `pjob_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    app: resolved?.key || String(params.app || 'app').toLowerCase(),
    targetPackage: params.targetPackage || resolved?.packageName || String(params.app || '').trim(),
    goal: String(params.goal || '').trim(),
    status: 'queued',
    stepCount: 0,
    maxSteps: Math.min(25, Math.max(4, Number(params.maxSteps) || 14)),
    history: [],
    createdAt: now,
    updatedAt: now,
  };
  if (!Array.isArray(state.phoneAutomationJobs)) state.phoneAutomationJobs = [];
  // Cancel any stale older queued jobs so the new request runs immediately
  for (const prev of state.phoneAutomationJobs) {
    if (prev.status === 'queued') {
      prev.status = 'cancelled';
      prev.updatedAt = now;
    }
  }
  state.phoneAutomationJobs.unshift(job);
  if (state.phoneAutomationJobs.length > 25) {
    state.phoneAutomationJobs = state.phoneAutomationJobs.slice(0, 25);
  }
  return job;
}

const PAYMENT_OR_SECRET_SCREEN_REGEX =
  /\b(enter\s+upi\s+pin|upi\s+pin|confirm\s+and\s+pay|pay\s+₹|pay\s+rs\.?|pay\s+now|place\s+order|proceed\s+to\s+pay|cvv|card\s+number|net\s+banking|razorpay|cashfree|paytm\s+upi|google\s+pay|phonepe|enter\s+otp|one\s+time\s+password|mpin|debit\s+card|credit\s+card)\b/i;

export function isPaymentOrOtpScreen(packageName: string, nodes: PhoneUiNode[]): { blocked: boolean; reason?: string } {
  const pkg = String(packageName || '').toLowerCase();
  if (
    /upi|phonepe|nbu\.paisa|paytm|bharatpe|cred|bank|hdfc|icici|sbi|axis|kotak|razorpay/i.test(pkg)
  ) {
    return {
      blocked: true,
      reason: `Hard safety stop: payment/banking app (${packageName}) detected. Handing over to you to confirm payment.`,
    };
  }
  const combined = (nodes || [])
    .map((n) => `${n.text || ''} ${n.contentDesc || ''} ${n.viewId || ''}`)
    .join(' ');
  const m = combined.match(PAYMENT_OR_SECRET_SCREEN_REGEX);
  if (m) {
    return {
      blocked: true,
      reason: `Hard safety stop: checkout / payment / OTP prompt ("${m[0]}") detected. Please review and confirm directly on your phone screen.`,
    };
  }
  return { blocked: false };
}
