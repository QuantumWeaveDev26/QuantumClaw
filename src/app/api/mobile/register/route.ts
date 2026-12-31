import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { getRequestUserId } from '@/lib/tenants';
import { MobileAppPrefs, MobileDeviceRecord } from '@/lib/types';

export const dynamic = 'force-dynamic';

function mergeMobilePrefs(
  current: MobileAppPrefs | undefined,
  incoming: Partial<MobileAppPrefs>
): MobileAppPrefs {
  const next: MobileAppPrefs = { ...(current || {}) };
  if (typeof incoming.biometricLockEnabled === 'boolean') {
    next.biometricLockEnabled = incoming.biometricLockEnabled;
  }
  if (typeof incoming.notifyApprovals === 'boolean') {
    next.notifyApprovals = incoming.notifyApprovals;
  }
  if (typeof incoming.notifyDeadlines === 'boolean') {
    next.notifyDeadlines = incoming.notifyDeadlines;
  }
  if (typeof incoming.notifySecrets === 'boolean') {
    next.notifySecrets = incoming.notifySecrets;
  }
  if (typeof incoming.notifyUrgentChats === 'boolean') {
    next.notifyUrgentChats = incoming.notifyUrgentChats;
  }
  if (typeof incoming.quietHoursStartIst === 'string') {
    next.quietHoursStartIst = incoming.quietHoursStartIst.trim() || undefined;
  }
  if (typeof incoming.quietHoursEndIst === 'string') {
    next.quietHoursEndIst = incoming.quietHoursEndIst.trim() || undefined;
  }
  return next;
}

export async function GET(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const state = getWorkspace(userId);
    return NextResponse.json({
      ok: true,
      devices: state.mobileDevices || [],
      prefs: state.mobilePrefs || {},
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load mobile registration';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const state = getWorkspace(userId);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const now = new Date().toISOString();

    if (!Array.isArray(state.mobileDevices)) {
      state.mobileDevices = [];
    }

    let savedDevice: MobileDeviceRecord | null = null;
    const rawDev = (
      body.device && typeof body.device === 'object' ? body.device : body
    ) as Partial<MobileDeviceRecord>;

    const hasDeviceFields = Boolean(
      rawDev.id || rawDev.platform || rawDev.deviceName || rawDev.appVersion || rawDev.pushToken
    );

    if (hasDeviceFields) {
      const platform: MobileDeviceRecord['platform'] =
        rawDev.platform === 'web_push' ? 'web_push' : 'android';
      const id = typeof rawDev.id === 'string' && rawDev.id.trim() ? rawDev.id.trim() : '';
      const deviceName =
        typeof rawDev.deviceName === 'string' && rawDev.deviceName.trim()
          ? rawDev.deviceName.trim().slice(0, 100)
          : undefined;
      const appVersion =
        typeof rawDev.appVersion === 'string' && rawDev.appVersion.trim()
          ? rawDev.appVersion.trim().slice(0, 40)
          : undefined;
      const pushToken =
        typeof rawDev.pushToken === 'string' && rawDev.pushToken.trim()
          ? rawDev.pushToken.trim().slice(0, 512)
          : undefined;

      const existingIdx = state.mobileDevices.findIndex((d) => {
        if (id && d.id === id) return true;
        if (pushToken && d.pushToken && d.pushToken === pushToken) return true;
        if (!id && !pushToken && deviceName && d.platform === platform && d.deviceName === deviceName) {
          return true;
        }
        return false;
      });

      if (existingIdx >= 0) {
        const existing = state.mobileDevices[existingIdx];
        savedDevice = {
          ...existing,
          platform,
          deviceName: deviceName ?? existing.deviceName,
          appVersion: appVersion ?? existing.appVersion,
          pushToken: pushToken ?? existing.pushToken,
          lastSeenAt: now,
        };
        state.mobileDevices[existingIdx] = savedDevice;
      } else {
        savedDevice = {
          id: id || `mob-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
          platform,
          ...(deviceName ? { deviceName } : {}),
          ...(appVersion ? { appVersion } : {}),
          ...(pushToken ? { pushToken } : {}),
          registeredAt: now,
          lastSeenAt: now,
        };
        state.mobileDevices.unshift(savedDevice);
        if (state.mobileDevices.length > 25) {
          state.mobileDevices = state.mobileDevices.slice(0, 25);
        }
      }
    }

    if (body.prefs && typeof body.prefs === 'object') {
      state.mobilePrefs = mergeMobilePrefs(
        state.mobilePrefs,
        body.prefs as Partial<MobileAppPrefs>
      );
    }

    if (!hasDeviceFields && !(body.prefs && typeof body.prefs === 'object')) {
      return NextResponse.json(
        { ok: false, error: 'Provide device registration fields or prefs to update.' },
        { status: 400 }
      );
    }

    saveWorkspace(state, userId);

    return NextResponse.json({
      ok: true,
      device: savedDevice,
      devices: state.mobileDevices || [],
      prefs: state.mobilePrefs || {},
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to register mobile device';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const state = getWorkspace(userId);
    let id = req.nextUrl.searchParams.get('id')?.trim() || '';
    if (!id) {
      const body = (await req.json().catch(() => ({}))) as { id?: string };
      id = typeof body.id === 'string' ? body.id.trim() : '';
    }
    if (!id) {
      return NextResponse.json({ ok: false, error: 'Device id is required.' }, { status: 400 });
    }

    const before = (state.mobileDevices || []).length;
    state.mobileDevices = (state.mobileDevices || []).filter((d) => d.id !== id);
    const removed = state.mobileDevices.length < before;
    saveWorkspace(state, userId);

    return NextResponse.json({
      ok: true,
      removed,
      devices: state.mobileDevices,
      prefs: state.mobilePrefs || {},
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to remove mobile device';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
