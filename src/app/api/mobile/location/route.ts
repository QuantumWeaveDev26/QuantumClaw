import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';
import { UserLocationSnapshot } from '@/lib/types';

export const dynamic = 'force-dynamic';

function cleanOptionalText(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

export async function GET(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const state = getWorkspace(userId);
    return NextResponse.json({
      ok: true,
      location: state.lastKnownLocation || null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load location';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    const rawLat = body.lat;
    const rawLng = body.lng;
    const lat =
      rawLat !== undefined && rawLat !== null && rawLat !== '' ? Number(rawLat) : Number.NaN;
    const lng =
      rawLng !== undefined && rawLng !== null && rawLng !== '' ? Number(rawLng) : Number.NaN;

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return NextResponse.json(
        { ok: false, error: 'Valid numeric lat (-90..90) and lng (-180..180) are required.' },
        { status: 400 }
      );
    }

    const rawAcc = body.accuracyMeters;
    const accNum =
      rawAcc !== undefined && rawAcc !== null && rawAcc !== '' ? Number(rawAcc) : Number.NaN;
    const accuracyMeters = Number.isFinite(accNum) && accNum >= 0 ? accNum : undefined;

    const rawSource = typeof body.source === 'string' ? body.source.trim() : '';
    const source: UserLocationSnapshot['source'] =
      rawSource === 'web_gps' || rawSource === 'manual' ? rawSource : 'android_gps';

    const area = cleanOptionalText(body.area, 120);
    const city = cleanOptionalText(body.city, 120);
    const regionState = cleanOptionalText(body.state, 120);
    const postalCode = cleanOptionalText(body.postalCode, 32);
    const address = cleanOptionalText(body.address, 300);

    const snapshot: UserLocationSnapshot = {
      lat,
      lng,
      ...(accuracyMeters !== undefined ? { accuracyMeters } : {}),
      ...(area ? { area } : {}),
      ...(city ? { city } : {}),
      ...(regionState ? { state: regionState } : {}),
      ...(postalCode ? { postalCode } : {}),
      ...(address ? { address } : {}),
      source,
      updatedAt: new Date().toISOString(),
    };

    const workspace = getWorkspace(userId);
    workspace.lastKnownLocation = snapshot;
    saveWorkspace(workspace, userId);

    return NextResponse.json({
      ok: true,
      location: workspace.lastKnownLocation,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to save location';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
