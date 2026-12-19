import type { KbSettings, KbWallet, Lang, TimestampLike, UsdtMethod, UsdtNetworkShort } from '../types/klientboost';

export const OFFICIAL_BEP20_ADDRESS = '0x54488cef7ba88516bb14d04d253294f9288c02b0';
export const LEGACY_BEP20_ADDRESS = '0x1e4A9c7b2D8f61E04C3aB5d9F2018c7E4a3b987d';
export const OFFICIAL_BEP20_QR_URL = '/assets/aistudio/image_8425bd31.png';
export const OFFICIAL_POL_ADDRESS = '0x54488cef7ba88516bb14d04d253294f9288c02b0';
export const OFFICIAL_POL_QR_URL = '/assets/aistudio/image_30ee3fa7.png';
export const OFFICIAL_WITHDRAWAL_FEE_BPS = 500;
export const INTERN_DURATION_DAYS = 90;
export const INTERN_REWARD_CENTS = 10;
export const MIN_USER_CODE_SEQ = 4524;

export function formatUserCode(seq: number): string {
  const safe = Math.max(MIN_USER_CODE_SEQ, Math.floor(seq));
  return `KB${String(safe).padStart(6, '0')}`;
}

export function getRechargeCents(wallet: KbWallet | null | undefined): number {
  const v = wallet?.rechargeBalanceCents;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
}

export function getVipDepositCents(wallet: KbWallet | null | undefined): number {
  const v = wallet?.vipActivatedDepositCents;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
}

export function getLockedVipBalanceCents(wallet: KbWallet | null | undefined): number {
  return getVipDepositCents(wallet) + getRechargeCents(wallet);
}

export function getInternLockedCents(wallet: KbWallet | null | undefined): number {
  const v = wallet?.internLockedCents;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
}

export function getPolAddress(settings: Partial<KbSettings> | null | undefined): string {
  const raw = typeof settings?.polAddress === 'string' ? settings.polAddress.trim() : '';
  return /^0x[a-fA-F0-9]{40}$/.test(raw) ? raw : OFFICIAL_POL_ADDRESS;
}

export function getMinRechargePolCents(settings: Partial<KbSettings> | null | undefined): number {
  const v = settings?.minRechargePolCents;
  return typeof v === 'number' && Number.isFinite(v) && v >= 100 ? Math.round(v) : 1000;
}

export function getMaxRechargePolCents(settings: Partial<KbSettings> | null | undefined): number {
  const min = getMinRechargePolCents(settings);
  const v = settings?.maxRechargePolCents;
  return typeof v === 'number' && Number.isFinite(v) && v >= min ? Math.round(v) : 50_000_000;
}

export function formatNetworkLabel(methodOrNetwork: UsdtMethod | UsdtNetworkShort, lang: Lang = 'en'): string {
  switch (methodOrNetwork) {
    case 'USDT-POL':
      return 'USDT-POL (Polygon)';
    case 'POL':
      return 'POL (Polygon)';
    case 'USDT-BEP20':
      return 'USDT-BEP20';
    case 'BEP20':
      return 'BEP20';
    case 'USDT-TRC20':
      return lang === 'pt' ? 'USDT-TRC20 (legado)' : 'USDT-TRC20 (legacy)';
    case 'TRC20':
      return lang === 'pt' ? 'TRC-20 (legado)' : 'TRC-20 (legacy)';
    default:
      return String(methodOrNetwork);
  }
}

export const DEFAULT_CLIENT_SETTINGS: KbSettings = {
  appName: 'KlientBoost',
  announcement:
    'Welcome to KlientBoost! Approved deposits credit your Withdrawable Balance. Activate a VIP manually in Plans — only the VIP security deposit is locked.',
  announcementPt:
    'Bem-vindo ao KlientBoost! Os depósitos aprovados entram no Saldo Disponível para Saque. Ative o seu VIP manualmente em Planos — apenas o valor do depósito VIP fica retido.',
  minRechargeBep20Cents: 1000,
  maxRechargeBep20Cents: 20_000_000,
  minRechargePolCents: 1000,
  maxRechargePolCents: 50_000_000,
  minWithdrawalCents: 100,
  maxWithdrawalCents: 5_000_000,
  withdrawalFeeBps: OFFICIAL_WITHDRAWAL_FEE_BPS,
  dailyTaskLimit: 58,
  bep20Address: OFFICIAL_BEP20_ADDRESS,
  // polAddress intentionally omitted here so Admin Dashboard flags sync until saved in Firestore;
  // callers always read via getPolAddress(settings), which defaults to OFFICIAL_POL_ADDRESS.
  seeded: false,
};

/** Exact integer-cent formatting rounded to 2 decimal places (zero float drift). */
export function formatUsdt(cents: number, withPrefix = true): string {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0;
  const neg = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100).toLocaleString('en-US');
  const frac = String(abs % 100).padStart(2, '0');
  const num = `${neg ? '-' : ''}${whole}.${frac}`;
  return withPrefix ? `USDT ${num}` : num;
}

export function formatSignedUsdt(cents: number): string {
  if (cents > 0) return `+${formatUsdt(cents)}`;
  return formatUsdt(cents);
}

export function formatBpsPercent(bps: number): string {
  return `${(Math.round(bps) / 100).toFixed(2)}%`;
}

export function parseUsdtInputToCents(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.').replace(/^\+/, '');
  if (!/^-?[0-9]{1,9}(\.[0-9]{1,6})?$/.test(normalized)) return null;
  const neg = normalized.startsWith('-');
  const unsigned = neg ? normalized.slice(1) : normalized;
  const [whole, frac = ''] = unsigned.split('.');
  const padded = frac.padEnd(3, '0');
  const base = Number(whole) * 100 + Number(padded.slice(0, 2));
  const roundUp = Number(padded[2]) >= 5 ? 1 : 0;
  return neg ? -(base + roundUp) : base + roundUp;
}

export function toDate(value: TimestampLike): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'object') {
    if (typeof value.toDate === 'function') return value.toDate();
    if (typeof value.seconds === 'number') return new Date(value.seconds * 1000);
  }
  return null;
}

export function toMillis(value: TimestampLike): number {
  return toDate(value)?.getTime() ?? 0;
}

export function formatDateTime(value: TimestampLike, lang: Lang = 'en'): string {
  const d = toDate(value);
  if (!d) return '—';
  return new Intl.DateTimeFormat(lang === 'pt' ? 'pt-PT' : 'en-GB', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function formatDateShort(value: TimestampLike, lang: Lang = 'en'): string {
  const d = toDate(value);
  if (!d) return '—';
  return new Intl.DateTimeFormat(lang === 'pt' ? 'pt-PT' : 'en-GB', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  }).format(d);
}

export function todayUtcKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function isSameUtcDay(value: TimestampLike, dayKey = todayUtcKey()): boolean {
  const d = toDate(value);
  if (!d) return false;
  return d.toISOString().slice(0, 10) === dayKey;
}

export function maskAddress(address: string): string {
  const trimmed = (address ?? '').trim();
  if (trimmed.length <= 12) return trimmed;
  return `${trimmed.slice(0, 4)} **** ${trimmed.slice(-4)}`;
}

export function truncateMiddle(value: string, start = 8, end = 6): string {
  const str = value ?? '';
  if (str.length <= start + end + 3) return str;
  return `${str.slice(0, start)}...${str.slice(-end)}`;
}

export function isValidUsdtAddress(network: UsdtNetworkShort, address: string): boolean {
  const t = address.trim();
  if (network === 'BEP20' || network === 'POL') return /^0x[a-fA-F0-9]{40}$/.test(t);
  return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(t);
}

export function isValidTxHash(hash: string): boolean {
  return /^(0x)?[a-f0-9]{64}$/.test(hash.trim().toLowerCase());
}

export function isValidTransactionId(id: string): boolean {
  const t = id.trim();
  return t.length >= 4 && t.length <= 120 && /^[a-zA-Z0-9_\-\.]+$/.test(t);
}

export function normalizeTransactionId(id: string): string {
  return id.trim().toLowerCase();
}

export function isSafeProofUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  if (/^\/api\/uploads\/[a-f0-9]{64}\.(jpg|png|webp)$/.test(url)) return true;
  if (url.length <= 450_000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(url)) return true;
  return false;
}

export function isSafeHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getExplorerUrl(methodOrNetwork: UsdtMethod | UsdtNetworkShort, txHash: string): string {
  const clean = txHash.trim().toLowerCase();
  if (methodOrNetwork === 'TRC20' || methodOrNetwork === 'USDT-TRC20') {
    return `https://tronscan.org/#/transaction/${clean.replace(/^0x/, '')}`;
  }
  const prefixed = clean.startsWith('0x') ? clean : `0x${clean}`;
  if (methodOrNetwork === 'POL' || methodOrNetwork === 'USDT-POL') {
    return `https://polygonscan.com/tx/${prefixed}`;
  }
  return `https://bscscan.com/tx/${prefixed}`;
}

export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}m ${rem}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}
