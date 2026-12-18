import type { Env, SettingsMap } from '../types';

const TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const PBKDF2_ITERATIONS = 100_000;
const MAX_LOGIN_FAILURES = 5;
const LOGIN_LOCK_SECONDS = 5 * 60; // 5 minutes

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

async function derivePbkdf2Hex(
  plain: string,
  saltBytes: Uint8Array,
  iterations: number
): Promise<string> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(plain),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltBuffer = new Uint8Array(saltBytes).buffer;
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return toHex(new Uint8Array(bits));
}

export async function hashPassword(plain: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hashHex = await derivePbkdf2Hex(plain, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${hashHex}`;
}

export async function verifyPassword(
  plain: string,
  stored: string
): Promise<{ valid: boolean; needsUpgrade: boolean }> {
  if (!plain || !stored) {
    return { valid: false, needsUpgrade: false };
  }

  if (stored.startsWith('pbkdf2$')) {
    const parts = stored.split('$');
    if (parts.length !== 4) {
      return { valid: false, needsUpgrade: false };
    }
    const iterations = Number(parts[1]);
    const saltHex = parts[2];
    const expectedHex = parts[3];
    if (!Number.isInteger(iterations) || iterations < 10_000 || !saltHex || !expectedHex) {
      return { valid: false, needsUpgrade: false };
    }
    const actualHex = await derivePbkdf2Hex(plain, fromHex(saltHex), iterations);
    return {
      valid: timingSafeEqual(actualHex, expectedHex),
      needsUpgrade: false,
    };
  }

  // Legacy plaintext compatibility -> transparently upgraded to PBKDF2 on successful login
  const matched = timingSafeEqual(plain, stored);
  return {
    valid: matched,
    needsUpgrade: matched,
  };
}

export async function checkLoginRateLimit(
  db: D1Database,
  ip: string
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  try {
    const row = await db
      .prepare('SELECT fail_count, locked_until FROM login_attempts WHERE ip = ?')
      .bind(ip)
      .first<{ fail_count: number; locked_until: number }>();

    if (!row) return { allowed: true, retryAfterSeconds: 0 };

    const nowSec = Math.floor(Date.now() / 1000);
    if (row.locked_until > nowSec) {
      return {
        allowed: false,
        retryAfterSeconds: row.locked_until - nowSec,
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  } catch {
    // Table may not exist yet on unmigrated DB; fail open safely
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

export async function recordLoginFailure(
  db: D1Database,
  ip: string
): Promise<{ locked: boolean; remainingAttempts: number; retryAfterSeconds: number }> {
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const row = await db
      .prepare('SELECT fail_count, locked_until FROM login_attempts WHERE ip = ?')
      .bind(ip)
      .first<{ fail_count: number; locked_until: number }>();

    const currentFails = row && row.locked_until <= nowSec ? Number(row.fail_count ?? 0) : 0;
    const nextFails = currentFails + 1;
    const locked = nextFails >= MAX_LOGIN_FAILURES;
    const lockedUntil = locked ? nowSec + LOGIN_LOCK_SECONDS : 0;

    await db
      .prepare(
        `INSERT INTO login_attempts (ip, fail_count, locked_until, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(ip) DO UPDATE SET
           fail_count = excluded.fail_count,
           locked_until = excluded.locked_until,
           updated_at = CURRENT_TIMESTAMP`
      )
      .bind(ip, locked ? 0 : nextFails, lockedUntil)
      .run();

    return {
      locked,
      remainingAttempts: Math.max(0, MAX_LOGIN_FAILURES - nextFails),
      retryAfterSeconds: locked ? LOGIN_LOCK_SECONDS : 0,
    };
  } catch {
    return { locked: false, remainingAttempts: MAX_LOGIN_FAILURES, retryAfterSeconds: 0 };
  }
}

export async function clearLoginFailures(db: D1Database, ip: string): Promise<void> {
  try {
    await db.prepare('DELETE FROM login_attempts WHERE ip = ?').bind(ip).run();
  } catch {
    // Ignore if table not migrated yet
  }
}

function getSigningSecret(env: Env, settings: SettingsMap): string {
  if (env.JWT_SECRET && env.JWT_SECRET.trim().length > 0) {
    return `${env.JWT_SECRET}:${settings.admin_password}`;
  }
  return `solotrade-crm:${settings.wp_api_secret}:${settings.admin_password}`;
}

async function signHmacSha256(secret: string, data: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return toBase64Url(new Uint8Array(signature));
}

export interface TokenPayload {
  sub: 'admin';
  iat: number;
  exp: number;
}

export async function issueAdminToken(
  env: Env,
  settings: SettingsMap
): Promise<{ token: string; expiresAt: number }> {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + TOKEN_TTL_SECONDS;
  const header = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payload = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ sub: 'admin', iat: now, exp } satisfies TokenPayload))
  );
  const signingInput = `${header}.${payload}`;
  const sig = await signHmacSha256(getSigningSecret(env, settings), signingInput);
  return {
    token: `${signingInput}.${sig}`,
    expiresAt: exp * 1000,
  };
}

export async function verifyAdminToken(
  token: string,
  env: Env,
  settings: SettingsMap
): Promise<TokenPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payloadB64, signature] = parts;
  const expectedSig = await signHmacSha256(
    getSigningSecret(env, settings),
    `${header}.${payloadB64}`
  );
  if (!timingSafeEqual(signature, expectedSig)) {
    return null;
  }
  try {
    const decoded = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64))) as TokenPayload;
    if (decoded.sub !== 'admin') return null;
    if (typeof decoded.exp !== 'number' || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}
