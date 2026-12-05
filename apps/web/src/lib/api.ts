export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  (typeof window !== 'undefined' &&
  window.location.hostname !== 'localhost' &&
  window.location.hostname !== '127.0.0.1'
    ? '/api/v1'
    : 'http://localhost:4000/api/v1');

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: 'customer' | 'support_agent' | 'operations_analyst' | 'finance_admin' | 'platform_admin';
  kycStatus?: string;
  mfaEnabled?: boolean;
}

export interface StoredAuth {
  accessToken: string;
  refreshToken: string;
  user: UserProfile;
}

export class ApiError extends Error {
  code: string;
  status: number;
  requestId?: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, requestId?: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

const STORAGE_KEY = 'fincore_auth_v1';

export function loadStoredAuth(): StoredAuth | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredAuth) : null;
  } catch {
    return null;
  }
}

export function saveStoredAuth(auth: StoredAuth | null): void {
  if (typeof window === 'undefined') return;
  if (!auth) {
    window.localStorage.removeItem(STORAGE_KEY);
  } else {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(auth));
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { reauthToken?: string; idempotencyKey?: string } = {},
): Promise<T> {
  const auth = loadStoredAuth();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (auth?.accessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${auth.accessToken}`);
  }
  if (options.reauthToken) {
    headers.set('X-Reauth-Token', options.reauthToken);
  }
  if (options.idempotencyKey) {
    headers.set('Idempotency-Key', options.idempotencyKey);
  }

  let res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  // Auto-refresh once on expired access token
  if (res.status === 401 && auth?.refreshToken && !path.startsWith('/auth/')) {
    const refreshRes = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: auth.refreshToken }),
    });
    if (refreshRes.ok) {
      const refreshJson = await refreshRes.json();
      const updated: StoredAuth = {
        ...auth,
        accessToken: refreshJson.data.accessToken,
        refreshToken: refreshJson.data.refreshToken,
      };
      saveStoredAuth(updated);
      headers.set('Authorization', `Bearer ${updated.accessToken}`);
      res = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
    }
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    throw new ApiError(
      res.status,
      json?.error?.code || 'REQUEST_FAILED',
      json?.error?.message || `HTTP ${res.status}`,
      json?.requestId,
      json?.error?.details,
    );
  }

  return json.data as T;
}

export function formatCurrency(amount: string | number, currency = 'USD'): string {
  const num = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(num)) return `${amount} ${currency}`;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(num);
}
