import crypto from 'node:crypto';
import type { UserPermissions } from '../db/schema.ts';

const RUNTIME_SESSION_SECRET =
  process.env['SESSION_SECRET'] || crypto.randomBytes(32).toString('hex');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

export interface SessionPayload {
  uid: string;
  userId: number;
  role: string;
  exp: number;
}

export function signSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + 1000 * 60 * 60 * 12, // 12 hours
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `vlps.${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  if (!token.startsWith('vlps.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SessionPayload;
    if (!decoded.exp || decoded.exp < Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

const BN_TO_EN_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

const EN_TO_BN_DIGITS: Record<string, string> = {
  '0': '০',
  '1': '১',
  '2': '২',
  '3': '৩',
  '4': '৪',
  '5': '৫',
  '6': '৬',
  '7': '৭',
  '8': '৮',
  '9': '৯',
};

export function normalizeDigitsToEn(input: string): string {
  return input.replace(/[০-৯]/g, (d) => BN_TO_EN_DIGITS[d] ?? d);
}

export function toBanglaDigits(input: string | number): string {
  return String(input).replace(/[0-9]/g, (d) => EN_TO_BN_DIGITS[d] ?? d);
}

export function parseSerialNumber(serial: string): number {
  const normalized = normalizeDigitsToEn(serial).replace(/[^0-9]/g, '');
  const parsed = Number.parseInt(normalized, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function buildSearchText(fields: Array<string | null | undefined>): string {
  const joined = fields.filter(Boolean).join(' ').toLowerCase();
  const withEnDigits = normalizeDigitsToEn(joined);
  return `${joined} ${withEnDigits}`.trim();
}

export function maskVoterNo(voterNo: string): string {
  const clean = voterNo.trim();
  if (clean.length <= 4) return '••••';
  return `${'•'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
}

export function maskDateOfBirth(dob: string | null): string | null {
  if (!dob) return null;
  const parts = dob.split(/[/\-]/);
  if (parts.length === 3) {
    const year = parts[2]?.length === 4 ? parts[2] : parts[0];
    return `**/**/${year}`;
  }
  return '**/**/****';
}

export function maskSearchFilters(filters: Record<string, string>): {
  querySummary: string;
  maskedFilters: Record<string, string>;
} {
  const maskedFilters: Record<string, string> = {};
  const summaryParts: string[] = [];

  for (const [key, value] of Object.entries(filters)) {
    const v = value.trim();
    if (!v || v === 'all') continue;
    if (key === 'voterNo') {
      const m = maskVoterNo(v);
      maskedFilters[key] = m;
      summaryParts.push(`VoterNo:${m}`);
    } else if (key === 'dateOfBirth') {
      const m = maskDateOfBirth(v) ?? '****';
      maskedFilters[key] = m;
      summaryParts.push(`DOB:${m}`);
    } else {
      maskedFilters[key] = v;
      summaryParts.push(`${key}:${v}`);
    }
  }

  return {
    querySummary: summaryParts.length ? summaryParts.join(' · ') : 'All authorized records',
    maskedFilters,
  };
}

export interface VoterRowLike {
  id: number;
  datasetId: number | null;
  serialNo: string;
  serialNum: number;
  voterNo: string;
  voterNameBn: string;
  voterNameEn: string | null;
  fatherName: string | null;
  motherName: string | null;
  spouseName: string | null;
  parentsStatus: string;
  dateOfBirth: string | null;
  age: number | null;
  gender: string;
  occupation: string | null;
  houseAddress: string | null;
  area: string;
  wardNo: string;
  unionMunicipality: string;
  upazila: string;
  district: string;
  division: string | null;
  sourceType: string;
  ocrConfidence: number | null;
  verificationStatus: string;
  notes: string | null;
  createdAt: Date;
}

export function sanitizeVoterForUser(
  row: VoterRowLike,
  role: string,
  permissions: UserPermissions
) {
  const canViewSensitive = role === 'admin' || Boolean(permissions?.canViewSensitive);
  if (canViewSensitive) {
    return {
      ...row,
      isSensitiveMasked: false,
    };
  }

  return {
    ...row,
    voterNo: maskVoterNo(row.voterNo),
    fatherName: row.fatherName ? '•••••••• (Restricted)' : null,
    motherName: row.motherName ? '•••••••• (Restricted)' : null,
    spouseName: row.spouseName ? '•••••••• (Restricted)' : null,
    dateOfBirth: maskDateOfBirth(row.dateOfBirth),
    age: null,
    houseAddress: row.houseAddress ? 'Protected — Authorized Role Only' : null,
    isSensitiveMasked: true,
  };
}
