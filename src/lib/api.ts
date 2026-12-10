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

  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(input, {
    cache: 'no-store',
    ...init,
    headers,
  });
  const rawText = await res.text();
  let data: Record<string, unknown> = {};
  let jsonParseFailed = false;
  if (rawText) {
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      jsonParseFailed = true;
    }
  }

  if (jsonParseFailed && res.ok) {
    const looksHtml = /^\s*</.test(rawText);
    const err = new Error(
      looksHtml
        ? 'Temporary server/proxy interruption (HTML response). Retrying...'
        : 'Unexpected response format from server. Please try again.'
    ) as Error & { status?: number; retryable?: boolean };
    err.status = 502;
    err.retryable = true;
    throw err;
  }

  if (!res.ok) {
    const errMsg =
      typeof data.error === 'string'
        ? data.error
        : res.status === 413
          ? 'Uploaded page or file payload is too large for one request.'
          : res.status === 504 || res.status === 502 || res.status === 503
            ? `Server temporarily busy (${res.status}). Please retry.`
            : `Request failed (${res.status})`;
    const err = new Error(errMsg) as Error & {
      status?: number;
      code?: string;
      retryable?: boolean;
    };
    err.status = res.status;
    err.code = typeof data.code === 'string' ? data.code : undefined;
    err.retryable =
      Boolean(data.retryable) || [429, 502, 503, 504].includes(res.status);
    throw err;
  }
  return data as T;
}
