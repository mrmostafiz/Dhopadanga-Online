import { auth } from './firebase.ts';

let memorySessionToken: string | null = null;

export function setMemorySessionToken(token: string | null) {
  memorySessionToken = token;
}

export function getMemorySessionToken(): string | null {
  return memorySessionToken;
}

export function getOrCreateDeviceId(): string {
  const key = 'vlps_device_id';
  try {
    let existing = window.localStorage.getItem(key);
    if (!existing) {
      existing =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      window.localStorage.setItem(key, existing);
    }
    return existing;
  } catch {
    return 'browser-session-device';
  }
}

export function getDeviceMetadata() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'Browser';
  const isAndroid = /android/i.test(ua);
  const isIOS = /iphone|ipad|ipod/i.test(ua);
  const isWindows = /windows/i.test(ua);
  const platform = isAndroid
    ? 'Android PWA'
    : isIOS
      ? 'iOS Safari'
      : isWindows
        ? 'Windows Desktop'
        : 'Web Browser';

  const deviceLabel = `${platform} (${navigator.language || 'en'})`;
  return { deviceLabel, platform };
}

export async function getActiveBearerToken(): Promise<string | null> {
  if (memorySessionToken) return memorySessionToken;
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return null;
  return user.getIdToken();
}

export async function apiFetch<T = unknown>(
  input: string,
  init: RequestInit = {}
): Promise<T> {
  const token = await getActiveBearerToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const { deviceLabel, platform } = getDeviceMetadata();
  headers.set('x-device-id', getOrCreateDeviceId());
  headers.set('x-device-label', deviceLabel);
  headers.set('x-device-platform', platform);

  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(input, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg =
      typeof (data as { error?: string }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    const err = new Error(errMsg) as Error & { status?: number; code?: string };
    err.status = res.status;
    err.code = (data as { code?: string }).code;
    throw err;
  }
  return data as T;
}
