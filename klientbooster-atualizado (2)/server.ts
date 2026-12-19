import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// UID do administrador inicial (identificado por UID, não por email). Outros admins vêm de kb_admins/admins.
const BOOTSTRAP_ADMIN_UID = '3ce6GLpSyMdbH1XrRQcpAXzBWCy1';

const PORT = Number(process.env.PORT || 3000);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MAX_PER_HOUR = 10;
const FUND_PW_MAX_ATTEMPTS = 5;
const FUND_PW_LOCK_MS = 15 * 60 * 1000; // 15 minutes

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

const firebaseConfig: FirebaseAppletConfig = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8')
);

const FS_DOC_ROOT = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents`;
const FS_BASE_URL = `https://firestore.googleapis.com/v1/${FS_DOC_ROOT}`;

const UPLOAD_DIR = path.resolve(__dirname, 'data', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Types & Helpers (Node 22 native type-stripping compatible: no enums)
// ---------------------------------------------------------------------------
interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  token: string;
  isAdmin: boolean;
}

interface AuthedRequest extends Request {
  caller?: VerifiedCaller;
}

interface FsRawDoc {
  name?: string;
  fields?: Record<string, FsValue>;
  createTime?: string;
  updateTime?: string;
}

type FsValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } };

class RawTimestamp {
  iso: string;
  constructor(iso: string) {
    this.iso = iso;
  }
}

function encodeValue(val: unknown): FsValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (val instanceof RawTimestamp) return { timestampValue: val.iso };
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = encodeValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeValue(val: FsValue | undefined): unknown {
  if (!val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) return (val.arrayValue.values ?? []).map((v) => decodeValue(v));
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields ?? {})) {
      out[k] = decodeValue(v);
    }
    return out;
  }
  return null;
}

function decodeDoc<T = Record<string, unknown>>(
  raw: FsRawDoc
): { id: string; data: T; updateTime?: string; rawFields: Record<string, FsValue> } {
  const parts = (raw.name ?? '').split('/');
  const id = parts[parts.length - 1] ?? '';
  const data: Record<string, unknown> = {};
  const rawFields = raw.fields ?? {};
  for (const [k, v] of Object.entries(rawFields)) {
    data[k] = decodeValue(v);
  }
  return { id, data: data as T, updateTime: raw.updateTime, rawFields };
}

function encodeFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const out: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = encodeValue(v);
  }
  return out;
}

function docName(collection: string, id: string): string {
  return `${FS_DOC_ROOT}/${collection}/${id}`;
}

function buildWrite(
  collection: string,
  id: string,
  fields: Record<string, unknown>,
  options: {
    exists?: boolean;
    updateTime?: string;
    updateMask?: string[];
    serverTimeFields?: string[];
  } = {}
): Record<string, unknown> {
  const write: Record<string, unknown> = {
    update: {
      name: docName(collection, id),
      fields: encodeFields(fields),
    },
  };
  if (options.updateMask) {
    write.updateMask = { fieldPaths: options.updateMask };
  }
  if (options.exists !== undefined) {
    write.currentDocument = { exists: options.exists };
  } else if (options.updateTime) {
    write.currentDocument = { updateTime: options.updateTime };
  }
  if (options.serverTimeFields && options.serverTimeFields.length > 0) {
    write.updateTransforms = options.serverTimeFields.map((fieldPath) => ({
      fieldPath,
      setToServerValue: 'REQUEST_TIME',
    }));
  }
  return write;
}

async function fsGet<T = Record<string, unknown>>(
  token: string,
  collection: string,
  id: string
): Promise<{ id: string; data: T; updateTime?: string; rawFields: Record<string, FsValue> } | null> {
  const res = await fetch(`${FS_BASE_URL}/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text();
    throw new HttpError(
      res.status === 403 ? 403 : 500,
      res.status === 403 ? 'PERMISSION_DENIED' : 'READ_FAILED',
      `Firestore read failed: ${extractFsMessage(text)}`
    );
  }
  const raw = (await res.json()) as FsRawDoc;
  return decodeDoc<T>(raw);
}

async function fsCommit(token: string, writes: Record<string, unknown>[]): Promise<void> {
  const res = await fetch(`${FS_BASE_URL}:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  });
  if (!res.ok) {
    const text = await res.text();
    const msg = extractFsMessage(text);
    if (res.status === 409 || text.includes('ALREADY_EXISTS')) {
      throw new HttpError(409, 'ALREADY_EXISTS', msg);
    }
    if (res.status === 400 && text.includes('FAILED_PRECONDITION')) {
      throw new HttpError(409, 'CONFLICT', msg);
    }
    if (res.status === 403 || text.includes('PERMISSION_DENIED')) {
      throw new HttpError(403, 'PERMISSION_DENIED', msg);
    }
    throw new HttpError(500, 'COMMIT_FAILED', msg);
  }
}

async function fsQueryEq<T = Record<string, unknown>>(
  token: string,
  collectionId: string,
  fieldPath: string,
  value: unknown,
  limitCount = 50
): Promise<Array<{ id: string; data: T }>> {
  const res = await fetch(`${FS_BASE_URL}:runQuery`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath },
            op: 'EQUAL',
            value: encodeValue(value),
          },
        },
        limit: limitCount,
      },
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new HttpError(res.status === 403 ? 403 : 500, 'QUERY_FAILED', extractFsMessage(text));
  }
  const rows = (await res.json()) as Array<{ document?: FsRawDoc }>;
  return rows.filter((r) => Boolean(r.document)).map((r) => {
    const d = decodeDoc<T>(r.document as FsRawDoc);
    return { id: d.id, data: d.data };
  });
}

function extractFsMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    return parsed.error?.message || raw.slice(0, 240);
  } catch {
    return raw.slice(0, 240);
  }
}

class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message?: string) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim().length > 0) {
    return fwd.split(',')[0].trim().slice(0, 100);
  }
  if (Array.isArray(fwd) && fwd[0]) return fwd[0].slice(0, 100);
  return (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 100);
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

function todayUtcKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function parseUsdtToCents(raw: string | number): number {
  const str = String(raw).trim().replace(',', '.').replace(/^\+/, '');
  if (!/^-?[0-9]{1,9}(\.[0-9]{1,6})?$/.test(str)) {
    throw new HttpError(400, 'INVALID_AMOUNT', 'Invalid USDT amount format.');
  }
  const neg = str.startsWith('-');
  const unsigned = neg ? str.slice(1) : str;
  const [whole, frac = ''] = unsigned.split('.');
  const padded = frac.padEnd(3, '0');
  const baseCents = Number(whole) * 100 + Number(padded.slice(0, 2));
  const roundUp = Number(padded[2]) >= 5 ? 1 : 0;
  const total = baseCents + roundUp;
  if (!Number.isSafeInteger(total)) {
    throw new HttpError(400, 'INVALID_AMOUNT', 'Amount out of safe range.');
  }
  return neg ? -total : total;
}

function formatCents(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  return `${neg ? '-' : ''}${(abs / 100).toFixed(2)}`;
}

function maskDisplayName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Member';
  if (parts.length === 1) return parts[0].slice(0, 16);
  return `${parts[0].slice(0, 16)} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

function randomInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let out = 'KB';
  for (let i = 0; i < 6; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// ---------------------------------------------------------------------------
// Sliding-window Rate Limiter (10/hour per user + action category)
// ---------------------------------------------------------------------------
const MAX_CACHE_ENTRIES = 2000;
const rateBuckets = new Map<string, number[]>();

function enforceRateLimit(uid: string, bucket: string, max = RATE_LIMIT_MAX_PER_HOUR): void {
  const key = `${uid}:${bucket}`;
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  if (rateBuckets.size >= MAX_CACHE_ENTRIES) {
    for (const [k, list] of rateBuckets.entries()) {
      const fresh = list.filter((t) => t > cutoff);
      if (fresh.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, fresh);
    }
    if (rateBuckets.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = rateBuckets.keys().next().value;
      if (oldestKey !== undefined) rateBuckets.delete(oldestKey);
    }
  }
  const hits = (rateBuckets.get(key) ?? []).filter((t) => t > cutoff);
  if (hits.length >= max) {
    throw new HttpError(
      429,
      'RATE_LIMITED',
      `Rate limit reached (${max} per hour). Please wait before trying again.`
    );
  }
  hits.push(now);
  rateBuckets.set(key, hits);
}

// ---------------------------------------------------------------------------
// Token Verification Cache (60s TTL via Firebase Auth accounts:lookup)
// ---------------------------------------------------------------------------
const tokenCache = new Map<string, { caller: Omit<VerifiedCaller, 'token'>; expiresAt: number }>();

function setTokenCache(hash: string, caller: Omit<VerifiedCaller, 'token'>): void {
  const now = Date.now();
  if (tokenCache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, v] of tokenCache.entries()) {
      if (v.expiresAt <= now) tokenCache.delete(k);
    }
    if (tokenCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = tokenCache.keys().next().value;
      if (oldestKey !== undefined) tokenCache.delete(oldestKey);
    }
  }
  tokenCache.set(hash, { caller, expiresAt: now + 60_000 });
}

async function verifyIdToken(token: string): Promise<VerifiedCaller> {
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const cached = tokenCache.get(hash);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.caller, token };
  }

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: token }),
    }
  );
  if (!res.ok) {
    throw new HttpError(401, 'INVALID_TOKEN', 'Authentication expired or invalid.');
  }
  const body = (await res.json()) as {
    users?: Array<{ localId?: string; email?: string; emailVerified?: boolean; disabled?: boolean }>;
  };
  const user = body.users?.[0];
  if (!user || !user.localId || !user.email || user.disabled) {
    throw new HttpError(401, 'INVALID_TOKEN', 'User account is unavailable.');
  }

  let isAdmin = false;
  if (user.emailVerified) {
    if (user.localId === BOOTSTRAP_ADMIN_UID) {
      isAdmin = true;
    } else {
      const [kbAdmin, legacyAdmin] = await Promise.all([
        fsGet(token, 'kb_admins', user.localId).catch(() => null),
        fsGet(token, 'admins', user.localId).catch(() => null),
      ]);
      isAdmin = Boolean(kbAdmin || legacyAdmin);
    }
  }

  const entry = {
    uid: user.localId,
    email: user.email,
    emailVerified: Boolean(user.emailVerified),
    isAdmin,
  };
  setTokenCache(hash, entry);
  return { ...entry, token };
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization ?? '';
    if (!header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing authorization token.', code: 'UNAUTHORIZED' });
      return;
    }
    const token = header.slice(7).trim();
    if (!token) {
      res.status(401).json({ error: 'Empty authorization token.', code: 'UNAUTHORIZED' });
      return;
    }
    const caller = await verifyIdToken(token);
    if (!caller.emailVerified && !/^[0-9]{8,20}@phone\.klientboost\.app$/i.test(caller.email)) {
      res.status(403).json({
        error: 'Please verify your email address before continuing.',
        code: 'EMAIL_NOT_VERIFIED',
      });
      return;
    }
    req.caller = caller;
    next();
  } catch (err) {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(401).json({ error: 'Authentication check failed.', code: 'UNAUTHORIZED' });
  }
}

async function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  await requireAuth(req, res, () => {
    if (!req.caller?.isAdmin) {
      res.status(403).json({ error: 'Administrator access required.', code: 'ADMIN_ONLY' });
      return;
    }
    next();
  });
}

// ---------------------------------------------------------------------------
// Image Magic-Byte Validation
// ---------------------------------------------------------------------------
function detectImageExt(buf: Buffer): { ext: 'jpg' | 'png' | 'webp'; mime: string } | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Default Settings / Seed Constants
// ---------------------------------------------------------------------------
const LEGACY_PLAN_CODES = ['F0', 'F1', 'F2', 'F3', 'F4', 'F5'] as const;
const OFFICIAL_BEP20_ADDRESS = '0x54488cef7ba88516bb14d04d253294f9288c02b0';
const OFFICIAL_POL_ADDRESS = '0x54488cef7ba88516bb14d04d253294f9288c02b0';
const LEGACY_BEP20_ADDRESS = '0x1e4A9c7b2D8f61E04C3aB5d9F2018c7E4a3b987d';
const OFFICIAL_WITHDRAWAL_FEE_BPS = 500;
const INTERN_DURATION_DAYS = 90;
const INTERN_REWARD_CENTS = 10;
const MIN_USER_CODE_SEQ = 4524;

const DEFAULT_SETTINGS = {
  appName: 'KlientBoost',
  announcement:
    'Welcome to KlientBoost! Approved deposits credit your Withdrawable Balance. Activate a VIP manually in Plans — only the VIP security deposit is locked.',
  announcementPt:
    'Bem-vindo ao KlientBoost! Os depósitos aprovados entram no Saldo Disponível para Saque. Ative o seu VIP manualmente em Planos — apenas o valor do depósito VIP fica retido.',
  minRechargeBep20Cents: 1000, // 10.00
  maxRechargeBep20Cents: 20_000_000, // 200,000.00
  minRechargePolCents: 1000, // 10.00
  maxRechargePolCents: 50_000_000, // 500,000.00
  minWithdrawalCents: 100, // 1.00
  maxWithdrawalCents: 5_000_000, // 50,000.00
  withdrawalFeeBps: OFFICIAL_WITHDRAWAL_FEE_BPS, // 5.00%
  dailyTaskLimit: 58,
  bep20Address: OFFICIAL_BEP20_ADDRESS,
  polAddress: OFFICIAL_POL_ADDRESS,
  seeded: true,
};

const DEFAULT_PLANS = [
  {
    code: 'INTERN',
    name: 'Intern',
    namePt: 'VIP Interno',
    description:
      'Free starter plan (valid 90 days, manual activation once). Includes 1 daily task at USDT 0.10; earnings unlock for withdrawal after 90 days.',
    descriptionPt:
      'Plano inicial gratuito (válido 90 dias, ativação manual única). Inclui 1 tarefa/dia a USDT 0.10; os ganhos são liberados para saque ao fim de 90 dias.',
    dailyTasks: 1,
    rewardPerTaskCents: INTERN_REWARD_CENTS,
    depositCents: 0,
    durationDays: INTERN_DURATION_DAYS,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 500,
    inviteRatioL2Bps: 200,
    inviteRatioL3Bps: 100,
    rebateRatioL1Bps: 300,
    rebateRatioL2Bps: 100,
    rebateRatioL3Bps: 50,
    sortOrder: 0,
    isActive: true,
  },
  {
    code: 'VIP0',
    name: 'VIP0',
    namePt: 'VIP0',
    description:
      'Security deposit USDT 20.00. Unlocks 3 daily tasks at USDT 0.25 each (USDT 0.75/day, USDT 22.50/month, USDT 270.00/year).',
    descriptionPt:
      'Depósito de garantia USDT 20.00. Libera 3 tarefas/dia a USDT 0.25 cada (USDT 0.75/dia, USDT 22.50/mês, USDT 270.00/ano).',
    dailyTasks: 3,
    rewardPerTaskCents: 25,
    depositCents: 2000,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 600,
    inviteRatioL2Bps: 250,
    inviteRatioL3Bps: 100,
    rebateRatioL1Bps: 400,
    rebateRatioL2Bps: 150,
    rebateRatioL3Bps: 50,
    sortOrder: 1,
    isActive: true,
  },
  {
    code: 'VIP1',
    name: 'VIP1',
    namePt: 'VIP1',
    description:
      'Security deposit USDT 50.00. Unlocks 5 daily tasks at USDT 0.35 each (USDT 1.75/day, USDT 52.50/month, USDT 630.00/year).',
    descriptionPt:
      'Depósito de garantia USDT 50.00. Libera 5 tarefas/dia a USDT 0.35 cada (USDT 1.75/dia, USDT 52.50/mês, USDT 630.00/ano).',
    dailyTasks: 5,
    rewardPerTaskCents: 35,
    depositCents: 5000,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 800,
    inviteRatioL2Bps: 300,
    inviteRatioL3Bps: 100,
    rebateRatioL1Bps: 500,
    rebateRatioL2Bps: 200,
    rebateRatioL3Bps: 100,
    sortOrder: 2,
    isActive: true,
  },
  {
    code: 'VIP2',
    name: 'VIP2',
    namePt: 'VIP2',
    description:
      'Security deposit USDT 125.00. Unlocks 10 daily tasks at USDT 0.45 each (USDT 4.50/day, USDT 135.00/month, USDT 1,620.00/year).',
    descriptionPt:
      'Depósito de garantia USDT 125.00. Libera 10 tarefas/dia a USDT 0.45 cada (USDT 4.50/dia, USDT 135.00/mês, USDT 1,620.00/ano).',
    dailyTasks: 10,
    rewardPerTaskCents: 45,
    depositCents: 12500,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 1000,
    inviteRatioL2Bps: 400,
    inviteRatioL3Bps: 200,
    rebateRatioL1Bps: 600,
    rebateRatioL2Bps: 300,
    rebateRatioL3Bps: 150,
    sortOrder: 3,
    isActive: true,
  },
  {
    code: 'VIP3',
    name: 'VIP3',
    namePt: 'VIP3',
    description:
      'Security deposit USDT 350.00. Unlocks 20 daily tasks at USDT 0.65 each (USDT 13.00/day, USDT 390.00/month, USDT 4,680.00/year).',
    descriptionPt:
      'Depósito de garantia USDT 350.00. Libera 20 tarefas/dia a USDT 0.65 cada (USDT 13.00/dia, USDT 390.00/mês, USDT 4,680.00/ano).',
    dailyTasks: 20,
    rewardPerTaskCents: 65,
    depositCents: 35000,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 1200,
    inviteRatioL2Bps: 500,
    inviteRatioL3Bps: 250,
    rebateRatioL1Bps: 800,
    rebateRatioL2Bps: 400,
    rebateRatioL3Bps: 200,
    sortOrder: 4,
    isActive: true,
  },
  {
    code: 'VIP4',
    name: 'VIP4',
    namePt: 'VIP4',
    description:
      'Security deposit USDT 980.00. Unlocks 36 daily tasks at USDT 1.00 each (USDT 36.00/day, USDT 1,080.00/month, USDT 12,960.00/year).',
    descriptionPt:
      'Depósito de garantia USDT 980.00. Libera 36 tarefas/dia a USDT 1.00 cada (USDT 36.00/dia, USDT 1,080.00/mês, USDT 12,960.00/ano).',
    dailyTasks: 36,
    rewardPerTaskCents: 100,
    depositCents: 98000,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 1400,
    inviteRatioL2Bps: 600,
    inviteRatioL3Bps: 300,
    rebateRatioL1Bps: 1000,
    rebateRatioL2Bps: 500,
    rebateRatioL3Bps: 250,
    sortOrder: 5,
    isActive: true,
  },
  {
    code: 'VIP5',
    name: 'VIP5',
    namePt: 'VIP5',
    description:
      'Security deposit USDT 2,300.00. Unlocks 58 daily tasks at USDT 1.40 each (USDT 81.20/day, USDT 2,436.00/month, USDT 29,232.00/year).',
    descriptionPt:
      'Depósito de garantia USDT 2,300.00. Libera 58 tarefas/dia a USDT 1.40 cada (USDT 81.20/dia, USDT 2,436.00/mês, USDT 29,232.00/ano).',
    dailyTasks: 58,
    rewardPerTaskCents: 140,
    depositCents: 230000,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 1600,
    inviteRatioL2Bps: 700,
    inviteRatioL3Bps: 350,
    rebateRatioL1Bps: 1200,
    rebateRatioL2Bps: 600,
    rebateRatioL3Bps: 300,
    sortOrder: 6,
    isActive: true,
  },
];

const DEFAULT_TASKS = [
  {
    id: 'task_yt_watch_01',
    title: 'Watch Creator Product Walkthrough',
    titlePt: 'Assistir demonstração de produto do criador',
    description: 'Open the official YouTube video, watch at least 60 seconds, and upload a clear screenshot showing playback progress.',
    descriptionPt: 'Abra o vídeo oficial no YouTube, assista pelo menos 60 segundos e envie uma captura nítida mostrando o progresso.',
    network: 'youtube',
    actionType: 'watch_video',
    linkUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 1,
  },
  {
    id: 'task_tt_follow_01',
    title: 'Follow Official TikTok Studio Channel',
    titlePt: 'Seguir canal oficial no TikTok',
    description: 'Visit the verified TikTok creator profile, tap Follow, and upload a screenshot showing the Following state.',
    descriptionPt: 'Visite o perfil verificado no TikTok, toque em Seguir e envie a captura mostrando o estado A seguir.',
    network: 'tiktok',
    actionType: 'follow_page',
    linkUrl: 'https://www.tiktok.com/@tiktok',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 2,
  },
  {
    id: 'task_fb_visit_01',
    title: 'Visit Official Campaign Showcase Page',
    titlePt: 'Visitar página oficial da campanha',
    description: 'Open the official Facebook page, review the pinned announcement post, and upload a screenshot as proof.',
    descriptionPt: 'Abra a página oficial no Facebook, consulte a publicação fixada e envie uma captura como comprovativo.',
    network: 'facebook',
    actionType: 'visit_site',
    linkUrl: 'https://www.facebook.com/meta',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 3,
  },
  {
    id: 'task_tt_watch_02',
    title: 'Watch Short-Form Launch Clip',
    titlePt: 'Assistir vídeo curto de lançamento',
    description: 'Open the official TikTok Discover feed, view the featured creator clip for 30+ seconds, and submit proof.',
    descriptionPt: 'Abra o TikTok, assista ao vídeo em destaque por mais de 30 segundos e envie o comprovativo.',
    network: 'tiktok',
    actionType: 'watch_video',
    linkUrl: 'https://www.tiktok.com/explore',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 4,
  },
  {
    id: 'task_yt_follow_02',
    title: 'Subscribe to Official Brand Channel',
    titlePt: 'Subscrever canal oficial da marca',
    description: 'Open the official YouTube channel page, follow/subscribe, and upload a screenshot showing your subscription.',
    descriptionPt: 'Abra o canal oficial no YouTube, subscreva e envie uma captura comprovando a subscrição.',
    network: 'youtube',
    actionType: 'follow_page',
    linkUrl: 'https://www.youtube.com/@YouTube',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 5,
  },
  {
    id: 'task_fb_follow_02',
    title: 'Follow Verified Partner Page',
    titlePt: 'Seguir página oficial de parceiro',
    description: 'Navigate to the official Facebook partner page, click Follow, and submit a timestamped screenshot.',
    descriptionPt: 'Aceda à página oficial do parceiro no Facebook, clique em Seguir e envie uma captura com hora visível.',
    network: 'facebook',
    actionType: 'follow_page',
    linkUrl: 'https://www.facebook.com/facebookapp',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 6,
  },
  {
    id: 'task_ig_watch_01',
    title: 'Watch Official Instagram Reel Showcase',
    titlePt: 'Assistir Reel oficial no Instagram',
    description: 'Open the official Instagram profile, watch a featured public Reel, and upload a clear screenshot as proof.',
    descriptionPt: 'Abra o perfil oficial no Instagram, assista a um Reel público em destaque e envie uma captura nítida.',
    network: 'instagram',
    actionType: 'watch_video',
    linkUrl: 'https://www.instagram.com/instagram/',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 7,
  },
  {
    id: 'task_yt_visit_03',
    title: 'Visit Official Creators Resource Hub',
    titlePt: 'Visitar portal oficial de criadores',
    description: 'Browse the official YouTube Creators overview page, read one section, and upload a full screenshot.',
    descriptionPt: 'Visite a página oficial YouTube Creators, leia uma secção e envie a captura de ecrã completa.',
    network: 'youtube',
    actionType: 'visit_site',
    linkUrl: 'https://www.youtube.com/creators/',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 8,
  },
  {
    id: 'task_tt_visit_03',
    title: 'Visit Official Creator Portal Guide',
    titlePt: 'Visitar guia do portal de criadores',
    description: 'Open the official TikTok Creator Academy page, scroll through the featured module, and upload proof.',
    descriptionPt: 'Abra o portal TikTok Creator Academy, percorra o módulo em destaque e envie o comprovativo.',
    network: 'tiktok',
    actionType: 'visit_site',
    linkUrl: 'https://www.tiktok.com/creator-academy',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 9,
  },
  {
    id: 'task_fb_watch_03',
    title: 'Watch Official Community Reel Brief',
    titlePt: 'Assistir vídeo informativo da comunidade',
    description: 'Open the official Facebook Watch portal, view the featured public video, and submit your screenshot.',
    descriptionPt: 'Abra o Facebook Watch, assista ao vídeo público em destaque e envie a captura de ecrã.',
    network: 'facebook',
    actionType: 'watch_video',
    linkUrl: 'https://www.facebook.com/watch/',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 10,
  },
];

function isPaidVipPlanData(plan: { isActive?: boolean; depositCents?: number | null } | null | undefined): boolean {
  return Boolean(
    plan &&
      plan.isActive === true &&
      typeof plan.depositCents === 'number' &&
      Number.isInteger(plan.depositCents) &&
      plan.depositCents > 0
  );
}

function isInternActiveNow(userData: {
  currentPlan?: string;
  internStartedAt?: string | null;
  internExpiresAt?: string | null;
}): boolean {
  if (userData.currentPlan !== 'INTERN') return false;
  const startMs = userData.internStartedAt ? Date.parse(String(userData.internStartedAt)) : NaN;
  const endMs = userData.internExpiresAt ? Date.parse(String(userData.internExpiresAt)) : NaN;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return false;
  const now = Date.now();
  return now < endMs && now < startMs + INTERN_DURATION_DAYS * 86_400_000;
}

function hasInternMatured(userData: {
  internStartedAt?: string | null;
  internExpiresAt?: string | null;
}): boolean {
  const startMs = userData.internStartedAt ? Date.parse(String(userData.internStartedAt)) : NaN;
  const endMs = userData.internExpiresAt ? Date.parse(String(userData.internExpiresAt)) : NaN;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return false;
  const now = Date.now();
  return now >= endMs && now >= startMs + INTERN_DURATION_DAYS * 86_400_000;
}

// ---------------------------------------------------------------------------
// Fund Password Helper (with 5-strike 15-min lockout)
// ---------------------------------------------------------------------------
interface UserSecretDoc {
  uid: string;
  fundPasswordHash?: string | null;
  failedAttempts: number;
  lockedUntilMs?: number | null;
}

async function verifyFundPasswordOrLock(
  token: string,
  uid: string,
  candidatePin: string
): Promise<{ ok: true } | { ok: false; lockedMinutes?: number; remaining?: number }> {
  const secretDoc = await fsGet<UserSecretDoc>(token, 'kb_user_secrets', uid);
  if (!secretDoc || !secretDoc.data.fundPasswordHash) {
    throw new HttpError(400, 'FUND_PASSWORD_NOT_SET', 'Please set your 6-digit fund password first.');
  }
  const now = Date.now();
  const lockedUntil = Number(secretDoc.data.lockedUntilMs ?? 0);
  if (lockedUntil > now) {
    const mins = Math.ceil((lockedUntil - now) / 60_000);
    return { ok: false, lockedMinutes: mins };
  }

  const matches = await bcrypt.compare(candidatePin, secretDoc.data.fundPasswordHash);
  if (matches) {
    if (secretDoc.data.failedAttempts > 0 || lockedUntil > 0) {
      await fsCommit(token, [
        buildWrite(
          'kb_user_secrets',
          uid,
          {
            uid,
            fundPasswordHash: secretDoc.data.fundPasswordHash,
            failedAttempts: 0,
            lockedUntilMs: null,
          },
          { serverTimeFields: ['updatedAt'] }
        ),
      ]);
    }
    return { ok: true };
  }

  const nextAttempts = Number(secretDoc.data.failedAttempts ?? 0) + 1;
  const shouldLock = nextAttempts >= FUND_PW_MAX_ATTEMPTS;
  const nextLockedUntil = shouldLock ? now + FUND_PW_LOCK_MS : null;
  await fsCommit(token, [
    buildWrite(
      'kb_user_secrets',
      uid,
      {
        uid,
        fundPasswordHash: secretDoc.data.fundPasswordHash,
        failedAttempts: shouldLock ? 0 : nextAttempts,
        lockedUntilMs: nextLockedUntil,
      },
      { serverTimeFields: ['updatedAt'] }
    ),
  ]);
  if (shouldLock) {
    return { ok: false, lockedMinutes: 15 };
  }
  return { ok: false, remaining: FUND_PW_MAX_ATTEMPTS - nextAttempts };
}

// ---------------------------------------------------------------------------
// Load Settings with Fallback Defaults
// ---------------------------------------------------------------------------
type SettingsData = typeof DEFAULT_SETTINGS;

async function loadSettings(token: string): Promise<SettingsData> {
  const doc = await fsGet<Partial<SettingsData>>(token, 'kb_settings', 'global');
  if (!doc) return { ...DEFAULT_SETTINGS };
  return { ...DEFAULT_SETTINGS, ...doc.data };
}

// ---------------------------------------------------------------------------
// Express App & Validation Schemas
// ---------------------------------------------------------------------------
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(express.json({ limit: '2mb' }));
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
});

const asyncHandler =
  (fn: (req: AuthedRequest, res: Response) => Promise<void>) =>
  (req: AuthedRequest, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };

const pinSchema = z.string().regex(/^\d{6}$/, 'Fund password must be exactly 6 digits.');
const txIdSchema = z
  .string()
  .trim()
  .min(4, 'Transaction ID must be at least 4 characters.')
  .max(120, 'Transaction ID is too long.')
  .regex(/^[a-zA-Z0-9_.\-]+$/, 'Transaction ID may only contain letters, numbers, dots, hyphens, and underscores.')
  .transform((s) => s.toLowerCase());
const sha256Schema = z.string().trim().toLowerCase().regex(/^[a-f0-9]{64}$/, 'Invalid SHA-256 hash.');
const uploadUrlSchema = z
  .string()
  .refine(
    (v) =>
      /^\/api\/uploads\/[a-f0-9]{64}\.(jpg|png|webp)$/.test(v) ||
      (v.length >= 32 &&
        v.length <= 450_000 &&
        /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v)),
    'Invalid proof image URL.'
  );

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// Serve validated uploaded proof images with strict path confinement
app.get('/api/uploads/:filename', (req, res) => {
  const filename = String(req.params.filename ?? '');
  if (!/^[a-f0-9]{64}\.(jpg|png|webp)$/.test(filename)) {
    res.status(400).json({ error: 'Invalid filename.' });
    return;
  }
  const resolved = path.resolve(UPLOAD_DIR, filename);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
    res.status(403).json({ error: 'Forbidden.' });
    return;
  }
  if (!fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Proof image not found.' });
    return;
  }
  const ext = filename.split('.').pop();
  const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  res.setHeader('Content-Type', mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(resolved);
});

// Upload proof screenshot (max 5MB, jpg/png/webp, magic-byte verified, SHA-256 hashed)
app.post(
  '/api/uploads/proof',
  requireAuth,
  (req, res, next) => {
    upload.single('file')(req, res, (err: unknown) => {
      if (err) {
        res.status(400).json({ error: 'Upload failed. Max file size is 5 MB (JPG, PNG, WEBP).', code: 'UPLOAD_ERROR' });
        return;
      }
      next();
    });
  },
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    enforceRateLimit(caller.uid, 'upload', 80);
    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new HttpError(400, 'NO_FILE', 'Please attach a proof screenshot.');
    }
    const detected = detectImageExt(file.buffer);
    if (!detected) {
      throw new HttpError(400, 'INVALID_IMAGE', 'Only valid JPG, PNG, or WEBP images are accepted.');
    }
    const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const filename = `${sha256}.${detected.ext}`;
    const target = path.resolve(UPLOAD_DIR, filename);
    if (!target.startsWith(UPLOAD_DIR + path.sep)) {
      throw new HttpError(403, 'FORBIDDEN', 'Invalid upload destination.');
    }
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, file.buffer, { mode: 0o600 });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      url: `/api/uploads/${filename}`,
      sha256,
      sizeBytes: file.buffer.length,
      ext: detected.ext,
    });
  })
);

// Complete user registration (atomic user + wallet + phone lock + invite code + sequential KB ID)
const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().regex(/^\+?[0-9]{8,20}$/, 'Phone must be 8–20 digits (optional +).'),
  invitationCode: z.string().trim().toUpperCase().max(12).optional().default(''),
  fundPassword: z.string().trim().optional().default(''),
  preferredLanguage: z.enum(['pt', 'en']).optional().default('en'),
});

app.post(
  '/api/users/register',
  requireAuth,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const input = registerSchema.parse(req.body);
    if (input.fundPassword && !/^\d{6}$/.test(input.fundPassword)) {
      throw new HttpError(400, 'INVALID_FUND_PASSWORD', 'Fund password must be exactly 6 digits.');
    }

    const existing = await fsGet(caller.token, 'kb_users', caller.uid);
    if (existing) {
      res.json({ user: existing.data, alreadyRegistered: true });
      return;
    }

    let inviter: { ownerUid: string; ownerCode: string; ownerDisplayName: string; ancestorIds: string[] } | null = null;
    if (input.invitationCode) {
      if (!/^[A-Z0-9]{6,12}$/.test(input.invitationCode)) {
        throw new HttpError(400, 'INVALID_INVITE_CODE', 'Invitation code format is invalid.');
      }
      const codeDoc = await fsGet<{
        ownerUid: string;
        ownerCode: string;
        ownerDisplayName: string;
        ancestorIds?: string[];
      }>(caller.token, 'kb_invite_codes', input.invitationCode);
      if (!codeDoc) {
        throw new HttpError(404, 'INVITE_CODE_NOT_FOUND', 'Invitation code not found.');
      }
      if (codeDoc.data.ownerUid === caller.uid) {
        throw new HttpError(400, 'SELF_INVITE', 'You cannot use your own invitation code.');
      }
      inviter = {
        ownerUid: codeDoc.data.ownerUid,
        ownerCode: codeDoc.data.ownerCode,
        ownerDisplayName: codeDoc.data.ownerDisplayName,
        ancestorIds: Array.isArray(codeDoc.data.ancestorIds) ? codeDoc.data.ancestorIds : [],
      };
    }

    const ancestorIds = inviter ? [inviter.ownerUid, ...inviter.ancestorIds].slice(0, 3) : [];
    const phoneDigits = input.phone.replace(/^\+/, '');
    const myInviteCode = randomInviteCode();
    const fundHash = input.fundPassword ? await bcrypt.hash(input.fundPassword, 10) : null;

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const counter = await fsGet<{ seq: number }>(caller.token, 'kb_counters', 'users');
        const prevSeq = counter ? Number(counter.data.seq ?? 0) : 0;
        const nextSeq = prevSeq < MIN_USER_CODE_SEQ ? MIN_USER_CODE_SEQ : prevSeq + 1;
        const userCode = `KB${String(nextSeq).padStart(6, '0')}`;
        const codeCandidate = attempt === 0 ? myInviteCode : randomInviteCode();

        const writes: Record<string, unknown>[] = [];
        writes.push(
          buildWrite(
            'kb_counters',
            'users',
            { seq: nextSeq },
            counter
              ? { updateTime: counter.updateTime, updateMask: ['seq'], serverTimeFields: ['updatedAt'] }
              : { exists: false, serverTimeFields: ['updatedAt'] }
          )
        );
        writes.push(
          buildWrite(
            'kb_unique_phones',
            phoneDigits,
            { userId: caller.uid },
            { exists: false, serverTimeFields: ['createdAt'] }
          )
        );
        writes.push(
          buildWrite(
            'kb_invite_codes',
            codeCandidate,
            {
              code: codeCandidate,
              ownerUid: caller.uid,
              ownerCode: userCode,
              ownerDisplayName: maskDisplayName(input.name),
              ancestorIds,
            },
            { exists: false, serverTimeFields: ['createdAt'] }
          )
        );
        writes.push(
          buildWrite(
            'kb_wallets',
            caller.uid,
            {
              userId: caller.uid,
              balanceCents: 0,
              rechargeBalanceCents: 0,
              vipActivatedDepositCents: 0,
              internLockedCents: 0,
              frozenCents: 0,
              totalIncomeCents: 0,
              totalFundIncomeCents: 0,
              totalInvitationCents: 0,
              totalRechargeCents: 0,
              totalWithdrawalCents: 0,
              lastWithdrawalId: null,
              lastVipTxId: null,
              lastInternUnlockTxId: null,
            },
            { exists: false, serverTimeFields: ['updatedAt'] }
          )
        );
        if (fundHash) {
          writes.push(
            buildWrite(
              'kb_user_secrets',
              caller.uid,
              {
                uid: caller.uid,
                fundPasswordHash: fundHash,
                failedAttempts: 0,
                lockedUntilMs: null,
              },
              { exists: false, serverTimeFields: ['updatedAt'] }
            )
          );
        }
        writes.push(
          buildWrite(
            'kb_users',
            caller.uid,
            {
              uid: caller.uid,
              userCode,
              name: input.name,
              phone: input.phone,
              email: caller.email.toLowerCase(),
              avatarKey: 'default',
              invitationCode: codeCandidate,
              invitedBy: inviter ? inviter.ownerUid : null,
              invitedByCode: inviter ? input.invitationCode : null,
              ancestorIds,
              currentPlan: 'NONE',
              internStartedAt: null,
              internExpiresAt: null,
              completedTasksCount: 0,
              approvedTasksCount: 0,
              rejectedTasksCount: 0,
              hasFundPassword: false, // set to true right after if fundHash exists so rule stays strict
              savedWithdrawNetwork: null,
              savedWithdrawAddress: null,
              role: caller.isAdmin ? 'admin' : 'user',
              status: 'active',
              preferredLanguage: input.preferredLanguage,
            },
            { exists: false, serverTimeFields: ['planEffectiveDate', 'createdAt', 'updatedAt'] }
          )
        );
        if (inviter) {
          writes.push(
            buildWrite(
              'kb_invitations',
              caller.uid,
              {
                inviterId: inviter.ownerUid,
                inviterCode: inviter.ownerCode,
                inviterName: inviter.ownerDisplayName,
                inviterL2Id: ancestorIds[1] ?? null,
                inviterL3Id: ancestorIds[2] ?? null,
                ancestorIds,
                invitedUserId: caller.uid,
                invitedUserCode: userCode,
                invitedDisplayName: maskDisplayName(input.name),
                invitedPlan: 'NONE',
                totalRechargeCents: 0,
                rechargeCount: 0,
                firstChargeDone: false,
                rewardCents: 0,
                rewardStatus: 'pending',
              },
              { exists: false, serverTimeFields: ['createdAt', 'updatedAt'] }
            )
          );
        }

        await fsCommit(caller.token, writes);

        if (fundHash) {
          await fsCommit(caller.token, [
            buildWrite(
              'kb_users',
              caller.uid,
              { hasFundPassword: true },
              { updateMask: ['hasFundPassword'], serverTimeFields: ['updatedAt'] }
            ),
          ]);
        }

        const created = await fsGet(caller.token, 'kb_users', caller.uid);
        res.json({ user: created?.data ?? { userCode }, alreadyRegistered: false });
        return;
      } catch (err) {
        lastErr = err;
        if (err instanceof HttpError && err.message.includes('kb_unique_phones')) {
          throw new HttpError(409, 'PHONE_EXISTS', 'This phone number is already registered.');
        }
        if (err instanceof HttpError && err.status === 409 && attempt < 3) {
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  })
);

// Set / Change 6-digit fund password (bcrypt)
app.post(
  '/api/fund-password/set',
  requireAuth,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const schema = z.object({
      currentFundPassword: z.string().optional().default(''),
      newFundPassword: pinSchema,
    });
    const input = schema.parse(req.body);
    const secretDoc = await fsGet<UserSecretDoc>(caller.token, 'kb_user_secrets', caller.uid);
    if (secretDoc?.data.fundPasswordHash) {
      if (!/^\d{6}$/.test(input.currentFundPassword)) {
        throw new HttpError(400, 'CURRENT_REQUIRED', 'Enter your current 6-digit fund password.');
      }
      const check = await verifyFundPasswordOrLock(caller.token, caller.uid, input.currentFundPassword);
      if (check.ok === false) {
        if (check.lockedMinutes) {
          throw new HttpError(
            423,
            'FUND_PASSWORD_LOCKED',
            `Fund password locked after 5 failed attempts. Try again in ${check.lockedMinutes} min.`
          );
        }
        throw new HttpError(
          403,
          'INVALID_FUND_PASSWORD',
          `Incorrect current fund password. ${check.remaining} attempt(s) remaining.`
        );
      }
    }

    const hash = await bcrypt.hash(input.newFundPassword, 10);
    await fsCommit(caller.token, [
      buildWrite(
        'kb_user_secrets',
        caller.uid,
        {
          uid: caller.uid,
          fundPasswordHash: hash,
          failedAttempts: 0,
          lockedUntilMs: null,
        },
        { serverTimeFields: ['updatedAt'] }
      ),
      buildWrite(
        'kb_users',
        caller.uid,
        { hasFundPassword: true },
        { updateMask: ['hasFundPassword'], serverTimeFields: ['updatedAt'] }
      ),
    ]);
    res.json({ ok: true });
  })
);

// Record task link open (server timestamp, requires active paid VIP or active non-expired Intern VIP)
app.post(
  '/api/tasks/open',
  requireAuth,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const { taskId } = z.object({ taskId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/) }).parse(req.body);
    const userDoc = await fsGet<{
      status: string;
      currentPlan: string;
      internStartedAt?: string | null;
      internExpiresAt?: string | null;
    }>(caller.token, 'kb_users', caller.uid);
    if (!userDoc || userDoc.data.status !== 'active') {
      throw new HttpError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
    }
    const planCode = userDoc.data.currentPlan || 'NONE';
    const planDoc =
      planCode && planCode !== 'NONE'
        ? await fsGet<{ isActive?: boolean; depositCents?: number | null; dailyTasks?: number }>(
            caller.token,
            'kb_plans',
            planCode
          ).catch(() => null)
        : null;
    const internOk = planCode === 'INTERN' && planDoc?.data.isActive === true && isInternActiveNow(userDoc.data);
    if (!planDoc || (!isPaidVipPlanData(planDoc.data) && !internOk)) {
      if (planCode === 'INTERN' && userDoc.data.internStartedAt) {
        throw new HttpError(403, 'INTERN_EXPIRED', 'Your 90-day Intern VIP period has ended.');
      }
      throw new HttpError(403, 'VIP_REQUIRED', 'Activate Intern VIP or a VIP package to unlock and open video links.');
    }
    const dayKey = todayUtcKey();
    const openId = `${caller.uid}__${taskId}__${dayKey}`;
    const existing = await fsGet<{ openedAt: string }>(caller.token, 'kb_task_opens', openId).catch(() => null);
    if (existing) {
      res.json({ ok: true, openedAt: existing.data.openedAt, dayKey });
      return;
    }
    const countDoc = await fsGet<{ count: number }>(caller.token, 'kb_daily_task_counts', `${caller.uid}__${dayKey}`).catch(() => null);
    const currentCount = countDoc ? Number(countDoc.data.count) : 0;
    const dailyLimit = Number(planDoc.data.dailyTasks ?? 1);
    if (currentCount >= dailyLimit) {
      throw new HttpError(400, 'DAILY_LIMIT_REACHED', `Daily limit of ${dailyLimit} tasks reached for today.`);
    }
    await fsCommit(caller.token, [
      buildWrite(
        'kb_task_opens',
        openId,
        { userId: caller.uid, taskId, dayKey },
        { exists: false, serverTimeFields: ['openedAt'] }
      ),
    ]);
    const saved = await fsGet<{ openedAt: string }>(caller.token, 'kb_task_opens', openId);
    res.json({ ok: true, openedAt: saved?.data.openedAt ?? new Date().toISOString(), dayKey });
  })
);

// Submit daily task proof (requires active paid VIP or active non-expired Intern VIP; capped by plan dailyTasks)
app.post(
  '/api/tasks/submit',
  requireAuth,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    enforceRateLimit(caller.uid, 'task_submit', 60);
    const input = z
      .object({
        taskId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
        proofImageUrl: uploadUrlSchema,
        proofSha256: sha256Schema,
        rating: z.number().int().min(1).max(5),
      })
      .parse(req.body);

    const dayKey = todayUtcKey();
    const subId = `${caller.uid}__${input.taskId}__${dayKey}`;
    const countId = `${caller.uid}__${dayKey}`;

    const userDoc = await fsGet<{
      userCode: string;
      name: string;
      status: string;
      currentPlan: string;
      internStartedAt?: string | null;
      internExpiresAt?: string | null;
    }>(caller.token, 'kb_users', caller.uid);

    if (!userDoc || userDoc.data.status !== 'active') {
      throw new HttpError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
    }

    const planCode = userDoc.data.currentPlan || 'NONE';
    const planDoc =
      planCode && planCode !== 'NONE'
        ? await fsGet<{
            code: string;
            isActive?: boolean;
            depositCents?: number | null;
            dailyTasks: number;
            rewardPerTaskCents: number;
            sortOrder: number;
          }>(caller.token, 'kb_plans', planCode).catch(() => null)
        : null;

    const internOk = planCode === 'INTERN' && planDoc?.data.isActive === true && isInternActiveNow(userDoc.data);
    if (!planDoc || (!isPaidVipPlanData(planDoc.data) && !internOk)) {
      if (planCode === 'INTERN' && userDoc.data.internStartedAt) {
        throw new HttpError(403, 'INTERN_EXPIRED', 'Your 90-day Intern VIP period has ended.');
      }
      throw new HttpError(403, 'VIP_REQUIRED', 'Activate Intern VIP or a VIP package before submitting daily tasks.');
    }

    const [taskDoc, openDoc, existingSub, countDoc] = await Promise.all([
      fsGet<{
        title: string;
        network: string;
        actionType: string;
        linkUrl: string;
        rewardCents: number;
        planRequired?: string;
        isActive: boolean;
      }>(caller.token, 'kb_tasks', input.taskId).catch(() => null),
      fsGet<{ openedAt: string }>(caller.token, 'kb_task_opens', subId).catch(() => null),
      fsGet(caller.token, 'kb_task_submissions', subId).catch(() => null),
      fsGet<{ count: number }>(caller.token, 'kb_daily_task_counts', countId).catch(() => null),
    ]);

    if (!taskDoc || !taskDoc.data.isActive) {
      throw new HttpError(404, 'TASK_NOT_FOUND', 'This task is no longer available.');
    }
    if (existingSub) {
      throw new HttpError(409, 'ALREADY_SUBMITTED', 'You already submitted this task today.');
    }
    if (!openDoc || !openDoc.rawFields.openedAt || !('timestampValue' in openDoc.rawFields.openedAt)) {
      throw new HttpError(400, 'LINK_NOT_OPENED', 'Please click Open Link and complete the task before submitting.');
    }
    const dailyLimit = Number(planDoc.data.dailyTasks);
    const currentCount = countDoc ? Number(countDoc.data.count) : 0;
    if (currentCount >= dailyLimit) {
      throw new HttpError(400, 'DAILY_LIMIT_REACHED', `Daily limit of ${dailyLimit} tasks reached for ${planDoc.data.code}.`);
    }

    const rewardCents = Number(planDoc.data.rewardPerTaskCents);

    const exactOpenedIso = openDoc.rawFields.openedAt.timestampValue;
    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(exactOpenedIso)) / 1000));

    try {
      await fsCommit(caller.token, [
        buildWrite(
          'kb_unique_proof_hashes',
          input.proofSha256,
          { sourceType: 'task_submission', sourceId: subId, userId: caller.uid },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
        buildWrite(
          'kb_daily_task_counts',
          countId,
          countDoc
            ? { count: currentCount + 1 }
            : { userId: caller.uid, dayKey, count: 1 },
          countDoc
            ? { updateTime: countDoc.updateTime, updateMask: ['count'], serverTimeFields: ['updatedAt'] }
            : { exists: false, serverTimeFields: ['updatedAt'] }
        ),
        buildWrite(
          'kb_task_submissions',
          subId,
          {
            userId: caller.uid,
            userCode: userDoc.data.userCode,
            userName: userDoc.data.name,
            taskId: input.taskId,
            taskTitle: taskDoc.data.title,
            network: taskDoc.data.network,
            actionType: taskDoc.data.actionType,
            taskLinkUrl: taskDoc.data.linkUrl,
            dayKey,
            rewardCents,
            linkOpenedAt: new RawTimestamp(exactOpenedIso),
            elapsedSeconds,
            proofImageUrl: input.proofImageUrl,
            proofSha256: input.proofSha256,
            rating: input.rating,
            isInternReward: planCode === 'INTERN',
            status: 'pending',
            adminId: null,
            adminNote: null,
            reviewedAt: null,
          },
          { exists: false, serverTimeFields: ['createdAt', 'updatedAt'] }
        ),
      ]);
    } catch (err) {
      if (err instanceof HttpError && err.message.includes('kb_unique_proof_hashes')) {
        throw new HttpError(409, 'DUPLICATE_PROOF', 'This screenshot has already been uploaded. Please upload a fresh proof.');
      }
      throw err;
    }

    res.json({ ok: true, id: subId, status: 'pending', elapsedSeconds });
  })
);

// Submit recharge request (NO automatic credit)
app.post(
  '/api/recharges/submit',
  requireAuth,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    enforceRateLimit(caller.uid, 'recharge', RATE_LIMIT_MAX_PER_HOUR);
    const rawInput = z
      .object({
        amount: z.union([z.string(), z.number()]),
        amountSent: z.union([z.string(), z.number()]),
        method: z.enum(['USDT-BEP20', 'USDT-POL']),
        txHash: z.string().optional(),
        transactionId: z.string().optional(),
        proofImageUrl: uploadUrlSchema,
        proofSha256: sha256Schema,
      })
      .parse(req.body);
    const parsedTxId = txIdSchema.parse(rawInput.transactionId ?? rawInput.txHash ?? '');
    const input = { ...rawInput, txHash: parsedTxId };

    const amountCents = parseUsdtToCents(input.amount);
    const amountSentCents = parseUsdtToCents(input.amountSent);
    if (amountSentCents <= 0) {
      throw new HttpError(400, 'INVALID_AMOUNT', 'Amount sent must be greater than 0.');
    }

    const [userDoc, settings] = await Promise.all([
      fsGet<{ userCode: string; name: string; phone: string; status: string }>(
        caller.token,
        'kb_users',
        caller.uid
      ),
      loadSettings(caller.token),
    ]);
    if (!userDoc || userDoc.data.status !== 'active') {
      throw new HttpError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
    }

    const minPol = Number.isFinite(Number(settings.minRechargePolCents)) && Number(settings.minRechargePolCents) >= 100
      ? Number(settings.minRechargePolCents)
      : 1000;
    const maxPol = Number.isFinite(Number(settings.maxRechargePolCents)) && Number(settings.maxRechargePolCents) >= minPol
      ? Number(settings.maxRechargePolCents)
      : 50_000_000;
    const polAddr = /^0x[a-fA-F0-9]{40}$/.test(String(settings.polAddress ?? '').trim())
      ? String(settings.polAddress).trim()
      : OFFICIAL_POL_ADDRESS;

    const minCents = input.method === 'USDT-BEP20' ? settings.minRechargeBep20Cents : minPol;
    const maxCents = input.method === 'USDT-BEP20' ? settings.maxRechargeBep20Cents : maxPol;
    if (amountCents < minCents || amountCents > maxCents) {
      throw new HttpError(
        400,
        'AMOUNT_OUT_OF_RANGE',
        `Amount must be between USDT ${formatCents(minCents)} and USDT ${formatCents(maxCents)}.`
      );
    }

    const walletAddressShown = input.method === 'USDT-BEP20' ? settings.bep20Address : polAddr;
    const requestId = newId('rch');
    const notifId = newId('ntf');

    try {
      await fsCommit(caller.token, [
        buildWrite(
          'kb_unique_tx_hashes',
          input.txHash,
          { sourceType: 'recharge', sourceId: requestId, network: input.method, createdBy: caller.uid },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
        buildWrite(
          'kb_unique_proof_hashes',
          input.proofSha256,
          { sourceType: 'recharge', sourceId: requestId, userId: caller.uid },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
        buildWrite(
          'kb_recharge_requests',
          requestId,
          {
            userId: caller.uid,
            userCode: userDoc.data.userCode,
            userName: userDoc.data.name,
            userPhone: userDoc.data.phone,
            amountCents,
            amountSentCents,
            method: input.method,
            walletAddressShown,
            txHash: input.txHash,
            proofImageUrl: input.proofImageUrl,
            proofSha256: input.proofSha256,
            status: 'pending',
            adminId: null,
            adminNote: null,
            reviewedAt: null,
          },
          { exists: false, serverTimeFields: ['createdAt', 'updatedAt'] }
        ),
        buildWrite(
          'kb_notifications',
          notifId,
          {
            audience: 'admins',
            targetUserId: null,
            senderUserId: caller.uid,
            type: 'recharge_request',
            title: `New Recharge: USDT ${formatCents(amountCents)}`,
            titlePt: `Novo Carregamento: USDT ${formatCents(amountCents)}`,
            message: `${userDoc.data.userCode} (${userDoc.data.name}) submitted ${input.method} recharge awaiting review.`,
            messagePt: `${userDoc.data.userCode} (${userDoc.data.name}) submeteu carregamento ${input.method} para revisão.`,
            data: {
              requestId,
              userId: caller.uid,
              userCode: userDoc.data.userCode,
              amountCents,
              amountSentCents,
              method: input.method,
            },
            isRead: false,
          },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
      ]);
    } catch (err) {
      if (err instanceof HttpError && err.message.includes('kb_unique_tx_hashes')) {
        throw new HttpError(409, 'DUPLICATE_TX_HASH', 'This Transaction ID has already been submitted.');
      }
      if (err instanceof HttpError && err.message.includes('kb_unique_proof_hashes')) {
        throw new HttpError(409, 'DUPLICATE_PROOF', 'This payment screenshot has already been used.');
      }
      throw err;
    }

    res.json({ ok: true, id: requestId, status: 'pending' });
  })
);

// Submit withdrawal request (freeze balance + verify bcrypt fund password + notify ALL admins)
app.post(
  '/api/withdrawals/submit',
  requireAuth,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    enforceRateLimit(caller.uid, 'withdrawal', RATE_LIMIT_MAX_PER_HOUR);
    const input = z
      .object({
        amount: z.union([z.string(), z.number()]),
        fundPassword: pinSchema,
      })
      .parse(req.body);

    const amountCents = parseUsdtToCents(input.amount);
    const [userDoc, walletDoc, settings] = await Promise.all([
      fsGet<{
        userCode: string;
        name: string;
        phone: string;
        status: string;
        savedWithdrawNetwork?: 'BEP20' | 'POL' | 'TRC20' | null;
        savedWithdrawAddress?: string | null;
      }>(caller.token, 'kb_users', caller.uid),
      fsGet<{ balanceCents: number; frozenCents: number }>(caller.token, 'kb_wallets', caller.uid),
      loadSettings(caller.token),
    ]);

    if (!userDoc || userDoc.data.status !== 'active') {
      throw new HttpError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
    }
    if (!userDoc.data.savedWithdrawNetwork || !userDoc.data.savedWithdrawAddress) {
      throw new HttpError(400, 'NO_WITHDRAW_ADDRESS', 'Please save a USDT withdrawal address first.');
    }
    if (userDoc.data.savedWithdrawNetwork !== 'BEP20' && userDoc.data.savedWithdrawNetwork !== 'POL') {
      throw new HttpError(
        400,
        'NETWORK_RETIRED',
        'TRC-20 was replaced by POL (Polygon). Please update your saved USDT withdrawal address to BEP20 or POL.'
      );
    }
    if (amountCents < settings.minWithdrawalCents || amountCents > settings.maxWithdrawalCents) {
      throw new HttpError(
        400,
        'AMOUNT_OUT_OF_RANGE',
        `Withdrawal must be between USDT ${formatCents(settings.minWithdrawalCents)} and USDT ${formatCents(settings.maxWithdrawalCents)}.`
      );
    }

    const pwCheck = await verifyFundPasswordOrLock(caller.token, caller.uid, input.fundPassword);
    if (pwCheck.ok === false) {
      if (pwCheck.lockedMinutes) {
        throw new HttpError(
          423,
          'FUND_PASSWORD_LOCKED',
          `Fund password locked after 5 wrong tries. Wait ${pwCheck.lockedMinutes} min.`
        );
      }
      throw new HttpError(
        403,
        'INVALID_FUND_PASSWORD',
        `Wrong fund password. ${pwCheck.remaining} attempt(s) left before 15-min lock.`
      );
    }

    const balanceBefore = Number(walletDoc?.data.balanceCents ?? 0);
    const frozenBefore = Number(walletDoc?.data.frozenCents ?? 0);
    if (balanceBefore < amountCents) {
      throw new HttpError(400, 'INSUFFICIENT_BALANCE', 'Insufficient withdrawable balance.');
    }

    const feeCents = Math.round((amountCents * settings.withdrawalFeeBps) / 10000);
    const finalAmountCents = amountCents - feeCents;
    if (finalAmountCents <= 0) {
      throw new HttpError(400, 'AMOUNT_TOO_SMALL', 'Amount after fee must be positive.');
    }

    const method = userDoc.data.savedWithdrawNetwork === 'POL' ? 'USDT-POL' : 'USDT-BEP20';
    const requestId = newId('wdr');
    const freezeTxId = newId('txf');
    const notifId = newId('ntf');
    const nowIso = new Date().toISOString();

    await fsCommit(caller.token, [
      buildWrite(
        'kb_wallets',
        caller.uid,
        {
          balanceCents: balanceBefore - amountCents,
          frozenCents: frozenBefore + amountCents,
          lastWithdrawalId: requestId,
        },
        {
          updateTime: walletDoc?.updateTime,
          updateMask: ['balanceCents', 'frozenCents', 'lastWithdrawalId'],
          serverTimeFields: ['updatedAt'],
        }
      ),
      buildWrite(
        'kb_transactions',
        freezeTxId,
        {
          userId: caller.uid,
          userCode: userDoc.data.userCode,
          type: 'withdrawal_freeze',
          account: 'withdrawable',
          amountCents: -amountCents,
          balanceBeforeCents: balanceBefore,
          balanceAfterCents: balanceBefore - amountCents,
          referenceId: requestId,
          adminId: null,
          reason: `Frozen for ${method} withdrawal ${requestId}`,
        },
        { exists: false, serverTimeFields: ['createdAt'] }
      ),
      buildWrite(
        'kb_withdrawal_requests',
        requestId,
        {
          userId: caller.uid,
          userCode: userDoc.data.userCode,
          userName: userDoc.data.name,
          userPhone: userDoc.data.phone,
          amountCents,
          feeCents,
          finalAmountCents,
          method,
          withdrawalAddress: userDoc.data.savedWithdrawAddress,
          fundPasswordVerified: true,
          freezeTxId,
          status: 'pending',
          adminId: null,
          adminTxHash: null,
          adminProofUrl: null,
          adminProofSha256: null,
          adminNote: null,
          reviewedAt: null,
        },
        { exists: false, serverTimeFields: ['createdAt', 'updatedAt'] }
      ),
      buildWrite(
        'kb_notifications',
        notifId,
        {
          audience: 'admins',
          targetUserId: null,
          senderUserId: caller.uid,
          type: 'withdrawal_request',
          title: `Withdrawal Request: USDT ${formatCents(finalAmountCents)}`,
          titlePt: `Pedido de Levantamento: USDT ${formatCents(finalAmountCents)}`,
          message: `ID: ${userDoc.data.userCode} | ${userDoc.data.name} | ${userDoc.data.phone} | ${method} | ${userDoc.data.savedWithdrawAddress} | Amount: ${formatCents(amountCents)} | Fee: ${formatCents(feeCents)} | Final: ${formatCents(finalAmountCents)}`,
          messagePt: `ID: ${userDoc.data.userCode} | ${userDoc.data.name} | ${userDoc.data.phone} | ${method} | ${userDoc.data.savedWithdrawAddress} | Valor: ${formatCents(amountCents)} | Taxa: ${formatCents(feeCents)} | Final: ${formatCents(finalAmountCents)}`,
          data: {
            requestId,
            userId: caller.uid,
            userCode: userDoc.data.userCode,
            name: userDoc.data.name,
            phone: userDoc.data.phone,
            fullAddress: userDoc.data.savedWithdrawAddress,
            network: method,
            amountCents,
            feeCents,
            finalAmountCents,
            createdAtIso: nowIso,
          },
          isRead: false,
        },
        { exists: false, serverTimeFields: ['createdAt'] }
      ),
    ]);

    res.json({ ok: true, id: requestId, status: 'pending', feeCents, finalAmountCents });
  })
);

function diagnoseVipDenialServer(params: {
  callerEmailVerified: boolean;
  toPlan: string;
  userRaw: Record<string, FsValue>;
  userData: { status?: string; currentPlan?: string; userCode?: string; internStartedAt?: string | null; internExpiresAt?: string | null };
  walletRaw: Record<string, FsValue>;
  walletData: { balanceCents?: number; rechargeBalanceCents?: number; vipActivatedDepositCents?: number; lastVipTxId?: string | null };
  planRaw: Record<string, FsValue>;
  planData: { isActive?: boolean; depositCents?: number | null };
  isIntern: boolean;
  oldBal: number;
  oldRech: number;
  depositCents: number;
  oldPlanPaid: boolean;
}): string {
  if (!params.callerEmailVerified) return 'E-API-UNVER';
  if (params.userData.status !== 'active') return 'E-API-USTAT';
  const uCode = String(params.userData.userCode ?? '');
  if (!/^KB ?[0-9]{6}$/.test(uCode)) return 'E-API-UCODE';
  if (params.planData.isActive !== true) return 'E-API-PINACT';
  if (params.isIntern) {
    if (params.userData.internStartedAt || params.userData.internExpiresAt) return 'E-API-IUSED';
    return 'E-API-IPERM';
  }
  const depVal = params.planRaw.depositCents;
  if (!depVal || !('integerValue' in depVal)) return 'E-API-PTYPE';
  const balVal = params.walletRaw.balanceCents;
  if (!balVal || !('integerValue' in balVal)) return 'E-API-WBALT';
  if (params.walletRaw.rechargeBalanceCents && !('integerValue' in params.walletRaw.rechargeBalanceCents) && !('nullValue' in params.walletRaw.rechargeBalanceCents)) {
    return 'E-API-WRECT';
  }
  if (params.walletRaw.vipActivatedDepositCents && !('integerValue' in params.walletRaw.vipActivatedDepositCents) && !('nullValue' in params.walletRaw.vipActivatedDepositCents)) {
    return 'E-API-WVIPT';
  }
  if (params.oldBal + params.oldRech < params.depositCents) return 'E-API-WLOW';
  if (params.userData.currentPlan === params.toPlan) return 'E-API-SAME';
  if (params.oldPlanPaid) return 'E-API-PPAID';
  if (isInternActiveNow(params.userData)) return 'E-API-IACT';
  return 'E-API-PERM';
}

// Self-service VIP activation: free Intern (once, 90d) or paid VIP0-VIP5
app.post(
  '/api/plans/activate',
  requireAuth,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    enforceRateLimit(caller.uid, 'plan_activate', 15);
    const { toPlan } = z.object({ toPlan: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/) }).parse(req.body);
    if (toPlan === 'NONE') {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid plan code.');
    }

    const readDoc = async <T,>(col: string, id: string, tag: string) => {
      try {
        return await fsGet<T>(caller.token, col, id);
      } catch (err) {
        if (err instanceof HttpError && err.code === 'PERMISSION_DENIED') {
          console.error('[VIP_DENIED_READ]', { tag, plan: toPlan });
          throw new HttpError(403, 'VIP_ACTIVATION_DENIED', `Permission denied [${tag}].`);
        }
        throw err;
      }
    };

    const [userDoc, walletDoc, targetPlanDoc] = await Promise.all([
      readDoc<{
        userCode: string;
        name: string;
        currentPlan: string;
        internStartedAt?: string | null;
        internExpiresAt?: string | null;
        status: string;
        invitedBy?: string | null;
      }>('kb_users', caller.uid, 'E-API-RDU'),
      readDoc<{
        balanceCents: number;
        rechargeBalanceCents?: number;
        vipActivatedDepositCents?: number;
        lastVipTxId?: string | null;
      }>('kb_wallets', caller.uid, 'E-API-RDW'),
      fsGet<{ code: string; isActive?: boolean; depositCents?: number | null; sortOrder: number }>(
        caller.token,
        'kb_plans',
        toPlan
      ).catch(() => null),
    ]);
    if (!userDoc || userDoc.data.status !== 'active') {
      throw new HttpError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
    }
    if (!walletDoc) {
      throw new HttpError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
    }
    if (!targetPlanDoc || !targetPlanDoc.data.isActive) {
      throw new HttpError(404, 'PLAN_NOT_FOUND', 'VIP package not found or inactive.');
    }

    const oldPlanCode = userDoc.data.currentPlan || 'NONE';
    const oldBal = Math.max(0, Math.round(Number(walletDoc.data.balanceCents ?? 0)));
    const oldRech = Math.max(0, Math.round(Number(walletDoc.data.rechargeBalanceCents ?? 0)));
    const isLegacyOld = (LEGACY_PLAN_CODES as readonly string[]).includes(oldPlanCode);

    const runBestEffortPostSync = async (nextPlan: string, notifId: string, notifFields: Record<string, unknown>) => {
      try {
        await fsCommit(caller.token, [
          buildWrite('kb_notifications', notifId, notifFields, {
            exists: false,
            serverTimeFields: ['createdAt'],
          }),
        ]);
      } catch (postErr) {
        const msg = postErr instanceof Error ? postErr.message.slice(0, 120) : 'unknown';
        console.warn('[VIP_POST_NOTIF_SKIP]', { plan: nextPlan, msg });
      }
      if (userDoc.data.invitedBy) {
        try {
          const invDoc = await fsGet(caller.token, 'kb_invitations', caller.uid).catch(() => null);
          if (invDoc) {
            await fsCommit(caller.token, [
              buildWrite(
                'kb_invitations',
                caller.uid,
                { invitedPlan: nextPlan },
                { updateMask: ['invitedPlan'], serverTimeFields: ['updatedAt'] }
              ),
            ]);
          }
        } catch (postErr) {
          const msg = postErr instanceof Error ? postErr.message.slice(0, 120) : 'unknown';
          console.warn('[VIP_POST_INV_SKIP]', { plan: nextPlan, msg });
        }
      }
    };

    if (toPlan === 'INTERN') {
      if (userDoc.data.internStartedAt || userDoc.data.internExpiresAt) {
        throw new HttpError(400, 'INTERN_ALREADY_USED', 'You have already activated the 90-day Intern VIP once.');
      }
      const allowedStart = new Set<string>(['NONE', 'INTERN', ...LEGACY_PLAN_CODES]);
      if (!allowedStart.has(oldPlanCode)) {
        throw new HttpError(
          400,
          'ALREADY_HAS_ACTIVE_VIP',
          `You already have an active VIP (${oldPlanCode}). Only one VIP can be active at a time.`
        );
      }
      const expiresIso = new Date(Date.now() + INTERN_DURATION_DAYS * 86_400_000).toISOString();
      try {
        await fsCommit(caller.token, [
          buildWrite(
            'kb_users',
            caller.uid,
            { currentPlan: 'INTERN', internExpiresAt: new RawTimestamp(expiresIso) },
            {
              updateTime: userDoc.updateTime,
              updateMask: ['currentPlan', 'internExpiresAt'],
              serverTimeFields: ['planEffectiveDate', 'internStartedAt', 'updatedAt'],
            }
          ),
        ]);
      } catch (err) {
        if (err instanceof HttpError && err.code === 'PERMISSION_DENIED') {
          const tag = diagnoseVipDenialServer({
            callerEmailVerified: caller.emailVerified,
            toPlan,
            userRaw: userDoc.rawFields,
            userData: userDoc.data,
            walletRaw: walletDoc.rawFields,
            walletData: walletDoc.data,
            planRaw: targetPlanDoc.rawFields,
            planData: targetPlanDoc.data,
            isIntern: true,
            oldBal,
            oldRech,
            depositCents: 0,
            oldPlanPaid: false,
          });
          console.error('[VIP_DENIED]', { tag, plan: toPlan, from: oldPlanCode, msg: err.message });
          throw new HttpError(
            403,
            'VIP_ACTIVATION_DENIED',
            `Could not activate Intern VIP [${tag}].`
          );
        }
        throw err;
      }

      await runBestEffortPostSync('INTERN', `ntf_intern_${caller.uid}`, {
        audience: 'admins',
        targetUserId: null,
        senderUserId: caller.uid,
        type: 'vip_activated',
        title: `Intern VIP Activated: ${userDoc.data.userCode}`,
        titlePt: `VIP Interno Ativado: ${userDoc.data.userCode}`,
        message: `${userDoc.data.name} activated Intern VIP (free, valid ${INTERN_DURATION_DAYS} days).`,
        messagePt: `${userDoc.data.name} ativou o VIP Interno (gratuito, válido ${INTERN_DURATION_DAYS} dias).`,
        data: {
          requestId: caller.uid,
          userId: caller.uid,
          userCode: userDoc.data.userCode,
          fromPlan: oldPlanCode,
          toPlan: 'INTERN',
          depositCents: 0,
          durationDays: INTERN_DURATION_DAYS,
        },
        isRead: false,
      });

      res.json({ ok: true, plan: 'INTERN', balanceCents: oldBal, lockedVipCents: 0, deductedCents: 0 });
      return;
    }

    if (!isPaidVipPlanData(targetPlanDoc.data)) {
      throw new HttpError(400, 'INVALID_VIP_PLAN', 'This level cannot be activated as a paid VIP.');
    }
    if (oldPlanCode === toPlan) {
      throw new HttpError(400, 'ALREADY_ON_PLAN', 'You already have this VIP package active.');
    }
    if (isInternActiveNow(userDoc.data)) {
      throw new HttpError(
        400,
        'ALREADY_HAS_ACTIVE_VIP',
        'You already have an active Intern VIP. Only one VIP can be active at a time.'
      );
    }
    const oldPlanDoc =
      oldPlanCode && oldPlanCode !== 'NONE' && oldPlanCode !== 'INTERN' && !isLegacyOld
        ? await fsGet<{ isActive?: boolean; depositCents?: number | null; sortOrder: number }>(
            caller.token,
            'kb_plans',
            oldPlanCode
          ).catch(() => null)
        : null;
    const oldPlanPaid = Boolean(oldPlanDoc && isPaidVipPlanData(oldPlanDoc.data));
    if (oldPlanPaid) {
      throw new HttpError(
        400,
        'ALREADY_HAS_ACTIVE_VIP',
        `You already have an active VIP (${oldPlanCode}). Only one VIP can be active at a time.`
      );
    }

    const depositCents = Math.round(Number(targetPlanDoc.data.depositCents));
    const oldVipDeposit = Math.max(0, Math.round(Number(walletDoc.data.vipActivatedDepositCents ?? 0)));
    const totalAvailable = oldBal + oldRech;
    if (totalAvailable < depositCents) {
      throw new HttpError(
        400,
        'INSUFFICIENT_BALANCE',
        `Insufficient balance. Required: USDT ${formatCents(depositCents)}, available: USDT ${formatCents(totalAvailable)}.`
      );
    }
    const fromRech = Math.min(oldRech, depositCents);
    const fromBal = depositCents - fromRech;
    const newRech = oldRech - fromRech;
    const newBal = oldBal - fromBal;
    const newVipDeposit = oldVipDeposit + depositCents;
    const totalAfter = newBal + newRech;
    const txId = newId('txv');
    const sourceAccount = fromBal > 0 ? 'withdrawable' : 'recharge';

    try {
      await fsCommit(caller.token, [
        buildWrite(
          'kb_wallets',
          caller.uid,
          {
            balanceCents: newBal,
            rechargeBalanceCents: newRech,
            vipActivatedDepositCents: newVipDeposit,
            lastVipTxId: txId,
          },
          {
            updateTime: walletDoc.updateTime,
            updateMask: ['balanceCents', 'rechargeBalanceCents', 'vipActivatedDepositCents', 'lastVipTxId'],
            serverTimeFields: ['updatedAt'],
          }
        ),
        buildWrite(
          'kb_users',
          caller.uid,
          { currentPlan: toPlan },
          { updateTime: userDoc.updateTime, updateMask: ['currentPlan'], serverTimeFields: ['planEffectiveDate', 'updatedAt'] }
        ),
        buildWrite(
          'kb_transactions',
          txId,
          {
            userId: caller.uid,
            userCode: userDoc.data.userCode,
            type: 'vip_activation',
            account: sourceAccount,
            amountCents: -depositCents,
            balanceBeforeCents: totalAvailable,
            balanceAfterCents: totalAfter,
            referenceId: toPlan,
            adminId: null,
            reason: `Activated ${toPlan} VIP — USDT ${formatCents(depositCents)} locked as Work Security Deposit`,
          },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
      ]);
    } catch (err) {
      if (err instanceof HttpError && err.code === 'PERMISSION_DENIED') {
        const tag = diagnoseVipDenialServer({
          callerEmailVerified: caller.emailVerified,
          toPlan,
          userRaw: userDoc.rawFields,
          userData: userDoc.data,
          walletRaw: walletDoc.rawFields,
          walletData: walletDoc.data,
          planRaw: targetPlanDoc.rawFields,
          planData: targetPlanDoc.data,
          isIntern: false,
          oldBal,
          oldRech,
          depositCents,
          oldPlanPaid,
        });
        console.error('[VIP_DENIED]', { tag, plan: toPlan, from: oldPlanCode, msg: err.message });
        throw new HttpError(
          403,
          'VIP_ACTIVATION_DENIED',
          `Could not activate VIP [${tag}].`
        );
      }
      throw err;
    }

    await runBestEffortPostSync(toPlan, `ntf_vip_${txId}`, {
      audience: 'admins',
      targetUserId: null,
      senderUserId: caller.uid,
      type: 'vip_activated',
      title: `VIP Activated: ${userDoc.data.userCode} → ${toPlan}`,
      titlePt: `VIP Ativado: ${userDoc.data.userCode} → ${toPlan}`,
      message: `${userDoc.data.name} activated ${toPlan} (USDT ${formatCents(depositCents)} locked as VIP security deposit).`,
      messagePt: `${userDoc.data.name} ativou o ${toPlan} (USDT ${formatCents(depositCents)} retido como depósito de segurança VIP).`,
      data: {
        requestId: txId,
        userId: caller.uid,
        userCode: userDoc.data.userCode,
        fromPlan: oldPlanCode,
        toPlan,
        depositCents,
      },
      isRead: false,
    });

    res.json({ ok: true, plan: toPlan, balanceCents: newBal, lockedVipCents: newVipDeposit, deductedCents: depositCents });
  })
);

// Release matured 90-day Intern VIP locked earnings to withdrawable balance
app.post(
  '/api/wallet/unlock-intern',
  requireAuth,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    enforceRateLimit(caller.uid, 'intern_unlock', 10);
    const [userDoc, walletDoc] = await Promise.all([
      fsGet<{
        userCode: string;
        status: string;
        internStartedAt?: string | null;
        internExpiresAt?: string | null;
      }>(caller.token, 'kb_users', caller.uid),
      fsGet<{ balanceCents: number; internLockedCents?: number }>(caller.token, 'kb_wallets', caller.uid),
    ]);
    if (!userDoc || userDoc.data.status !== 'active') {
      throw new HttpError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
    }
    if (!walletDoc) {
      throw new HttpError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
    }
    if (!hasInternMatured(userDoc.data)) {
      throw new HttpError(400, 'INTERN_NOT_MATURED', `Intern VIP earnings can only be released after ${INTERN_DURATION_DAYS} days.`);
    }
    const locked = Number(walletDoc.data.internLockedCents ?? 0);
    if (locked <= 0) {
      throw new HttpError(400, 'NOTHING_TO_UNLOCK', 'No locked Intern VIP balance available to release.');
    }
    const before = Number(walletDoc.data.balanceCents ?? 0);
    const after = before + locked;
    const txId = newId('txu');

    await fsCommit(caller.token, [
      buildWrite(
        'kb_wallets',
        caller.uid,
        { balanceCents: after, internLockedCents: 0, lastInternUnlockTxId: txId },
        {
          updateTime: walletDoc.updateTime,
          updateMask: ['balanceCents', 'internLockedCents', 'lastInternUnlockTxId'],
          serverTimeFields: ['updatedAt'],
        }
      ),
      buildWrite(
        'kb_transactions',
        txId,
        {
          userId: caller.uid,
          userCode: userDoc.data.userCode,
          type: 'intern_unlock',
          account: 'withdrawable',
          amountCents: locked,
          balanceBeforeCents: before,
          balanceAfterCents: after,
          referenceId: 'INTERN',
          adminId: null,
          reason: `Released ${INTERN_DURATION_DAYS}-day Intern VIP earnings to Withdrawable Balance`,
        },
        { exists: false, serverTimeFields: ['createdAt'] }
      ),
    ]);
    res.json({ ok: true, unlockedCents: locked, balanceCents: after });
  })
);

// Request plan promotion (legacy admin review route)
app.post(
  '/api/plans/request',
  requireAuth,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    enforceRateLimit(caller.uid, 'plan_request', RATE_LIMIT_MAX_PER_HOUR);
    const { toPlan } = z.object({ toPlan: z.string().regex(/^[A-Z0-9]{2,8}$/) }).parse(req.body);

    const [userDoc, planDoc] = await Promise.all([
      fsGet<{
        userCode: string;
        name: string;
        currentPlan: string;
        completedTasksCount: number;
        status: string;
        internStartedAt?: string | null;
        internExpiresAt?: string | null;
      }>(caller.token, 'kb_users', caller.uid),
      fsGet<{ code: string; requiredCompletedTasks: number; isActive: boolean }>(caller.token, 'kb_plans', toPlan),
    ]);
    if (!userDoc || userDoc.data.status !== 'active') {
      throw new HttpError(403, 'ACCOUNT_BLOCKED', 'Account is not active.');
    }
    if (!planDoc || !planDoc.data.isActive) {
      throw new HttpError(404, 'PLAN_NOT_FOUND', 'Plan not found.');
    }
    if (userDoc.data.currentPlan === toPlan) {
      throw new HttpError(400, 'ALREADY_ON_PLAN', 'You are already on this plan.');
    }
    if (isInternActiveNow(userDoc.data)) {
      throw new HttpError(400, 'ALREADY_HAS_ACTIVE_VIP', 'Only one VIP can be active at a time.');
    }
    const curCode = userDoc.data.currentPlan;
    if (curCode && curCode !== 'NONE' && curCode !== 'INTERN') {
      const curPlanDoc = await fsGet<{ isActive?: boolean; depositCents?: number | null }>(
        caller.token,
        'kb_plans',
        curCode
      ).catch(() => null);
      if (isPaidVipPlanData(curPlanDoc?.data)) {
        throw new HttpError(400, 'ALREADY_HAS_ACTIVE_VIP', 'Only one VIP can be active at a time.');
      }
    }
    if (Number(userDoc.data.completedTasksCount) < Number(planDoc.data.requiredCompletedTasks)) {
      throw new HttpError(
        400,
        'NOT_ENOUGH_TASKS',
        `Complete ${planDoc.data.requiredCompletedTasks} approved tasks first (${userDoc.data.completedTasksCount}/${planDoc.data.requiredCompletedTasks}).`
      );
    }

    const reqId = newId('pln');
    const notifId = newId('ntf');
    await fsCommit(caller.token, [
      buildWrite(
        'kb_plan_requests',
        reqId,
        {
          userId: caller.uid,
          userCode: userDoc.data.userCode,
          userName: userDoc.data.name,
          fromPlan: userDoc.data.currentPlan,
          toPlan,
          completedTasksCount: Number(userDoc.data.completedTasksCount),
          status: 'pending',
          adminId: null,
          adminNote: null,
        },
        { exists: false, serverTimeFields: ['createdAt', 'updatedAt'] }
      ),
      buildWrite(
        'kb_notifications',
        notifId,
        {
          audience: 'admins',
          targetUserId: null,
          senderUserId: caller.uid,
          type: 'plan_request',
          title: `Plan Upgrade Request: ${userDoc.data.userCode} → ${toPlan}`,
          titlePt: `Pedido de Subida de Plano: ${userDoc.data.userCode} → ${toPlan}`,
          message: `${userDoc.data.name} reached ${userDoc.data.completedTasksCount} completed tasks and requested ${toPlan}.`,
          messagePt: `${userDoc.data.name} atingiu ${userDoc.data.completedTasksCount} tarefas concluídas e pediu o plano ${toPlan}.`,
          data: { requestId: reqId, userId: caller.uid, userCode: userDoc.data.userCode, toPlan },
          isRead: false,
        },
        { exists: false, serverTimeFields: ['createdAt'] }
      ),
    ]);
    res.json({ ok: true, id: reqId });
  })
);

// ---------------------------------------------------------------------------
// ADMIN ENDPOINTS (role admin only, server-logged IP, single-admin audited mode; self-block forbidden)
// ---------------------------------------------------------------------------
function makeAdminLogWrite(
  caller: VerifiedCaller,
  req: Request,
  action: string,
  reason: string,
  targetUserId?: string | null,
  targetUserCode?: string | null,
  oldValue?: unknown,
  newValue?: unknown
): Record<string, unknown> {
  return buildWrite(
    'kb_admin_logs',
    newId('log'),
    {
      adminId: caller.uid,
      adminEmail: caller.email.toLowerCase(),
      action,
      targetUserId: targetUserId ?? null,
      targetUserCode: targetUserCode ?? null,
      oldValue: oldValue !== undefined && oldValue !== null ? String(oldValue).slice(0, 2000) : null,
      newValue: newValue !== undefined && newValue !== null ? String(newValue).slice(0, 2000) : null,
      reason: reason.slice(0, 500),
      ip: getClientIp(req),
    },
    { exists: false, serverTimeFields: ['createdAt'] }
  );
}

app.get(
  '/api/admin/action-passcode/status',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const envConfigured = Boolean((process.env.ADMIN_ACTION_PASSCODE ?? '').trim());
    const doc = await fsGet<{ actionPasscodeHash?: string }>(caller.token, 'kb_admin_secrets', caller.uid);
    res.json({ configured: envConfigured || Boolean(doc?.data.actionPasscodeHash), envConfigured });
  })
);

app.post(
  '/api/admin/action-passcode/set',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    enforceRateLimit(caller.uid, 'admin_passcode', 10);
    const input = z
      .object({
        currentPasscode: z.string().optional().default(''),
        newPasscode: z.string().min(6, 'Passcode must be at least 6 characters.').max(100),
      })
      .parse(req.body);
    const existing = await fsGet<{ actionPasscodeHash?: string }>(caller.token, 'kb_admin_secrets', caller.uid);
    if (existing?.data.actionPasscodeHash) {
      const ok = await bcrypt.compare(input.currentPasscode, existing.data.actionPasscodeHash);
      if (!ok) {
        throw new HttpError(403, 'INVALID_PASSWORD', 'Current admin passcode is incorrect.');
      }
    }
    const hash = await bcrypt.hash(input.newPasscode, 10);
    await fsCommit(caller.token, [
      buildWrite(
        'kb_admin_secrets',
        caller.uid,
        { uid: caller.uid, actionPasscodeHash: hash },
        { serverTimeFields: ['updatedAt'] }
      ),
    ]);
    res.json({ ok: true });
  })
);

app.post(
  '/api/admin/recharges/check-duplicates',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const input = z
      .object({
        txHash: z.string().min(1),
        proofSha256: z.string().min(1),
        excludeRequestId: z.string().optional().default(''),
      })
      .parse(req.body);
    const [txMatches, proofMatches, taskProofMatches] = await Promise.all([
      fsQueryEq(caller.token, 'kb_recharge_requests', 'txHash', input.txHash.toLowerCase(), 10),
      fsQueryEq(caller.token, 'kb_recharge_requests', 'proofSha256', input.proofSha256.toLowerCase(), 10),
      fsQueryEq(caller.token, 'kb_task_submissions', 'proofSha256', input.proofSha256.toLowerCase(), 10),
    ]);
    const otherTx = txMatches.filter((m) => m.id !== input.excludeRequestId).length;
    const otherProof =
      proofMatches.filter((m) => m.id !== input.excludeRequestId).length + taskProofMatches.length;
    res.json({ txHashDuplicate: otherTx > 0, txHashMatches: otherTx, proofDuplicate: otherProof > 0, proofMatches: otherProof });
  })
);

app.post(
  '/api/admin/recharges/review',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const input = z
      .object({
        requestId: z.string().min(1),
        decision: z.enum(['approve', 'reject']),
        note: z.string().trim().max(500).optional().default(''),
      })
      .parse(req.body);

    if (input.decision === 'reject' && input.note.length < 3) {
      throw new HttpError(400, 'REASON_REQUIRED', 'Please provide a rejection reason (min 3 characters).');
    }

    const rDoc = await fsGet<{
      userId: string;
      userCode: string;
      userName: string;
      amountCents: number;
      method: string;
      status: string;
    }>(caller.token, 'kb_recharge_requests', input.requestId);
    if (!rDoc) throw new HttpError(404, 'NOT_FOUND', 'Recharge request not found.');
    if (rDoc.data.status !== 'pending') {
      throw new HttpError(409, 'ALREADY_REVIEWED', 'This recharge request has already been processed.');
    }

    const writes: Record<string, unknown>[] = [];
    if (input.decision === 'reject') {
      writes.push(
        buildWrite(
          'kb_recharge_requests',
          input.requestId,
          { status: 'rejected', adminId: caller.uid, adminNote: input.note },
          {
            updateTime: rDoc.updateTime,
            updateMask: ['status', 'adminId', 'adminNote'],
            serverTimeFields: ['reviewedAt', 'updatedAt'],
          }
        ),
        buildWrite(
          'kb_notifications',
          newId('ntf'),
          {
            audience: 'user',
            targetUserId: rDoc.data.userId,
            senderUserId: caller.uid,
            type: 'recharge_rejected',
            title: 'Recharge Rejected',
            titlePt: 'Carregamento Rejeitado',
            message: `Your USDT ${formatCents(rDoc.data.amountCents)} recharge was rejected. Reason: ${input.note}`,
            messagePt: `O seu carregamento de USDT ${formatCents(rDoc.data.amountCents)} foi rejeitado. Motivo: ${input.note}`,
            data: { requestId: input.requestId },
            isRead: false,
          },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
        makeAdminLogWrite(
          caller,
          req,
          'recharge_reject',
          input.note,
          rDoc.data.userId,
          rDoc.data.userCode,
          `pending USDT ${formatCents(rDoc.data.amountCents)}`,
          'rejected'
        )
      );
      await fsCommit(caller.token, writes);
      res.json({ ok: true, status: 'rejected' });
      return;
    }

    const [walletDoc, invDoc] = await Promise.all([
      fsGet<{ balanceCents: number; rechargeBalanceCents?: number; totalRechargeCents: number }>(
        caller.token,
        'kb_wallets',
        rDoc.data.userId
      ),
      fsGet<{
        inviterId: string;
        totalRechargeCents: number;
        rechargeCount: number;
        firstChargeDone: boolean;
        rewardCents: number;
        rewardStatus: string;
      }>(caller.token, 'kb_invitations', rDoc.data.userId),
    ]);
    if (!walletDoc) throw new HttpError(404, 'WALLET_NOT_FOUND', 'Target user wallet not found.');

    const amt = Number(rDoc.data.amountCents);
    const before = Number(walletDoc.data.balanceCents ?? 0);
    const after = before + amt;
    const reason = input.note || `Approved ${rDoc.data.method} recharge ${input.requestId}`;

    writes.push(
      buildWrite(
        'kb_recharge_requests',
        input.requestId,
        { status: 'approved', adminId: caller.uid, adminNote: input.note || 'Approved' },
        {
          updateTime: rDoc.updateTime,
          updateMask: ['status', 'adminId', 'adminNote'],
          serverTimeFields: ['reviewedAt', 'updatedAt'],
        }
      ),
      buildWrite(
        'kb_wallets',
        rDoc.data.userId,
        {
          balanceCents: after,
          totalRechargeCents: Number(walletDoc.data.totalRechargeCents) + amt,
        },
        {
          updateTime: walletDoc.updateTime,
          updateMask: ['balanceCents', 'totalRechargeCents'],
          serverTimeFields: ['updatedAt'],
        }
      ),
      buildWrite(
        'kb_transactions',
        newId('txr'),
        {
          userId: rDoc.data.userId,
          userCode: rDoc.data.userCode,
          type: 'recharge',
          account: 'withdrawable',
          amountCents: amt,
          balanceBeforeCents: before,
          balanceAfterCents: after,
          referenceId: input.requestId,
          adminId: caller.uid,
          reason,
        },
        { exists: false, serverTimeFields: ['createdAt'] }
      ),
      buildWrite(
        'kb_notifications',
        newId('ntf'),
        {
          audience: 'user',
          targetUserId: rDoc.data.userId,
          senderUserId: caller.uid,
          type: 'recharge_approved',
          title: `Deposit Approved: +USDT ${formatCents(amt)}`,
          titlePt: `Depósito Aprovado: +USDT ${formatCents(amt)}`,
          message: `USDT ${formatCents(amt)} credited to your Withdrawable Balance. You can withdraw it or activate a VIP manually in Plans.`,
          messagePt: `USDT ${formatCents(amt)} creditado no seu Saldo Disponível para Saque. Pode levantar ou ativar um VIP manualmente em Planos.`,
          data: { requestId: input.requestId },
          isRead: false,
        },
        { exists: false, serverTimeFields: ['createdAt'] }
      ),
      makeAdminLogWrite(
        caller,
        req,
        'recharge_approve',
        reason,
        rDoc.data.userId,
        rDoc.data.userCode,
        `withdrawableBalance USDT ${formatCents(before)}`,
        `withdrawableBalance USDT ${formatCents(after)}`
      )
    );

    if (invDoc) {
      const nextRech = Number(invDoc.data.totalRechargeCents) + amt;
      const nextCount = Number(invDoc.data.rechargeCount) + 1;
      let addedReward = 0;
      if (!invDoc.data.firstChargeDone && invDoc.data.inviterId !== caller.uid) {
        const [inviterUser, inviterWallet] = await Promise.all([
          fsGet<{ userCode: string; currentPlan: string }>(caller.token, 'kb_users', invDoc.data.inviterId),
          fsGet<{ balanceCents: number; totalIncomeCents: number; totalInvitationCents: number }>(
            caller.token,
            'kb_wallets',
            invDoc.data.inviterId
          ),
        ]);
        if (inviterUser && inviterWallet) {
          const invPlanCode = inviterUser.data.currentPlan || '';
          const plan =
            invPlanCode && invPlanCode !== 'NONE'
              ? await fsGet<{ inviteRatioL1Bps: number }>(caller.token, 'kb_plans', invPlanCode).catch(() => null)
              : null;
          const bps = Number(plan?.data.inviteRatioL1Bps ?? 500);
          addedReward = Math.round((amt * bps) / 10000);
          if (addedReward > 0) {
            const invBefore = Number(inviterWallet.data.balanceCents);
            writes.push(
              buildWrite(
                'kb_wallets',
                invDoc.data.inviterId,
                {
                  balanceCents: invBefore + addedReward,
                  totalIncomeCents: Number(inviterWallet.data.totalIncomeCents) + addedReward,
                  totalInvitationCents: Number(inviterWallet.data.totalInvitationCents) + addedReward,
                },
                {
                  updateTime: inviterWallet.updateTime,
                  updateMask: ['balanceCents', 'totalIncomeCents', 'totalInvitationCents'],
                  serverTimeFields: ['updatedAt'],
                }
              ),
              buildWrite(
                'kb_transactions',
                newId('txi'),
                {
                  userId: invDoc.data.inviterId,
                  userCode: inviterUser.data.userCode,
                  type: 'invitation',
                  account: 'withdrawable',
                  amountCents: addedReward,
                  balanceBeforeCents: invBefore,
                  balanceAfterCents: invBefore + addedReward,
                  referenceId: input.requestId,
                  adminId: caller.uid,
                  reason: `Level 1 invitation reward from ${rDoc.data.userCode}`,
                },
                { exists: false, serverTimeFields: ['createdAt'] }
              ),
              buildWrite(
                'kb_notifications',
                newId('ntf'),
                {
                  audience: 'user',
                  targetUserId: invDoc.data.inviterId,
                  senderUserId: caller.uid,
                  type: 'invitation_reward',
                  title: `Invitation Reward: +USDT ${formatCents(addedReward)}`,
                  titlePt: `Recompensa de Convite: +USDT ${formatCents(addedReward)}`,
                  message: `Earned from ${rDoc.data.userCode}'s first approved recharge.`,
                  messagePt: `Ganha no primeiro carregamento aprovado de ${rDoc.data.userCode}.`,
                  data: { requestId: input.requestId },
                  isRead: false,
                },
                { exists: false, serverTimeFields: ['createdAt'] }
              )
            );
          }
        }
      }
      writes.push(
        buildWrite(
          'kb_invitations',
          rDoc.data.userId,
          {
            totalRechargeCents: nextRech,
            rechargeCount: nextCount,
            firstChargeDone: true,
            rewardCents: Number(invDoc.data.rewardCents) + addedReward,
            rewardStatus: addedReward > 0 || invDoc.data.rewardStatus === 'paid' ? 'paid' : 'pending',
          },
          {
            updateTime: invDoc.updateTime,
            updateMask: ['totalRechargeCents', 'rechargeCount', 'firstChargeDone', 'rewardCents', 'rewardStatus'],
            serverTimeFields: ['updatedAt'],
          }
        )
      );
    }

    await fsCommit(caller.token, writes);
    res.json({ ok: true, status: 'approved' });
  })
);

app.post(
  '/api/admin/withdrawals/review',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const input = z
      .object({
        requestId: z.string().min(1),
        decision: z.enum(['sent', 'reject']),
        txHash: z.string().trim().optional().default(''),
        proofUrl: z.string().trim().optional().default(''),
        proofSha256: z.string().trim().optional().default(''),
        note: z.string().trim().max(500).optional().default(''),
      })
      .parse(req.body);

    const wDoc = await fsGet<{
      userId: string;
      userCode: string;
      amountCents: number;
      finalAmountCents: number;
      method: string;
      status: string;
    }>(caller.token, 'kb_withdrawal_requests', input.requestId);
    if (!wDoc) throw new HttpError(404, 'NOT_FOUND', 'Withdrawal request not found.');
    if (wDoc.data.status !== 'pending') {
      throw new HttpError(409, 'ALREADY_REVIEWED', 'Withdrawal already processed.');
    }

    const walletDoc = await fsGet<{ balanceCents: number; frozenCents: number; totalWithdrawalCents: number }>(
      caller.token,
      'kb_wallets',
      wDoc.data.userId
    );
    if (!walletDoc) throw new HttpError(404, 'WALLET_NOT_FOUND', 'User wallet not found.');

    const amt = Number(wDoc.data.amountCents);
    const bal = Number(walletDoc.data.balanceCents);
    const frozen = Number(walletDoc.data.frozenCents);

    if (input.decision === 'reject') {
      if (input.note.length < 3) {
        throw new HttpError(400, 'REASON_REQUIRED', 'Rejection reason is required (min 3 characters).');
      }
      await fsCommit(caller.token, [
        buildWrite(
          'kb_withdrawal_requests',
          input.requestId,
          { status: 'rejected', adminId: caller.uid, adminNote: input.note },
          {
            updateTime: wDoc.updateTime,
            updateMask: ['status', 'adminId', 'adminNote'],
            serverTimeFields: ['reviewedAt', 'updatedAt'],
          }
        ),
        buildWrite(
          'kb_wallets',
          wDoc.data.userId,
          {
            balanceCents: bal + amt,
            frozenCents: Math.max(0, frozen - amt),
          },
          {
            updateTime: walletDoc.updateTime,
            updateMask: ['balanceCents', 'frozenCents'],
            serverTimeFields: ['updatedAt'],
          }
        ),
        buildWrite(
          'kb_transactions',
          newId('txu'),
          {
            userId: wDoc.data.userId,
            userCode: wDoc.data.userCode,
            type: 'withdrawal_refund',
            account: 'withdrawable',
            amountCents: amt,
            balanceBeforeCents: bal,
            balanceAfterCents: bal + amt,
            referenceId: input.requestId,
            adminId: caller.uid,
            reason: `Refund for rejected withdrawal: ${input.note}`,
          },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
        buildWrite(
          'kb_notifications',
          newId('ntf'),
          {
            audience: 'user',
            targetUserId: wDoc.data.userId,
            senderUserId: caller.uid,
            type: 'withdrawal_rejected',
            title: 'Withdrawal Rejected & Refunded',
            titlePt: 'Levantamento Rejeitado e Reembolsado',
            message: `USDT ${formatCents(amt)} has been returned to your balance. Reason: ${input.note}`,
            messagePt: `USDT ${formatCents(amt)} foi devolvido ao seu saldo. Motivo: ${input.note}`,
            data: { requestId: input.requestId },
            isRead: false,
          },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
        makeAdminLogWrite(
          caller,
          req,
          'withdrawal_reject',
          input.note,
          wDoc.data.userId,
          wDoc.data.userCode,
          `frozen USDT ${formatCents(amt)}`,
          `refunded to balance`
        ),
      ]);
      res.json({ ok: true, status: 'rejected' });
      return;
    }

    const txHash = txIdSchema.parse(input.txHash);
    const proofUrl = uploadUrlSchema.parse(input.proofUrl);
    const proofSha256 = sha256Schema.parse(input.proofSha256);
    const reason = input.note || `Sent USDT ${formatCents(wDoc.data.finalAmountCents)} via ${wDoc.data.method}`;

    try {
      await fsCommit(caller.token, [
        buildWrite(
          'kb_unique_tx_hashes',
          txHash,
          { sourceType: 'withdrawal', sourceId: input.requestId, network: wDoc.data.method, createdBy: caller.uid },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
        buildWrite(
          'kb_unique_proof_hashes',
          proofSha256,
          { sourceType: 'withdrawal_admin', sourceId: input.requestId, userId: caller.uid },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
        buildWrite(
          'kb_withdrawal_requests',
          input.requestId,
          {
            status: 'sent',
            adminId: caller.uid,
            adminTxHash: txHash,
            adminProofUrl: proofUrl,
            adminProofSha256: proofSha256,
            adminNote: input.note || 'Sent',
          },
          {
            updateTime: wDoc.updateTime,
            updateMask: ['status', 'adminId', 'adminTxHash', 'adminProofUrl', 'adminProofSha256', 'adminNote'],
            serverTimeFields: ['reviewedAt', 'updatedAt'],
          }
        ),
        buildWrite(
          'kb_wallets',
          wDoc.data.userId,
          {
            frozenCents: Math.max(0, frozen - amt),
            totalWithdrawalCents: Number(walletDoc.data.totalWithdrawalCents) + amt,
          },
          {
            updateTime: walletDoc.updateTime,
            updateMask: ['frozenCents', 'totalWithdrawalCents'],
            serverTimeFields: ['updatedAt'],
          }
        ),
        buildWrite(
          'kb_transactions',
          newId('txw'),
          {
            userId: wDoc.data.userId,
            userCode: wDoc.data.userCode,
            type: 'withdrawal',
            account: 'withdrawable',
            amountCents: -amt,
            balanceBeforeCents: bal,
            balanceAfterCents: bal,
            referenceId: input.requestId,
            adminId: caller.uid,
            reason: `${reason} (Tx: ${txHash.slice(0, 14)}...)`,
          },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
        buildWrite(
          'kb_notifications',
          newId('ntf'),
          {
            audience: 'user',
            targetUserId: wDoc.data.userId,
            senderUserId: caller.uid,
            type: 'withdrawal_sent',
            title: `Withdrawal Sent: USDT ${formatCents(wDoc.data.finalAmountCents)}`,
            titlePt: `Levantamento Enviado: USDT ${formatCents(wDoc.data.finalAmountCents)}`,
            message: `Your ${wDoc.data.method} payout was sent. Tx: ${txHash}`,
            messagePt: `O seu pagamento ${wDoc.data.method} foi enviado. Tx: ${txHash}`,
            data: { requestId: input.requestId, txHash },
            isRead: false,
          },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
        makeAdminLogWrite(
          caller,
          req,
          'withdrawal_sent',
          reason,
          wDoc.data.userId,
          wDoc.data.userCode,
          `pending USDT ${formatCents(amt)}`,
          `sent tx ${txHash}`
        ),
      ]);
    } catch (err) {
      if (err instanceof HttpError && err.message.includes('kb_unique_tx_hashes')) {
        throw new HttpError(409, 'DUPLICATE_TX_HASH', 'This payout Transaction ID was already used.');
      }
      if (err instanceof HttpError && err.message.includes('kb_unique_proof_hashes')) {
        throw new HttpError(409, 'DUPLICATE_PROOF', 'This proof screenshot was already used.');
      }
      throw err;
    }

    res.json({ ok: true, status: 'sent' });
  })
);

app.post(
  '/api/admin/tasks/review',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const input = z
      .object({
        submissionIds: z.array(z.string().min(1)).min(1).max(50),
        decision: z.enum(['approve', 'reject']),
        note: z.string().trim().max(500).optional().default(''),
      })
      .parse(req.body);

    if (input.decision === 'reject' && input.note.length < 3) {
      throw new HttpError(400, 'REASON_REQUIRED', 'Rejection reason is required (min 3 characters).');
    }

    let processed = 0;
    const skipped: Array<{ id: string; reason: string }> = [];

    for (const subId of input.submissionIds) {
      const sub = await fsGet<{
        userId: string;
        userCode: string;
        taskTitle: string;
        rewardCents: number;
        isInternReward?: boolean | null;
        status: string;
      }>(caller.token, 'kb_task_submissions', subId);
      if (!sub || sub.data.status !== 'pending') {
        skipped.push({ id: subId, reason: 'Not pending' });
        continue;
      }
      const userDoc = await fsGet<{
        completedTasksCount: number;
        approvedTasksCount: number;
        rejectedTasksCount: number;
      }>(caller.token, 'kb_users', sub.data.userId);
      if (!userDoc) {
        skipped.push({ id: subId, reason: 'User missing' });
        continue;
      }

      if (input.decision === 'reject') {
        await fsCommit(caller.token, [
          buildWrite(
            'kb_task_submissions',
            subId,
            { status: 'rejected', adminId: caller.uid, adminNote: input.note },
            {
              updateTime: sub.updateTime,
              updateMask: ['status', 'adminId', 'adminNote'],
              serverTimeFields: ['reviewedAt', 'updatedAt'],
            }
          ),
          buildWrite(
            'kb_users',
            sub.data.userId,
            { rejectedTasksCount: Number(userDoc.data.rejectedTasksCount) + 1 },
            { updateTime: userDoc.updateTime, updateMask: ['rejectedTasksCount'], serverTimeFields: ['updatedAt'] }
          ),
          buildWrite(
            'kb_notifications',
            newId('ntf'),
            {
              audience: 'user',
              targetUserId: sub.data.userId,
              senderUserId: caller.uid,
              type: 'task_rejected',
              title: 'Task Rejected',
              titlePt: 'Tarefa Rejeitada',
              message: `"${sub.data.taskTitle}" was rejected. Reason: ${input.note}`,
              messagePt: `"${sub.data.taskTitle}" foi rejeitada. Motivo: ${input.note}`,
              data: { submissionId: subId },
              isRead: false,
            },
            { exists: false, serverTimeFields: ['createdAt'] }
          ),
          makeAdminLogWrite(
            caller,
            req,
            'task_reject',
            input.note,
            sub.data.userId,
            sub.data.userCode,
            subId,
            'rejected'
          ),
        ]);
        processed++;
        continue;
      }

      const walletDoc = await fsGet<{ balanceCents: number; internLockedCents?: number; totalIncomeCents: number }>(
        caller.token,
        'kb_wallets',
        sub.data.userId
      );
      if (!walletDoc) {
        skipped.push({ id: subId, reason: 'Wallet missing' });
        continue;
      }

      const reward = Number(sub.data.rewardCents);
      const isIntern = sub.data.isInternReward === true;
      const before = isIntern
        ? Number(walletDoc.data.internLockedCents ?? 0)
        : Number(walletDoc.data.balanceCents ?? 0);
      const after = before + reward;
      const reason = input.note || `Approved task: ${sub.data.taskTitle}`;

      await fsCommit(caller.token, [
        buildWrite(
          'kb_task_submissions',
          subId,
          { status: 'approved', adminId: caller.uid, adminNote: input.note || 'Approved' },
          {
            updateTime: sub.updateTime,
            updateMask: ['status', 'adminId', 'adminNote'],
            serverTimeFields: ['reviewedAt', 'updatedAt'],
          }
        ),
        buildWrite(
          'kb_wallets',
          sub.data.userId,
          isIntern
            ? {
                internLockedCents: after,
                totalIncomeCents: Number(walletDoc.data.totalIncomeCents) + reward,
              }
            : {
                balanceCents: after,
                totalIncomeCents: Number(walletDoc.data.totalIncomeCents) + reward,
              },
          {
            updateTime: walletDoc.updateTime,
            updateMask: isIntern ? ['internLockedCents', 'totalIncomeCents'] : ['balanceCents', 'totalIncomeCents'],
            serverTimeFields: ['updatedAt'],
          }
        ),
        buildWrite(
          'kb_users',
          sub.data.userId,
          {
            completedTasksCount: Number(userDoc.data.completedTasksCount) + 1,
            approvedTasksCount: Number(userDoc.data.approvedTasksCount) + 1,
          },
          {
            updateTime: userDoc.updateTime,
            updateMask: ['completedTasksCount', 'approvedTasksCount'],
            serverTimeFields: ['updatedAt'],
          }
        ),
        buildWrite(
          'kb_transactions',
          newId('txt'),
          {
            userId: sub.data.userId,
            userCode: sub.data.userCode,
            type: 'task_reward',
            account: isIntern ? 'intern_locked' : 'withdrawable',
            amountCents: reward,
            balanceBeforeCents: before,
            balanceAfterCents: after,
            referenceId: subId,
            adminId: caller.uid,
            reason,
          },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
        buildWrite(
          'kb_notifications',
          newId('ntf'),
          {
            audience: 'user',
            targetUserId: sub.data.userId,
            senderUserId: caller.uid,
            type: 'task_approved',
            title: `Task Approved: +USDT ${formatCents(reward)}`,
            titlePt: `Tarefa Aprovada: +USDT ${formatCents(reward)}`,
            message: isIntern
              ? `"${sub.data.taskTitle}" approved. Reward added to Intern Locked balance (withdrawable after ${INTERN_DURATION_DAYS} days).`
              : `"${sub.data.taskTitle}" approved. Reward added to your Withdrawable Balance.`,
            messagePt: isIntern
              ? `"${sub.data.taskTitle}" aprovada. Recompensa adicionada ao saldo bloqueado do VIP Interno (saque após ${INTERN_DURATION_DAYS} dias).`
              : `"${sub.data.taskTitle}" aprovada. Recompensa adicionada ao seu Saldo Disponível para Saque.`,
            data: { submissionId: subId, isInternReward: isIntern },
            isRead: false,
          },
          { exists: false, serverTimeFields: ['createdAt'] }
        ),
        makeAdminLogWrite(
          caller,
          req,
          'task_approve',
          reason,
          sub.data.userId,
          sub.data.userCode,
          `${isIntern ? 'internLocked' : 'withdrawable'} USDT ${formatCents(before)}`,
          `${isIntern ? 'internLocked' : 'withdrawable'} USDT ${formatCents(after)}`
        ),
      ]);
      processed++;
    }

    res.json({ ok: true, processed, skipped });
  })
);

app.post(
  '/api/admin/users/adjust-balance',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    enforceRateLimit(caller.uid, 'admin_passcode', 10);
    const input = z
      .object({
        targetUserId: z.string().min(1),
        amount: z.union([z.string(), z.number()]),
        reason: z.string().trim().min(3).max(500),
        adminPassword: z.string().min(1),
        account: z.enum(['recharge', 'withdrawable']).optional().default('withdrawable'),
      })
      .parse(req.body);

    const deltaCents = parseUsdtToCents(input.amount);
    if (deltaCents === 0) {
      throw new HttpError(400, 'INVALID_AMOUNT', 'Adjustment amount cannot be zero.');
    }

    // Verify admin password: env passcode OR claimed bcrypt passcode OR Firebase password re-auth
    const envPasscode = (process.env.ADMIN_ACTION_PASSCODE ?? '').trim();
    let passwordOk = false;
    if (envPasscode) {
      passwordOk = timingSafeMatch(input.adminPassword, envPasscode);
    } else {
      const secretDoc = await fsGet<{ actionPasscodeHash?: string }>(
        caller.token,
        'kb_admin_secrets',
        caller.uid
      );
      if (secretDoc?.data.actionPasscodeHash) {
        passwordOk = await bcrypt.compare(input.adminPassword, secretDoc.data.actionPasscodeHash);
      } else {
        const signInRes = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: caller.email,
              password: input.adminPassword,
              returnSecureToken: false,
            }),
          }
        );
        if (signInRes.ok) {
          passwordOk = true;
        } else {
          throw new HttpError(
            403,
            'PASSCODE_NOT_SET',
            'Set your Admin Action Passcode in Settings (or configure ADMIN_ACTION_PASSCODE) to confirm balance adjustments.'
          );
        }
      }
    }
    if (!passwordOk) {
      throw new HttpError(403, 'INVALID_PASSWORD', 'Admin password / passcode is incorrect.');
    }

    const isRecharge = input.account === 'recharge';
    const [userDoc, walletDoc] = await Promise.all([
      fsGet<{ userCode: string }>(caller.token, 'kb_users', input.targetUserId),
      fsGet<{ balanceCents: number; rechargeBalanceCents?: number }>(caller.token, 'kb_wallets', input.targetUserId),
    ]);
    if (!userDoc || !walletDoc) throw new HttpError(404, 'NOT_FOUND', 'Target user or wallet not found.');

    const before = isRecharge
      ? Number(walletDoc.data.rechargeBalanceCents ?? 0)
      : Number(walletDoc.data.balanceCents ?? 0);
    const after = before + deltaCents;
    if (after < 0) {
      throw new HttpError(400, 'NEGATIVE_BALANCE', 'Adjustment would result in a negative balance.');
    }

    const txId = newId('txa');
    await fsCommit(caller.token, [
      buildWrite(
        'kb_wallets',
        input.targetUserId,
        isRecharge ? { rechargeBalanceCents: after } : { balanceCents: after },
        {
          updateTime: walletDoc.updateTime,
          updateMask: [isRecharge ? 'rechargeBalanceCents' : 'balanceCents'],
          serverTimeFields: ['updatedAt'],
        }
      ),
      buildWrite(
        'kb_transactions',
        txId,
        {
          userId: input.targetUserId,
          userCode: userDoc.data.userCode,
          type: 'admin_adjust',
          account: isRecharge ? 'recharge' : 'withdrawable',
          amountCents: deltaCents,
          balanceBeforeCents: before,
          balanceAfterCents: after,
          referenceId: txId,
          adminId: caller.uid,
          reason: input.reason,
        },
        { exists: false, serverTimeFields: ['createdAt'] }
      ),
      buildWrite(
        'kb_notifications',
        newId('ntf'),
        {
          audience: 'user',
          targetUserId: input.targetUserId,
          senderUserId: caller.uid,
          type: 'balance_adjusted',
          title: `${isRecharge ? 'VIP Recharge' : 'Withdrawable'} Balance Adjusted: ${deltaCents > 0 ? '+' : ''}USDT ${formatCents(deltaCents)}`,
          titlePt: `Saldo ${isRecharge ? 'Recarga VIP' : 'Disponível para Saque'} Ajustado: ${deltaCents > 0 ? '+' : ''}USDT ${formatCents(deltaCents)}`,
          message:
            deltaCents > 0
              ? `Reason: ${input.reason}.`
              : `Reason: ${input.reason}`,
          messagePt:
            deltaCents > 0
              ? `Motivo: ${input.reason}.`
              : `Motivo: ${input.reason}`,
          data: { txId, account: isRecharge ? 'recharge' : 'withdrawable' },
          isRead: false,
        },
        { exists: false, serverTimeFields: ['createdAt'] }
      ),
      makeAdminLogWrite(
        caller,
        req,
        'balance_adjust',
        input.reason,
        input.targetUserId,
        userDoc.data.userCode,
        `${isRecharge ? 'rechargeBalance' : 'withdrawableBalance'} USDT ${formatCents(before)}`,
        `${isRecharge ? 'rechargeBalance' : 'withdrawableBalance'} USDT ${formatCents(after)}`
      ),
    ]);
    res.json({ ok: true, balanceCents: after, account: isRecharge ? 'recharge' : 'withdrawable' });
  })
);

app.post(
  '/api/admin/users/promote-plan',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const input = z
      .object({
        targetUserId: z.string().min(1),
        toPlan: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,8}$/),
        reason: z.string().trim().min(2).max(500).default('Admin plan update'),
        planRequestId: z.string().optional(),
      })
      .parse(req.body);

    const [userDoc, planDoc, invDoc] = await Promise.all([
      fsGet<{ userCode: string; currentPlan: string; internStartedAt?: string | null }>(
        caller.token,
        'kb_users',
        input.targetUserId
      ),
      input.toPlan !== 'NONE' ? fsGet(caller.token, 'kb_plans', input.toPlan) : Promise.resolve(null),
      fsGet(caller.token, 'kb_invitations', input.targetUserId),
    ]);
    if (!userDoc) throw new HttpError(404, 'USER_NOT_FOUND', 'User not found.');
    if (input.toPlan !== 'NONE' && !planDoc) throw new HttpError(404, 'PLAN_NOT_FOUND', 'Plan not found.');

    const shouldStartIntern = input.toPlan === 'INTERN' && !userDoc.data.internStartedAt;
    const userFields: Record<string, unknown> = { currentPlan: input.toPlan };
    const userMask = ['currentPlan'];
    const userServerTime = ['planEffectiveDate', 'updatedAt'];
    if (shouldStartIntern) {
      userFields.internExpiresAt = new RawTimestamp(new Date(Date.now() + INTERN_DURATION_DAYS * 86_400_000).toISOString());
      userMask.push('internExpiresAt');
      userServerTime.push('internStartedAt');
    }

    const labelEn = input.toPlan === 'NONE' ? 'No VIP' : input.toPlan === 'INTERN' ? 'Intern' : input.toPlan;
    const labelPt = input.toPlan === 'NONE' ? 'Sem VIP' : input.toPlan === 'INTERN' ? 'VIP Interno' : input.toPlan;

    const writes: Record<string, unknown>[] = [
      buildWrite('kb_users', input.targetUserId, userFields, {
        updateTime: userDoc.updateTime,
        updateMask: userMask,
        serverTimeFields: userServerTime,
      }),
      buildWrite(
        'kb_notifications',
        newId('ntf'),
        {
          audience: 'user',
          targetUserId: input.targetUserId,
          senderUserId: caller.uid,
          type: 'plan_promoted',
          title: `Plan Updated to ${labelEn}`,
          titlePt: `Plano Atualizado para ${labelPt}`,
          message: `Your membership tier changed from ${userDoc.data.currentPlan} to ${labelEn}.`,
          messagePt: `O seu nível passou de ${userDoc.data.currentPlan} para ${labelPt}.`,
          data: { toPlan: input.toPlan },
          isRead: false,
        },
        { exists: false, serverTimeFields: ['createdAt'] }
      ),
      makeAdminLogWrite(
        caller,
        req,
        'plan_promote',
        input.reason,
        input.targetUserId,
        userDoc.data.userCode,
        userDoc.data.currentPlan,
        input.toPlan
      ),
    ];
    if (invDoc) {
      writes.push(
        buildWrite(
          'kb_invitations',
          input.targetUserId,
          { invitedPlan: input.toPlan },
          { updateMask: ['invitedPlan'], serverTimeFields: ['updatedAt'] }
        )
      );
    }
    if (input.planRequestId) {
      writes.push(
        buildWrite(
          'kb_plan_requests',
          input.planRequestId,
          { status: 'approved', adminId: caller.uid, adminNote: input.reason },
          { updateMask: ['status', 'adminId', 'adminNote'], serverTimeFields: ['updatedAt'] }
        )
      );
    }
    await fsCommit(caller.token, writes);
    res.json({ ok: true });
  })
);

app.post(
  '/api/admin/plan-requests/reject',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const input = z
      .object({
        planRequestId: z.string().min(1),
        reason: z.string().trim().min(3).max(500),
      })
      .parse(req.body);
    const prDoc = await fsGet<{ userId: string; userCode: string; toPlan: string; status: string }>(
      caller.token,
      'kb_plan_requests',
      input.planRequestId
    );
    if (!prDoc) throw new HttpError(404, 'NOT_FOUND', 'Plan request not found.');
    if (prDoc.data.status !== 'pending') throw new HttpError(409, 'ALREADY_REVIEWED', 'Already processed.');
    await fsCommit(caller.token, [
      buildWrite(
        'kb_plan_requests',
        input.planRequestId,
        { status: 'rejected', adminId: caller.uid, adminNote: input.reason },
        { updateTime: prDoc.updateTime, updateMask: ['status', 'adminId', 'adminNote'], serverTimeFields: ['updatedAt'] }
      ),
      buildWrite(
        'kb_notifications',
        newId('ntf'),
        {
          audience: 'user',
          targetUserId: prDoc.data.userId,
          senderUserId: caller.uid,
          type: 'system',
          title: `Plan Request (${prDoc.data.toPlan}) Declined`,
          titlePt: `Pedido de Plano (${prDoc.data.toPlan}) Recusado`,
          message: `Reason: ${input.reason}`,
          messagePt: `Motivo: ${input.reason}`,
          data: { planRequestId: input.planRequestId },
          isRead: false,
        },
        { exists: false, serverTimeFields: ['createdAt'] }
      ),
      makeAdminLogWrite(caller, req, 'plan_request_reject', input.reason, prDoc.data.userId, prDoc.data.userCode, 'pending', 'rejected'),
    ]);
    res.json({ ok: true });
  })
);

app.post(
  '/api/admin/users/toggle-status',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const input = z
      .object({
        targetUserId: z.string().min(1),
        status: z.enum(['active', 'blocked']),
        reason: z.string().trim().min(3).max(500),
      })
      .parse(req.body);
    if (input.targetUserId === caller.uid) {
      throw new HttpError(403, 'SELF_ACTION_FORBIDDEN', 'You cannot block your own account.');
    }
    const userDoc = await fsGet<{ userCode: string; status: string }>(caller.token, 'kb_users', input.targetUserId);
    if (!userDoc) throw new HttpError(404, 'USER_NOT_FOUND', 'User not found.');
    await fsCommit(caller.token, [
      buildWrite(
        'kb_users',
        input.targetUserId,
        { status: input.status },
        { updateTime: userDoc.updateTime, updateMask: ['status'], serverTimeFields: ['updatedAt'] }
      ),
      makeAdminLogWrite(
        caller,
        req,
        input.status === 'blocked' ? 'user_block' : 'user_unblock',
        input.reason,
        input.targetUserId,
        userDoc.data.userCode,
        userDoc.data.status,
        input.status
      ),
    ]);
    res.json({ ok: true });
  })
);

app.post(
  '/api/admin/settings/update',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const input = z
      .object({
        appName: z.string().trim().min(2).max(60),
        announcement: z.string().trim().min(1).max(400),
        announcementPt: z.string().trim().min(1).max(400),
        minRechargeBep20Cents: z.number().int().min(100),
        maxRechargeBep20Cents: z.number().int().min(100),
        minRechargePolCents: z.number().int().min(100),
        maxRechargePolCents: z.number().int().min(100),
        minWithdrawalCents: z.number().int().min(100),
        maxWithdrawalCents: z.number().int().min(100),
        withdrawalFeeBps: z.number().int().min(0).max(5000),
        dailyTaskLimit: z.number().int().min(1).max(100),
        bep20Address: z.string().trim().regex(/^0x[a-fA-F0-9]{40}$/, 'Invalid BEP20 address.'),
        polAddress: z.string().trim().regex(/^0x[a-fA-F0-9]{40}$/, 'Invalid POL (Polygon) address.'),
        reason: z.string().trim().max(300).optional().default('Updated platform settings'),
      })
      .parse(req.body);

    const prevRaw = await fsGet<{ bep20Address?: string; polAddress?: string }>(
      caller.token,
      'kb_settings',
      'global'
    );
    const prevBep = String(prevRaw?.data?.bep20Address ?? '');
    const prevPol = String(prevRaw?.data?.polAddress ?? '');
    const writes: Record<string, unknown>[] = [
      buildWrite(
        'kb_settings',
        'global',
        {
          appName: input.appName,
          announcement: input.announcement,
          announcementPt: input.announcementPt,
          minRechargeBep20Cents: input.minRechargeBep20Cents,
          maxRechargeBep20Cents: Math.max(input.minRechargeBep20Cents, input.maxRechargeBep20Cents),
          minRechargePolCents: input.minRechargePolCents,
          maxRechargePolCents: Math.max(input.minRechargePolCents, input.maxRechargePolCents),
          minWithdrawalCents: input.minWithdrawalCents,
          maxWithdrawalCents: Math.max(input.minWithdrawalCents, input.maxWithdrawalCents),
          withdrawalFeeBps: input.withdrawalFeeBps,
          dailyTaskLimit: input.dailyTaskLimit,
          bep20Address: input.bep20Address,
          polAddress: input.polAddress,
          seeded: true,
        },
        { serverTimeFields: ['updatedAt'] }
      ),
      makeAdminLogWrite(caller, req, 'settings_update', input.reason || 'Updated settings', null, null, null, input.appName),
    ];

    if (prevBep !== input.bep20Address) {
      writes.push(
        buildWrite(
          'kb_address_logs',
          newId('adl'),
          {
            network: 'BEP20',
            oldAddress: prevBep.slice(0, 80),
            newAddress: input.bep20Address,
            adminId: caller.uid,
            adminEmail: caller.email.toLowerCase(),
            reason: input.reason || 'Updated BEP20 address',
          },
          { exists: false, serverTimeFields: ['createdAt'] }
        )
      );
    }
    if (prevPol !== input.polAddress) {
      writes.push(
        buildWrite(
          'kb_address_logs',
          newId('adl'),
          {
            network: 'POL',
            oldAddress: prevPol.slice(0, 80),
            newAddress: input.polAddress,
            adminId: caller.uid,
            adminEmail: caller.email.toLowerCase(),
            reason: input.reason || 'Updated POL (Polygon) address',
          },
          { exists: false, serverTimeFields: ['createdAt'] }
        )
      );
    }

    await fsCommit(caller.token, writes);
    res.json({ ok: true });
  })
);

app.post(
  '/api/admin/seed',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const resetPlans = Boolean((req.body as { resetPlans?: unknown } | null)?.resetPlans);
    const writes: Record<string, unknown>[] = [];
    const existingSettings = await fsGet<{
      dailyTaskLimit?: number;
      withdrawalFeeBps?: number;
      bep20Address?: string;
      polAddress?: string;
      minRechargePolCents?: number;
      maxRechargePolCents?: number;
    }>(caller.token, 'kb_settings', 'global');
    if (!existingSettings) {
      writes.push(
        buildWrite('kb_settings', 'global', DEFAULT_SETTINGS, { exists: false, serverTimeFields: ['updatedAt'] })
      );
    } else if (resetPlans) {
      const s = existingSettings.data;
      const oldBep = String(s.bep20Address ?? '');
      const oldPol = String(s.polAddress ?? '');
      const needsLimit = Number(s.dailyTaskLimit ?? 0) < 58;
      const needsFee = Number(s.withdrawalFeeBps ?? 0) !== OFFICIAL_WITHDRAWAL_FEE_BPS;
      const needsBep = oldBep.toLowerCase() === LEGACY_BEP20_ADDRESS.toLowerCase();
      const needsPol = !/^0x[a-fA-F0-9]{40}$/.test(oldPol.trim());
      const needsPolLimits =
        typeof s.minRechargePolCents !== 'number' || typeof s.maxRechargePolCents !== 'number';
      if (needsLimit || needsFee || needsBep || needsPol || needsPolLimits) {
        const patch: Record<string, unknown> = {
          announcement: DEFAULT_SETTINGS.announcement,
          announcementPt: DEFAULT_SETTINGS.announcementPt,
        };
        const mask = ['announcement', 'announcementPt'];
        if (needsLimit) {
          patch.dailyTaskLimit = 58;
          mask.push('dailyTaskLimit');
        }
        if (needsFee) {
          patch.withdrawalFeeBps = OFFICIAL_WITHDRAWAL_FEE_BPS;
          mask.push('withdrawalFeeBps');
        }
        if (needsBep) {
          patch.bep20Address = OFFICIAL_BEP20_ADDRESS;
          mask.push('bep20Address');
          writes.push(
            buildWrite(
              'kb_address_logs',
              newId('adl'),
              {
                network: 'BEP20',
                oldAddress: oldBep,
                newAddress: OFFICIAL_BEP20_ADDRESS,
                adminId: caller.uid,
                adminEmail: caller.email.toLowerCase(),
                reason: 'Synchronized official BEP-20 deposit address',
              },
              { exists: false, serverTimeFields: ['createdAt'] }
            )
          );
        }
        if (needsPol) {
          patch.polAddress = OFFICIAL_POL_ADDRESS;
          mask.push('polAddress');
          writes.push(
            buildWrite(
              'kb_address_logs',
              newId('adl'),
              {
                network: 'POL',
                oldAddress: oldPol.slice(0, 80),
                newAddress: OFFICIAL_POL_ADDRESS,
                adminId: caller.uid,
                adminEmail: caller.email.toLowerCase(),
                reason: 'Synchronized official POL (Polygon) deposit address',
              },
              { exists: false, serverTimeFields: ['createdAt'] }
            )
          );
        }
        if (needsPolLimits) {
          patch.minRechargePolCents = 1000;
          patch.maxRechargePolCents = 50_000_000;
          mask.push('minRechargePolCents', 'maxRechargePolCents');
        }
        writes.push(
          buildWrite('kb_settings', 'global', patch, { updateMask: mask, serverTimeFields: ['updatedAt'] })
        );
      }
    }
    for (const plan of DEFAULT_PLANS) {
      const exists = await fsGet(caller.token, 'kb_plans', plan.code);
      if (!exists || resetPlans) {
        writes.push(
          buildWrite('kb_plans', plan.code, plan, exists ? { serverTimeFields: ['updatedAt'] } : { exists: false, serverTimeFields: ['updatedAt'] })
        );
      }
    }
    if (resetPlans) {
      for (const legacyCode of LEGACY_PLAN_CODES) {
        const legacyDoc = await fsGet<{ isActive?: boolean }>(caller.token, 'kb_plans', legacyCode);
        if (legacyDoc && legacyDoc.data.isActive !== false) {
          writes.push(
            buildWrite(
              'kb_plans',
              legacyCode,
              { isActive: false },
              { updateMask: ['isActive'], serverTimeFields: ['updatedAt'] }
            )
          );
        }
      }
    }
    for (const task of DEFAULT_TASKS) {
      const existingTask = await fsGet<{ planRequired?: string }>(caller.token, 'kb_tasks', task.id);
      if (!existingTask) {
        const { id, ...rest } = task;
        writes.push(buildWrite('kb_tasks', id, rest, { exists: false, serverTimeFields: ['createdAt', 'updatedAt'] }));
      } else if (resetPlans && (existingTask.data.planRequired === 'F0' || existingTask.data.planRequired === 'F1')) {
        writes.push(
          buildWrite('kb_tasks', task.id, { planRequired: 'VIP0' }, { updateMask: ['planRequired'], serverTimeFields: ['updatedAt'] })
        );
      }
    }
    if (writes.length > 0) {
      const changed = writes.length;
      writes.push(
        makeAdminLogWrite(
          caller,
          req,
          resetPlans ? 'vip_plans_sync' : 'system_seed',
          resetPlans
            ? `Synchronized ${changed} VIP plans & default records`
            : `Initialized ${changed} default records (settings, plans, tasks)`,
          null,
          null,
          null,
          String(changed)
        )
      );
      await fsCommit(caller.token, writes);
      res.json({ ok: true, createdCount: changed });
      return;
    }
    res.json({ ok: true, createdCount: 0 });
  })
);

app.post(
  '/api/admin/log',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const caller = req.caller!;
    const input = z
      .object({
        action: z.string().min(2).max(100),
        reason: z.string().min(1).max(500),
        targetUserId: z.string().nullable().optional(),
        targetUserCode: z.string().nullable().optional(),
        oldValue: z.string().nullable().optional(),
        newValue: z.string().nullable().optional(),
      })
      .parse(req.body);
    await fsCommit(caller.token, [
      makeAdminLogWrite(
        caller,
        req,
        input.action,
        input.reason,
        input.targetUserId,
        input.targetUserCode,
        input.oldValue,
        input.newValue
      ),
    ]);
    res.json({ ok: true });
  })
);

// Return JSON 404 for unknown /api routes so they never fall through to SPA HTML
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
});

// Centralized API Error Handler
app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: err.issues[0]?.message || 'Invalid request data.', code: 'VALIDATION_ERROR' });
    return;
  }
  console.error('API Error:', err);
  res.status(500).json({ error: 'Internal server error.', code: 'INTERNAL_ERROR' });
});

// ---------------------------------------------------------------------------
// Vite Dev Middleware / Static Production Serving
// ---------------------------------------------------------------------------
function setNoStoreHtmlHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

async function startServer(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use((req, res, next) => {
      if (
        req.method === 'GET' &&
        !req.path.startsWith('/api/') &&
        !req.path.startsWith('/src/') &&
        !req.path.startsWith('/node_modules/') &&
        !req.path.startsWith('/assets/') &&
        !req.path.startsWith('/@') &&
        (req.path === '/' ||
          req.path.endsWith('.html') ||
          (Boolean(req.headers.accept?.includes('text/html')) && !/\.[a-zA-Z0-9]{1,8}$/.test(req.path)))
      ) {
        setNoStoreHtmlHeaders(res);
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            setNoStoreHtmlHeaders(res);
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      setNoStoreHtmlHeaders(res);
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KlientBoost server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
