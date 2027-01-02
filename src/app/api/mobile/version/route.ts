import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      autopilot: {
        versionCode: 5,
        versionName: '1.3.1-autopilot',
        downloadUrl: 'https://qone.agentarjun.tech/qone-autopilot.apk',
        releaseNotes:
          'Direct on-device Mobile App Autopilot (AbhiBus, Zomato, Swiggy, Uber & more), Live GPS Sync, and 1-tap In-App Updater.',
      },
      playStore: {
        versionCode: 4,
        versionName: '1.3.0',
      },
    },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      },
    }
  );
}
