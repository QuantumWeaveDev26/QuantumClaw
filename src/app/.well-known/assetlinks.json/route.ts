import { NextResponse } from 'next/server';

export const dynamic = 'force-static';

export async function GET() {
  return NextResponse.json(
    [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'ai.quantumweave.qone',
          sha256_cert_fingerprints: [
            '83:08:81:02:5A:0A:82:60:19:C9:82:86:78:E3:31:3F:CA:49:25:33:56:2E:F3:76:76:A6:DA:89:80:35:18:A5',
          ],
        },
      },
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'ai.quantumweave.qone.autopilot',
          sha256_cert_fingerprints: [
            '83:08:81:02:5A:0A:82:60:19:C9:82:86:78:E3:31:3F:CA:49:25:33:56:2E:F3:76:76:A6:DA:89:80:35:18:A5',
          ],
        },
      },
    ],
    {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    }
  );
}
