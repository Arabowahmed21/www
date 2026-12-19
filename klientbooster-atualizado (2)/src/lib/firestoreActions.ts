import bcrypt from 'bcryptjs';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { ApiError, apiGet, apiPost, isProxyRedirectError } from './api';
import {
  DEFAULT_SEED_TASKS,
  DEFAULT_VIP_PLANS,
  hasInternExpired,
  isInternPlanActive,
  LEGACY_PLAN_CODES,
} from './defaultCatalog';
import { auth, db } from './firebase';
import {
  DEFAULT_CLIENT_SETTINGS,
  formatUserCode,
  getMaxRechargePolCents,
  getMinRechargePolCents,
  getPolAddress,
  INTERN_DURATION_DAYS,
  isValidTransactionId,
  LEGACY_BEP20_ADDRESS,
  MIN_USER_CODE_SEQ,
  normalizeTransactionId,
  OFFICIAL_BEP20_ADDRESS,
  OFFICIAL_POL_ADDRESS,
  OFFICIAL_WITHDRAWAL_FEE_BPS,
  parseUsdtInputToCents,
  todayUtcKey,
} from './format';
import type { ActiveUsdtMethod, KbPlan } from '../types/klientboost';
import { isAccountVerified } from './phoneAuth';

const FUND_PW_MAX_ATTEMPTS = 5;
const FUND_PW_LOCK_MS = 15 * 60 * 1000;

async function runWithFallback<T>(apiFn: () => Promise<T>, fsFn: () => Promise<T>): Promise<T> {
  try {
    return await apiFn();
  } catch (err) {
    if (!isProxyRedirectError(err)) throw err;
    return await fsFn();
  }
}

function requireSignedInUser() {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Please sign in first.');
  }
  if (!isAccountVerified(user)) {
    throw new ApiError(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email address first.');
  }
  return user;
}

function newId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

function formatCents(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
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
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = 'KB';
  for (let i = 0; i < 6; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function isPermissionOrExistsError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code || '';
  return code === 'permission-denied' || code === 'already-exists' || code === 'failed-precondition';
}

function makeAdminLogData(
  adminUid: string,
  adminEmail: string,
  action: string,
  reason: string,
  targetUserId?: string | null,
  targetUserCode?: string | null,
  oldValue?: unknown,
  newValue?: unknown
) {
  return {
    adminId: adminUid,
    adminEmail: adminEmail.toLowerCase(),
    action: action.slice(0, 100),
    targetUserId: targetUserId ?? null,
    targetUserCode: targetUserCode ?? null,
    oldValue: oldValue !== undefined && oldValue !== null ? String(oldValue).slice(0, 2000) : null,
    newValue: newValue !== undefined && newValue !== null ? String(newValue).slice(0, 2000) : null,
    reason: (reason || 'Admin action').slice(0, 500),
    ip: 'web-client',
    createdAt: serverTimestamp(),
  };
}

async function verifyFundPasswordDirect(
  uid: string,
  candidatePin: string
): Promise<{ ok: true } | { ok: false; lockedMinutes?: number; remaining?: number }> {
  const secretRef = doc(db, 'kb_user_secrets', uid);
  const snap = await getDoc(secretRef);
  const data = snap.exists() ? snap.data() : null;
  const hash = typeof data?.fundPasswordHash === 'string' ? data.fundPasswordHash : '';
  if (!hash) {
    throw new ApiError(400, 'FUND_PASSWORD_NOT_SET', 'Please set your 6-digit fund password first.');
  }
  const now = Date.now();
  const lockedUntil = Number(data?.lockedUntilMs ?? 0);
  if (lockedUntil > now) {
    return { ok: false, lockedMinutes: Math.ceil((lockedUntil - now) / 60_000) };
  }
  const ok = await bcrypt.compare(candidatePin, hash);
  if (ok) {
    if (Number(data?.failedAttempts ?? 0) > 0 || lockedUntil > 0) {
      await setDoc(secretRef, {
        uid,
        fundPasswordHash: hash,
        failedAttempts: 0,
        lockedUntilMs: null,
        updatedAt: serverTimestamp(),
      });
    }
    return { ok: true };
  }
  const nextAttempts = Number(data?.failedAttempts ?? 0) + 1;
  const shouldLock = nextAttempts >= FUND_PW_MAX_ATTEMPTS;
  await setDoc(secretRef, {
    uid,
    fundPasswordHash: hash,
    failedAttempts: shouldLock ? 0 : nextAttempts,
    lockedUntilMs: shouldLock ? now + FUND_PW_LOCK_MS : null,
    updatedAt: serverTimestamp(),
  });
  if (shouldLock) return { ok: false, lockedMinutes: 15 };
  return { ok: false, remaining: FUND_PW_MAX_ATTEMPTS - nextAttempts };
}

async function loadSettingsDirect() {
  const snap = await getDoc(doc(db, 'kb_settings', 'global'));
  if (!snap.exists()) return { ...DEFAULT_CLIENT_SETTINGS };
  return { ...DEFAULT_CLIENT_SETTINGS, ...(snap.data() as Partial<typeof DEFAULT_CLIENT_SETTINGS>) };
}

function isPlanPaid(plan: DocumentData | KbPlan | null | undefined): boolean {
  return Boolean(
    plan &&
      plan.isActive === true &&
      typeof plan.depositCents === 'number' &&
      Number.isInteger(plan.depositCents) &&
      plan.depositCents > 0
  );
}

// ---------------------------------------------------------------------------
// User Actions
// ---------------------------------------------------------------------------
export async function registerUserProfile(payload: {
  name: string;
  phone: string;
  invitationCode?: string;
  fundPassword?: string;
  preferredLanguage: 'pt' | 'en';
}) {
  return runWithFallback(
    () => apiPost<{ user: Record<string, unknown>; alreadyRegistered: boolean }>('/api/users/register', payload),
    async () => {
      const user = requireSignedInUser();
      const name = payload.name.trim();
      const phone = payload.phone.trim();
      const inviteCode = (payload.invitationCode ?? '').trim().toUpperCase();
      const fundPassword = (payload.fundPassword ?? '').trim();
      if (name.length < 2 || name.length > 120) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Name must be between 2 and 120 characters.');
      }
      if (!/^\+?[0-9]{8,20}$/.test(phone)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Phone must be 8–20 digits (optional +).');
      }
      if (fundPassword && !/^\d{6}$/.test(fundPassword)) {
        throw new ApiError(400, 'INVALID_FUND_PASSWORD', 'Fund password must be exactly 6 digits.');
      }

      const existingSnap = await getDoc(doc(db, 'kb_users', user.uid));
      if (existingSnap.exists()) {
        return { user: existingSnap.data() as Record<string, unknown>, alreadyRegistered: true };
      }

      let inviter: { ownerUid: string; ownerCode: string; ownerDisplayName: string; ancestorIds: string[] } | null = null;
      if (inviteCode) {
        if (!/^[A-Z0-9]{6,12}$/.test(inviteCode)) {
          throw new ApiError(400, 'INVALID_INVITE_CODE', 'Invitation code format is invalid.');
        }
        const codeSnap = await getDoc(doc(db, 'kb_invite_codes', inviteCode));
        if (!codeSnap.exists()) {
          throw new ApiError(404, 'INVITE_CODE_NOT_FOUND', 'Invitation code not found.');
        }
        const cd = codeSnap.data();
        if (cd.ownerUid === user.uid) {
          throw new ApiError(400, 'SELF_INVITE', 'You cannot use your own invitation code.');
        }
        inviter = {
          ownerUid: String(cd.ownerUid),
          ownerCode: String(cd.ownerCode),
          ownerDisplayName: String(cd.ownerDisplayName),
          ancestorIds: Array.isArray(cd.ancestorIds) ? cd.ancestorIds.map(String) : [],
        };
      }

      const ancestorIds = inviter ? [inviter.ownerUid, ...inviter.ancestorIds].slice(0, 3) : [];
      const phoneDigits = phone.replace(/^\+/, '');
      const fundHash = fundPassword ? await bcrypt.hash(fundPassword, 10) : null;

      for (let attempt = 0; attempt < 3; attempt++) {
        const myInviteCode = randomInviteCode();
        try {
          const userCode = await runTransaction(db, async (tx) => {
            const counterRef = doc(db, 'kb_counters', 'users');
            const counterSnap = await tx.get(counterRef);
            const prevSeq = counterSnap.exists() ? Number(counterSnap.data().seq ?? 0) : 0;
            const nextSeq = prevSeq < MIN_USER_CODE_SEQ ? MIN_USER_CODE_SEQ : prevSeq + 1;
            const code = formatUserCode(nextSeq);

            if (counterSnap.exists()) {
              tx.update(counterRef, { seq: nextSeq, updatedAt: serverTimestamp() });
            } else {
              tx.set(counterRef, { seq: MIN_USER_CODE_SEQ, updatedAt: serverTimestamp() });
            }
            tx.set(doc(db, 'kb_unique_phones', phoneDigits), {
              userId: user.uid,
              createdAt: serverTimestamp(),
            });
            tx.set(doc(db, 'kb_invite_codes', myInviteCode), {
              code: myInviteCode,
              ownerUid: user.uid,
              ownerCode: code,
              ownerDisplayName: maskDisplayName(name),
              ancestorIds,
              createdAt: serverTimestamp(),
            });
            tx.set(doc(db, 'kb_wallets', user.uid), {
              userId: user.uid,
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
              updatedAt: serverTimestamp(),
            });
            if (fundHash) {
              tx.set(doc(db, 'kb_user_secrets', user.uid), {
                uid: user.uid,
                fundPasswordHash: fundHash,
                failedAttempts: 0,
                lockedUntilMs: null,
                updatedAt: serverTimestamp(),
              });
            }
            tx.set(doc(db, 'kb_users', user.uid), {
              uid: user.uid,
              userCode: code,
              name,
              phone,
              email: user.email!.toLowerCase(),
              avatarKey: 'default',
              invitationCode: myInviteCode,
              invitedBy: inviter ? inviter.ownerUid : null,
              invitedByCode: inviter ? inviteCode : null,
              ancestorIds,
              currentPlan: 'NONE',
              planEffectiveDate: serverTimestamp(),
              internStartedAt: null,
              internExpiresAt: null,
              completedTasksCount: 0,
              approvedTasksCount: 0,
              rejectedTasksCount: 0,
              hasFundPassword: false,
              savedWithdrawNetwork: null,
              savedWithdrawAddress: null,
              role: 'user',
              status: 'active',
              preferredLanguage: payload.preferredLanguage,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            if (inviter) {
              tx.set(doc(db, 'kb_invitations', user.uid), {
                inviterId: inviter.ownerUid,
                inviterCode: inviter.ownerCode,
                inviterName: inviter.ownerDisplayName,
                inviterL2Id: ancestorIds[1] ?? null,
                inviterL3Id: ancestorIds[2] ?? null,
                ancestorIds,
                invitedUserId: user.uid,
                invitedUserCode: code,
                invitedDisplayName: maskDisplayName(name),
                invitedPlan: 'NONE',
                totalRechargeCents: 0,
                rechargeCount: 0,
                firstChargeDone: false,
                rewardCents: 0,
                rewardStatus: 'pending',
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
            return code;
          });

          if (fundHash) {
            await updateDoc(doc(db, 'kb_users', user.uid), {
              hasFundPassword: true,
              updatedAt: serverTimestamp(),
            });
          }
          const created = await getDoc(doc(db, 'kb_users', user.uid));
          return { user: (created.data() as Record<string, unknown>) ?? { userCode }, alreadyRegistered: false };
        } catch (err) {
          if (attempt < 2 && (err as { code?: string })?.code === 'aborted') continue;
          if (isPermissionOrExistsError(err)) {
            throw new ApiError(409, 'PHONE_EXISTS', 'This phone number is already registered or data is invalid.');
          }
          throw err;
        }
      }
      throw new ApiError(500, 'REGISTER_FAILED', 'Could not complete registration. Please try again.');
    }
  );
}

export async function setFundPassword(payload: { currentFundPassword?: string; newFundPassword: string }) {
  return runWithFallback(
    () => apiPost<{ ok: boolean }>('/api/fund-password/set', payload),
    async () => {
      const user = requireSignedInUser();
      if (!/^\d{6}$/.test(payload.newFundPassword)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Fund password must be exactly 6 digits.');
      }
      const secretSnap = await getDoc(doc(db, 'kb_user_secrets', user.uid));
      if (secretSnap.exists() && secretSnap.data().fundPasswordHash) {
        const current = payload.currentFundPassword ?? '';
        if (!/^\d{6}$/.test(current)) {
          throw new ApiError(400, 'CURRENT_REQUIRED', 'Enter your current 6-digit fund password.');
        }
        const check = await verifyFundPasswordDirect(user.uid, current);
        if (check.ok === false) {
          if (check.lockedMinutes) {
            throw new ApiError(423, 'FUND_PASSWORD_LOCKED', `Locked. Try again in ${check.lockedMinutes} min.`);
          }
          throw new ApiError(403, 'INVALID_FUND_PASSWORD', `Incorrect password. ${check.remaining} attempt(s) left.`);
        }
      }
      const hash = await bcrypt.hash(payload.newFundPassword, 10);
      const batch = writeBatch(db);
      batch.set(doc(db, 'kb_user_secrets', user.uid), {
        uid: user.uid,
        fundPasswordHash: hash,
        failedAttempts: 0,
        lockedUntilMs: null,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'kb_users', user.uid), {
        hasFundPassword: true,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      return { ok: true };
    }
  );
}

function classifyFsVipError(
  err: unknown,
  ctx: {
    emailVerified: boolean;
    isIntern: boolean;
    userCode?: string;
    status?: string;
    oldPlan?: string;
    toPlan: string;
    oldBalInt?: boolean;
    oldRechInt?: boolean;
    oldVipInt?: boolean;
    depositInt?: boolean;
    oldPlanPaid?: boolean;
  }
): string {
  const code = String((err as { code?: string } | null)?.code || '').toLowerCase();
  if (code === 'failed-precondition') return 'E-FS-PRECOND';
  if (code === 'already-exists') return 'E-FS-EXISTS';
  if (!ctx.emailVerified) return 'E-FS-UNVER';
  if (ctx.status && ctx.status !== 'active') return 'E-FS-USTAT';
  if (ctx.userCode !== undefined && !/^KB ?[0-9]{6}$/.test(ctx.userCode)) return 'E-FS-UCODE';
  if (ctx.isIntern) return 'E-FS-IPERM';
  if (ctx.depositInt === false) return 'E-FS-PTYPE';
  if (ctx.oldBalInt === false) return 'E-FS-WBALT';
  if (ctx.oldRechInt === false) return 'E-FS-WRECT';
  if (ctx.oldVipInt === false) return 'E-FS-WVIPT';
  if (ctx.oldPlan && ctx.oldPlan === ctx.toPlan) return 'E-FS-SAME';
  if (ctx.oldPlanPaid) return 'E-FS-PPAID';
  return 'E-FS-PERM';
}

export async function activateVipPlan(toPlan: string) {
  return runWithFallback(
    () =>
      apiPost<{ ok: boolean; plan: string; balanceCents: number; lockedVipCents?: number; deductedCents?: number }>(
        '/api/plans/activate',
        { toPlan }
      ),
    async () => {
      const user = requireSignedInUser();
      const cleanCode = toPlan.trim().toUpperCase();
      if (!/^[A-Z0-9]{2,8}$/.test(cleanCode) || cleanCode === 'NONE') {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid plan code.');
      }

      const runPostSync = async (
        nextPlan: string,
        invitedBy: unknown,
        notifId: string,
        notifPayload: Record<string, unknown>
      ) => {
        try {
          await setDoc(doc(db, 'kb_notifications', notifId), {
            ...notifPayload,
            createdAt: serverTimestamp(),
          });
        } catch (postErr) {
          console.warn('[VIP_POST_NOTIF_SKIP]', { plan: nextPlan, code: (postErr as { code?: string })?.code });
        }
        if (invitedBy) {
          try {
            const invRef = doc(db, 'kb_invitations', user.uid);
            const invSnap = await getDoc(invRef).catch(() => null);
            if (invSnap?.exists()) {
              await updateDoc(invRef, {
                invitedPlan: nextPlan,
                updatedAt: serverTimestamp(),
              });
            }
          } catch (postErr) {
            console.warn('[VIP_POST_INV_SKIP]', { plan: nextPlan, code: (postErr as { code?: string })?.code });
          }
        }
      };

      const diagCtx: Parameters<typeof classifyFsVipError>[1] = {
        emailVerified: isAccountVerified(user),
        isIntern: cleanCode === 'INTERN',
        toPlan: cleanCode,
      };

      if (cleanCode === 'INTERN') {
        let result: {
          oldBal: number;
          oldPlanCode: string;
          userCode: string;
          name: string;
          invitedBy: unknown;
        };
        try {
          result = await runTransaction(db, async (tx) => {
            const userRef = doc(db, 'kb_users', user.uid);
            const walletRef = doc(db, 'kb_wallets', user.uid);
            const internRef = doc(db, 'kb_plans', 'INTERN');
            const [userSnap, walletSnap, internSnap] = await Promise.all([
              tx.get(userRef),
              tx.get(walletRef),
              tx.get(internRef),
            ]);
            if (!userSnap.exists() || userSnap.data().status !== 'active') {
              throw new ApiError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
            }
            if (!walletSnap.exists()) {
              throw new ApiError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
            }
            if (!internSnap.exists() || internSnap.data().isActive !== true) {
              throw new ApiError(404, 'PLAN_NOT_FOUND', 'Intern VIP is currently unavailable.');
            }
            const uData = userSnap.data();
            const wData = walletSnap.data();
            diagCtx.status = String(uData.status ?? '');
            diagCtx.userCode = String(uData.userCode ?? '');
            diagCtx.oldPlan = String(uData.currentPlan || 'NONE');
            if (uData.internStartedAt || uData.internExpiresAt) {
              throw new ApiError(400, 'INTERN_ALREADY_USED', 'You have already activated the 90-day Intern VIP once.');
            }
            const oldPlanCode = String(uData.currentPlan || 'NONE');
            const allowedStart = new Set<string>(['NONE', 'INTERN', ...LEGACY_PLAN_CODES]);
            if (!allowedStart.has(oldPlanCode)) {
              throw new ApiError(
                400,
                'ALREADY_HAS_ACTIVE_VIP',
                `You already have an active VIP (${oldPlanCode}). Only one VIP can be active at a time.`
              );
            }

            const oldBal = Math.max(0, Math.round(Number(wData.balanceCents ?? 0)));
            const expiresAt = Timestamp.fromMillis(Date.now() + INTERN_DURATION_DAYS * 86_400_000);
            tx.update(userRef, {
              currentPlan: 'INTERN',
              planEffectiveDate: serverTimestamp(),
              internStartedAt: serverTimestamp(),
              internExpiresAt: expiresAt,
              updatedAt: serverTimestamp(),
            });
            return {
              oldBal,
              oldPlanCode,
              userCode: String(uData.userCode ?? ''),
              name: String(uData.name ?? ''),
              invitedBy: uData.invitedBy ?? null,
            };
          });
        } catch (err) {
          if (err instanceof ApiError) throw err;
          if (isPermissionOrExistsError(err)) {
            const tag = classifyFsVipError(err, diagCtx);
            console.error('[VIP_DENIED]', { tag, plan: cleanCode, from: diagCtx.oldPlan, code: (err as { code?: string })?.code });
            throw new ApiError(403, 'VIP_ACTIVATION_DENIED', `Could not activate Intern VIP [${tag}].`);
          }
          throw err;
        }

        await runPostSync('INTERN', result.invitedBy, `ntf_intern_${user.uid}`, {
          audience: 'admins',
          targetUserId: null,
          senderUserId: user.uid,
          type: 'vip_activated',
          title: `Intern VIP Activated: ${result.userCode}`,
          titlePt: `VIP Interno Ativado: ${result.userCode}`,
          message: `${result.name} activated Intern VIP (free, valid ${INTERN_DURATION_DAYS} days).`,
          messagePt: `${result.name} ativou o VIP Interno (gratuito, válido ${INTERN_DURATION_DAYS} dias).`,
          data: {
            requestId: user.uid,
            userId: user.uid,
            userCode: result.userCode,
            fromPlan: result.oldPlanCode,
            toPlan: 'INTERN',
            depositCents: 0,
            durationDays: INTERN_DURATION_DAYS,
          },
          isRead: false,
        });

        return { ok: true, plan: 'INTERN', balanceCents: result.oldBal, lockedVipCents: 0, deductedCents: 0 };
      }

      const txId = newId('txv');
      let result: {
        newBal: number;
        newVipDeposit: number;
        depositCents: number;
        oldPlanCode: string;
        userCode: string;
        name: string;
        invitedBy: unknown;
      };
      try {
        result = await runTransaction(db, async (tx) => {
          const userRef = doc(db, 'kb_users', user.uid);
          const walletRef = doc(db, 'kb_wallets', user.uid);
          const targetPlanRef = doc(db, 'kb_plans', cleanCode);

          const [userSnap, walletSnap, targetPlanSnap] = await Promise.all([
            tx.get(userRef),
            tx.get(walletRef),
            tx.get(targetPlanRef),
          ]);
          if (!userSnap.exists() || userSnap.data().status !== 'active') {
            throw new ApiError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
          }
          if (!walletSnap.exists()) {
            throw new ApiError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
          }
          if (!targetPlanSnap.exists() || targetPlanSnap.data().isActive !== true) {
            throw new ApiError(404, 'PLAN_NOT_FOUND', 'VIP package not found or inactive.');
          }
          const uData = userSnap.data();
          const wData = walletSnap.data();
          const pData = targetPlanSnap.data();
          const oldPlanCode = String(uData.currentPlan || 'NONE');

          diagCtx.status = String(uData.status ?? '');
          diagCtx.userCode = String(uData.userCode ?? '');
          diagCtx.oldPlan = oldPlanCode;
          diagCtx.depositInt = typeof pData.depositCents === 'number' && Number.isInteger(pData.depositCents);
          diagCtx.oldBalInt = typeof wData.balanceCents === 'number' && Number.isInteger(wData.balanceCents);
          diagCtx.oldRechInt =
            wData.rechargeBalanceCents === undefined ||
            wData.rechargeBalanceCents === null ||
            (typeof wData.rechargeBalanceCents === 'number' && Number.isInteger(wData.rechargeBalanceCents));
          diagCtx.oldVipInt =
            wData.vipActivatedDepositCents === undefined ||
            wData.vipActivatedDepositCents === null ||
            (typeof wData.vipActivatedDepositCents === 'number' && Number.isInteger(wData.vipActivatedDepositCents));

          if (!isPlanPaid(pData)) {
            throw new ApiError(400, 'INVALID_VIP_PLAN', 'This level cannot be activated as a paid VIP.');
          }
          if (oldPlanCode === cleanCode) {
            throw new ApiError(400, 'ALREADY_ON_PLAN', 'You already have this VIP active.');
          }

          if (
            oldPlanCode === 'INTERN' &&
            isInternPlanActive({
              currentPlan: 'INTERN',
              internStartedAt: uData.internStartedAt,
              internExpiresAt: uData.internExpiresAt,
            })
          ) {
            throw new ApiError(
              400,
              'ALREADY_HAS_ACTIVE_VIP',
              'You already have an active Intern VIP. Only one VIP can be active at a time.'
            );
          }

          let oldPlanData: DocumentData | null = null;
          if (
            oldPlanCode &&
            oldPlanCode !== 'NONE' &&
            oldPlanCode !== 'INTERN' &&
            !(LEGACY_PLAN_CODES as readonly string[]).includes(oldPlanCode)
          ) {
            const oldSnap = await tx.get(doc(db, 'kb_plans', oldPlanCode)).catch(() => null);
            if (oldSnap?.exists()) oldPlanData = oldSnap.data();
          }
          const oldPlanPaid = Boolean(oldPlanData && isPlanPaid(oldPlanData));
          diagCtx.oldPlanPaid = oldPlanPaid;
          if (oldPlanPaid) {
            throw new ApiError(
              400,
              'ALREADY_HAS_ACTIVE_VIP',
              `You already have an active VIP (${oldPlanCode}). Only one VIP can be active at a time.`
            );
          }

          const depositCents = Math.round(Number(pData.depositCents));
          const oldBal = Math.max(0, Math.round(Number(wData.balanceCents ?? 0)));
          const oldRech = Math.max(0, Math.round(Number(wData.rechargeBalanceCents ?? 0)));
          const oldVipDeposit = Math.max(0, Math.round(Number(wData.vipActivatedDepositCents ?? 0)));
          const totalAvailable = oldBal + oldRech;
          if (totalAvailable < depositCents) {
            throw new ApiError(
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
          const sourceAccount = fromBal > 0 ? 'withdrawable' : 'recharge';

          tx.update(walletRef, {
            balanceCents: newBal,
            rechargeBalanceCents: newRech,
            vipActivatedDepositCents: newVipDeposit,
            lastVipTxId: txId,
            updatedAt: serverTimestamp(),
          });
          tx.update(userRef, {
            currentPlan: cleanCode,
            planEffectiveDate: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          tx.set(doc(db, 'kb_transactions', txId), {
            userId: user.uid,
            userCode: String(uData.userCode),
            type: 'vip_activation',
            account: sourceAccount,
            amountCents: -depositCents,
            balanceBeforeCents: totalAvailable,
            balanceAfterCents: totalAfter,
            referenceId: cleanCode,
            adminId: null,
            reason: `Activated ${cleanCode} VIP — USDT ${formatCents(depositCents)} locked as Work Security Deposit`,
            createdAt: serverTimestamp(),
          });
          return {
            newBal,
            newVipDeposit,
            depositCents,
            oldPlanCode,
            userCode: String(uData.userCode ?? ''),
            name: String(uData.name ?? ''),
            invitedBy: uData.invitedBy ?? null,
          };
        });
      } catch (err) {
        if (err instanceof ApiError) throw err;
        if (isPermissionOrExistsError(err)) {
          const tag = classifyFsVipError(err, diagCtx);
          console.error('[VIP_DENIED]', { tag, plan: cleanCode, from: diagCtx.oldPlan, code: (err as { code?: string })?.code });
          throw new ApiError(403, 'VIP_ACTIVATION_DENIED', `Could not activate VIP [${tag}].`);
        }
        throw err;
      }

      await runPostSync(cleanCode, result.invitedBy, `ntf_vip_${txId}`, {
        audience: 'admins',
        targetUserId: null,
        senderUserId: user.uid,
        type: 'vip_activated',
        title: `VIP Activated: ${result.userCode} → ${cleanCode}`,
        titlePt: `VIP Ativado: ${result.userCode} → ${cleanCode}`,
        message: `${result.name} activated ${cleanCode} (USDT ${formatCents(result.depositCents)} locked as VIP security deposit).`,
        messagePt: `${result.name} ativou o ${cleanCode} (USDT ${formatCents(result.depositCents)} retido como depósito de segurança VIP).`,
        data: {
          requestId: txId,
          userId: user.uid,
          userCode: result.userCode,
          fromPlan: result.oldPlanCode,
          toPlan: cleanCode,
          depositCents: result.depositCents,
        },
        isRead: false,
      });

      return {
        ok: true,
        plan: cleanCode,
        balanceCents: result.newBal,
        lockedVipCents: result.newVipDeposit,
        deductedCents: result.depositCents,
      };
    }
  );
}

export async function unlockInternBalance() {
  return runWithFallback(
    () => apiPost<{ ok: boolean; unlockedCents: number; balanceCents: number }>('/api/wallet/unlock-intern', {}),
    async () => {
      const user = requireSignedInUser();
      const txId = newId('txu');
      const result = await runTransaction(db, async (tx) => {
        const userRef = doc(db, 'kb_users', user.uid);
        const walletRef = doc(db, 'kb_wallets', user.uid);
        const [userSnap, walletSnap] = await Promise.all([tx.get(userRef), tx.get(walletRef)]);
        if (!userSnap.exists() || userSnap.data().status !== 'active') {
          throw new ApiError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
        }
        if (!walletSnap.exists()) {
          throw new ApiError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
        }
        const uData = userSnap.data();
        if (
          !hasInternExpired({
            internStartedAt: uData.internStartedAt,
            internExpiresAt: uData.internExpiresAt,
          })
        ) {
          throw new ApiError(400, 'INTERN_NOT_MATURED', `Intern VIP earnings can only be released after ${INTERN_DURATION_DAYS} days.`);
        }
        const wData = walletSnap.data();
        const locked = Number(wData.internLockedCents ?? 0);
        if (locked <= 0) {
          throw new ApiError(400, 'NOTHING_TO_UNLOCK', 'No locked Intern VIP balance available to release.');
        }
        const before = Number(wData.balanceCents ?? 0);
        const after = before + locked;
        tx.update(walletRef, {
          balanceCents: after,
          internLockedCents: 0,
          lastInternUnlockTxId: txId,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'kb_transactions', txId), {
          userId: user.uid,
          userCode: String(uData.userCode),
          type: 'intern_unlock',
          account: 'withdrawable',
          amountCents: locked,
          balanceBeforeCents: before,
          balanceAfterCents: after,
          referenceId: 'INTERN',
          adminId: null,
          reason: `Released ${INTERN_DURATION_DAYS}-day Intern VIP earnings to Withdrawable Balance`,
          createdAt: serverTimestamp(),
        });
        return { unlockedCents: locked, balanceCents: after };
      });
      return { ok: true, ...result };
    }
  );
}

export async function openTaskLink(taskId: string) {
  return runWithFallback(
    () => apiPost<{ ok: boolean; openedAt: string; dayKey: string }>('/api/tasks/open', { taskId }),
    async () => {
      const user = requireSignedInUser();
      const dayKey = todayUtcKey();
      const openId = `${user.uid}__${taskId}__${dayKey}`;
      const countId = `${user.uid}__${dayKey}`;
      const openRef = doc(db, 'kb_task_opens', openId);

      // If already opened today, return immediately.
      try {
        const existing = await getDoc(openRef);
        if (existing.exists()) {
          const ts = existing.data().openedAt;
          const iso = ts?.toDate ? ts.toDate().toISOString() : new Date().toISOString();
          return { ok: true, openedAt: iso, dayKey };
        }
      } catch {
        // Non-existent doc triggers rule check on resource.data; proceed to validate & create.
      }

      const [userSnap, countListSnap] = await Promise.all([
        getDoc(doc(db, 'kb_users', user.uid)),
        getDocs(query(collection(db, 'kb_daily_task_counts'), where('userId', '==', user.uid), limit(20))),
      ]);
      if (!userSnap.exists() || userSnap.data().status !== 'active') {
        throw new ApiError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
      }
      const uData = userSnap.data();
      const planCode = String(uData.currentPlan || 'NONE');
      const planSnap =
        planCode && planCode !== 'NONE'
          ? await getDoc(doc(db, 'kb_plans', planCode)).catch(() => null)
          : null;
      const planData = planSnap?.exists() ? planSnap.data() : null;
      const isInternActiveNow =
        planCode === 'INTERN' &&
        planData?.isActive === true &&
        isInternPlanActive({
          currentPlan: planCode,
          internStartedAt: uData.internStartedAt,
          internExpiresAt: uData.internExpiresAt,
        });
      if (!planData || (!isPlanPaid(planData) && !isInternActiveNow)) {
        if (planCode === 'INTERN' && uData.internStartedAt) {
          throw new ApiError(403, 'INTERN_EXPIRED', 'Your 90-day Intern VIP period has ended.');
        }
        throw new ApiError(403, 'VIP_REQUIRED', 'Activate Intern VIP or a VIP package to unlock video links.');
      }

      const existingCountDoc = countListSnap.docs.find((d) => d.id === countId);
      const currentCount = existingCountDoc ? Number(existingCountDoc.data().count ?? 0) : 0;
      const dailyLimit = Number(planData.dailyTasks ?? 1);
      if (currentCount >= dailyLimit) {
        throw new ApiError(400, 'DAILY_LIMIT_REACHED', `Daily limit of ${dailyLimit} tasks reached for today.`);
      }

      try {
        await setDoc(openRef, {
          userId: user.uid,
          taskId,
          dayKey,
          openedAt: serverTimestamp(),
        });
      } catch (err) {
        if (!isPermissionOrExistsError(err)) throw err;
        try {
          const existing = await getDoc(openRef);
          if (existing.exists()) {
            const ts = existing.data().openedAt;
            const iso = ts?.toDate ? ts.toDate().toISOString() : new Date().toISOString();
            return { ok: true, openedAt: iso, dayKey };
          }
        } catch {
          throw new ApiError(403, 'VIP_REQUIRED', 'Unable to open link. Check your active VIP plan and daily limit.');
        }
        throw err;
      }
      return { ok: true, openedAt: new Date().toISOString(), dayKey };
    }
  );
}

export async function submitTaskProof(payload: {
  taskId: string;
  proofImageUrl: string;
  proofSha256: string;
  rating: number;
}) {
  return runWithFallback(
    () => apiPost<{ ok: boolean; id: string; status: string; elapsedSeconds: number }>('/api/tasks/submit', payload),
    async () => {
      const user = requireSignedInUser();
      const rating = Math.round(Number(payload.rating));
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        throw new ApiError(400, 'INVALID_RATING', 'Please leave a 1 to 5 star rating before submitting.');
      }
      const dayKey = todayUtcKey();
      const subId = `${user.uid}__${payload.taskId}__${dayKey}`;
      const countId = `${user.uid}__${dayKey}`;

      const [userSnap, taskSnap, countListSnap, todaySubsSnap] = await Promise.all([
        getDoc(doc(db, 'kb_users', user.uid)),
        getDoc(doc(db, 'kb_tasks', payload.taskId)).catch(() => null),
        getDocs(query(collection(db, 'kb_daily_task_counts'), where('userId', '==', user.uid), limit(20))),
        getDocs(query(collection(db, 'kb_task_submissions'), where('userId', '==', user.uid), where('dayKey', '==', dayKey), limit(100))),
      ]);

      if (!userSnap.exists() || userSnap.data().status !== 'active') {
        throw new ApiError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
      }
      const uData = userSnap.data();
      const planCode = String(uData.currentPlan || 'NONE');
      const planSnap =
        planCode && planCode !== 'NONE'
          ? await getDoc(doc(db, 'kb_plans', planCode)).catch(() => null)
          : null;
      const planData = planSnap?.exists() ? planSnap.data() : null;
      const isInternActiveNow =
        planCode === 'INTERN' &&
        planData?.isActive === true &&
        isInternPlanActive({
          currentPlan: planCode,
          internStartedAt: uData.internStartedAt,
          internExpiresAt: uData.internExpiresAt,
        });
      if (!planData || (!isPlanPaid(planData) && !isInternActiveNow)) {
        if (planCode === 'INTERN' && uData.internStartedAt) {
          throw new ApiError(403, 'INTERN_EXPIRED', 'Your 90-day Intern VIP period has ended.');
        }
        throw new ApiError(403, 'VIP_REQUIRED', 'Activate Intern VIP or a VIP package before submitting tasks.');
      }
      if (!taskSnap || !taskSnap.exists() || taskSnap.data().isActive !== true) {
        throw new ApiError(404, 'TASK_NOT_FOUND', 'This task is no longer available.');
      }
      const tData = taskSnap.data();
      if (todaySubsSnap.docs.some((d) => d.id === subId)) {
        throw new ApiError(409, 'ALREADY_SUBMITTED', 'You already submitted this task today.');
      }

      let openSnap;
      try {
        openSnap = await getDoc(doc(db, 'kb_task_opens', subId));
      } catch {
        openSnap = null;
      }
      if (!openSnap || !openSnap.exists() || !openSnap.data().openedAt) {
        throw new ApiError(400, 'LINK_NOT_OPENED', 'Please click Open Link and complete the task before submitting.');
      }

      const existingCountDoc = countListSnap.docs.find((d) => d.id === countId);
      const currentCount = existingCountDoc ? Number(existingCountDoc.data().count ?? 0) : 0;
      const dailyLimit = Number(planData.dailyTasks ?? 1);
      if (currentCount >= dailyLimit) {
        throw new ApiError(400, 'DAILY_LIMIT_REACHED', `Daily limit of ${dailyLimit} tasks reached.`);
      }

      const rewardCents = Number(planData.rewardPerTaskCents);
      const openedAt = openSnap.data().openedAt;
      const openedMs = openedAt?.toMillis ? openedAt.toMillis() : Date.now();
      const elapsedSeconds = Math.max(0, Math.floor((Date.now() - openedMs) / 1000));

      const batch = writeBatch(db);
      batch.set(doc(db, 'kb_unique_proof_hashes', payload.proofSha256.toLowerCase()), {
        sourceType: 'task_submission',
        sourceId: subId,
        userId: user.uid,
        createdAt: serverTimestamp(),
      });
      if (existingCountDoc) {
        batch.update(doc(db, 'kb_daily_task_counts', countId), {
          count: currentCount + 1,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'kb_daily_task_counts', countId), {
          userId: user.uid,
          dayKey,
          count: 1,
          updatedAt: serverTimestamp(),
        });
      }
      batch.set(doc(db, 'kb_task_submissions', subId), {
        userId: user.uid,
        userCode: String(uData.userCode),
        userName: String(uData.name),
        taskId: payload.taskId,
        taskTitle: String(tData.title),
        network: String(tData.network),
        actionType: String(tData.actionType),
        taskLinkUrl: String(tData.linkUrl),
        dayKey,
        rewardCents,
        linkOpenedAt: openedAt,
        elapsedSeconds,
        proofImageUrl: payload.proofImageUrl,
        proofSha256: payload.proofSha256.toLowerCase(),
        rating,
        isInternReward: planCode === 'INTERN',
        status: 'pending',
        adminId: null,
        adminNote: null,
        reviewedAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      try {
        await batch.commit();
      } catch (err) {
        if (isPermissionOrExistsError(err)) {
          throw new ApiError(
            409,
            'DUPLICATE_PROOF',
            'This screenshot has already been used or the submission is duplicated. Please upload a fresh proof.'
          );
        }
        throw err;
      }
      return { ok: true, id: subId, status: 'pending', elapsedSeconds };
    }
  );
}

export async function submitRechargeRequest(payload: {
  amount: string | number;
  amountSent: string | number;
  method: ActiveUsdtMethod;
  transactionId: string;
  proofImageUrl: string;
  proofSha256: string;
}) {
  return runWithFallback(
    () =>
      apiPost<{ ok: boolean; id: string; status: string }>('/api/recharges/submit', {
        ...payload,
        txHash: payload.transactionId,
      }),
    async () => {
      const user = requireSignedInUser();
      if (payload.method !== 'USDT-BEP20' && payload.method !== 'USDT-POL') {
        throw new ApiError(400, 'INVALID_METHOD', 'Only USDT-BEP20 and USDT-POL (Polygon) are supported.');
      }
      if (!isValidTransactionId(payload.transactionId)) {
        throw new ApiError(400, 'INVALID_TX_ID', 'Transaction ID must be 4–120 letters, numbers, dots, hyphens, or underscores.');
      }
      const txId = normalizeTransactionId(payload.transactionId);
      const amountCents = parseUsdtInputToCents(String(payload.amount));
      const amountSentCents = parseUsdtInputToCents(String(payload.amountSent));
      if (amountCents === null || amountSentCents === null || amountSentCents <= 0) {
        throw new ApiError(400, 'INVALID_AMOUNT', 'Invalid USDT amount.');
      }
      const [userSnap, settings] = await Promise.all([
        getDoc(doc(db, 'kb_users', user.uid)),
        loadSettingsDirect(),
      ]);
      if (!userSnap.exists() || userSnap.data().status !== 'active') {
        throw new ApiError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
      }
      const minCents =
        payload.method === 'USDT-BEP20' ? settings.minRechargeBep20Cents : getMinRechargePolCents(settings);
      const maxCents =
        payload.method === 'USDT-BEP20' ? settings.maxRechargeBep20Cents : getMaxRechargePolCents(settings);
      if (amountCents < minCents || amountCents > maxCents) {
        throw new ApiError(
          400,
          'AMOUNT_OUT_OF_RANGE',
          `Amount must be between USDT ${formatCents(minCents)} and USDT ${formatCents(maxCents)}.`
        );
      }
      const uData = userSnap.data();
      const walletAddressShown = payload.method === 'USDT-BEP20' ? settings.bep20Address : getPolAddress(settings);
      const requestId = newId('rch');
      const notifId = newId('ntf');
      const sha = payload.proofSha256.toLowerCase();

      const batch = writeBatch(db);
      batch.set(doc(db, 'kb_unique_tx_hashes', txId), {
        sourceType: 'recharge',
        sourceId: requestId,
        network: payload.method,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, 'kb_unique_proof_hashes', sha), {
        sourceType: 'recharge',
        sourceId: requestId,
        userId: user.uid,
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, 'kb_recharge_requests', requestId), {
        userId: user.uid,
        userCode: String(uData.userCode),
        userName: String(uData.name),
        userPhone: String(uData.phone),
        amountCents,
        amountSentCents,
        method: payload.method,
        walletAddressShown,
        txHash: txId,
        proofImageUrl: payload.proofImageUrl,
        proofSha256: sha,
        status: 'pending',
        adminId: null,
        adminNote: null,
        reviewedAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'kb_notifications', notifId), {
        audience: 'admins',
        targetUserId: null,
        senderUserId: user.uid,
        type: 'recharge_request',
        title: `New Recharge: USDT ${formatCents(amountCents)}`,
        titlePt: `Novo Carregamento: USDT ${formatCents(amountCents)}`,
        message: `${uData.userCode} (${uData.name}) submitted ${payload.method} recharge (ID: ${txId}).`,
        messagePt: `${uData.userCode} (${uData.name}) submeteu carregamento ${payload.method} (ID: ${txId}).`,
        data: {
          requestId,
          userId: user.uid,
          userCode: String(uData.userCode),
          amountCents,
          amountSentCents,
          method: payload.method,
        },
        isRead: false,
        createdAt: serverTimestamp(),
      });

      try {
        await batch.commit();
      } catch (err) {
        if (isPermissionOrExistsError(err)) {
          throw new ApiError(
            409,
            'DUPLICATE_TX_ID',
            'This Transaction ID or payment screenshot has already been submitted. Please use a unique ID and fresh proof.'
          );
        }
        throw err;
      }
      return { ok: true, id: requestId, status: 'pending' };
    }
  );
}

export async function submitWithdrawalRequest(payload: { amount: string | number; fundPassword: string }) {
  return runWithFallback(
    () =>
      apiPost<{ ok: boolean; id: string; status: string; feeCents: number; finalAmountCents: number }>(
        '/api/withdrawals/submit',
        payload
      ),
    async () => {
      const user = requireSignedInUser();
      if (!/^\d{6}$/.test(payload.fundPassword)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Fund password must be exactly 6 digits.');
      }
      const amountCents = parseUsdtInputToCents(String(payload.amount));
      if (amountCents === null || amountCents <= 0) {
        throw new ApiError(400, 'INVALID_AMOUNT', 'Invalid withdrawal amount.');
      }
      const [userSnap, settings] = await Promise.all([
        getDoc(doc(db, 'kb_users', user.uid)),
        loadSettingsDirect(),
      ]);
      if (!userSnap.exists() || userSnap.data().status !== 'active') {
        throw new ApiError(403, 'ACCOUNT_BLOCKED', 'Your account is not active.');
      }
      const uData = userSnap.data();
      if (!uData.savedWithdrawNetwork || !uData.savedWithdrawAddress) {
        throw new ApiError(400, 'NO_WITHDRAW_ADDRESS', 'Please save a USDT withdrawal address first.');
      }
      if (uData.savedWithdrawNetwork !== 'BEP20' && uData.savedWithdrawNetwork !== 'POL') {
        throw new ApiError(
          400,
          'NETWORK_RETIRED',
          'TRC-20 was replaced by POL (Polygon). Please update your saved USDT withdrawal address to BEP20 or POL.'
        );
      }
      if (amountCents < settings.minWithdrawalCents || amountCents > settings.maxWithdrawalCents) {
        throw new ApiError(
          400,
          'AMOUNT_OUT_OF_RANGE',
          `Withdrawal must be between USDT ${formatCents(settings.minWithdrawalCents)} and USDT ${formatCents(settings.maxWithdrawalCents)}.`
        );
      }
      const pwCheck = await verifyFundPasswordDirect(user.uid, payload.fundPassword);
      if (pwCheck.ok === false) {
        if (pwCheck.lockedMinutes) {
          throw new ApiError(423, 'FUND_PASSWORD_LOCKED', `Locked. Wait ${pwCheck.lockedMinutes} min.`);
        }
        throw new ApiError(403, 'INVALID_FUND_PASSWORD', `Wrong fund password. ${pwCheck.remaining} attempt(s) left.`);
      }

      const feeCents = Math.round((amountCents * settings.withdrawalFeeBps) / 10000);
      const finalAmountCents = amountCents - feeCents;
      if (finalAmountCents <= 0) {
        throw new ApiError(400, 'AMOUNT_TOO_SMALL', 'Amount after fee must be positive.');
      }
      const method: ActiveUsdtMethod = uData.savedWithdrawNetwork === 'POL' ? 'USDT-POL' : 'USDT-BEP20';
      const requestId = newId('wdr');
      const freezeTxId = newId('txf');
      const notifId = newId('ntf');
      const nowIso = new Date().toISOString();

      await runTransaction(db, async (tx) => {
        const walletRef = doc(db, 'kb_wallets', user.uid);
        const wSnap = await tx.get(walletRef);
        const before = Number(wSnap.data()?.balanceCents ?? 0);
        const frozen = Number(wSnap.data()?.frozenCents ?? 0);
        if (before < amountCents) {
          throw new ApiError(400, 'INSUFFICIENT_BALANCE', 'Insufficient withdrawable balance.');
        }
        tx.update(walletRef, {
          balanceCents: before - amountCents,
          frozenCents: frozen + amountCents,
          lastWithdrawalId: requestId,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'kb_transactions', freezeTxId), {
          userId: user.uid,
          userCode: String(uData.userCode),
          type: 'withdrawal_freeze',
          account: 'withdrawable',
          amountCents: -amountCents,
          balanceBeforeCents: before,
          balanceAfterCents: before - amountCents,
          referenceId: requestId,
          adminId: null,
          reason: `Frozen for ${method} withdrawal ${requestId}`,
          createdAt: serverTimestamp(),
        });
        tx.set(doc(db, 'kb_withdrawal_requests', requestId), {
          userId: user.uid,
          userCode: String(uData.userCode),
          userName: String(uData.name),
          userPhone: String(uData.phone),
          amountCents,
          feeCents,
          finalAmountCents,
          method,
          withdrawalAddress: String(uData.savedWithdrawAddress),
          fundPasswordVerified: true,
          freezeTxId,
          status: 'pending',
          adminId: null,
          adminTxHash: null,
          adminProofUrl: null,
          adminProofSha256: null,
          adminNote: null,
          reviewedAt: null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'kb_notifications', notifId), {
          audience: 'admins',
          targetUserId: null,
          senderUserId: user.uid,
          type: 'withdrawal_request',
          title: `Withdrawal Request: USDT ${formatCents(finalAmountCents)}`,
          titlePt: `Pedido de Levantamento: USDT ${formatCents(finalAmountCents)}`,
          message: `ID: ${uData.userCode} | ${uData.name} | ${uData.phone} | ${method} | ${uData.savedWithdrawAddress} | Amount: ${formatCents(amountCents)} | Fee: ${formatCents(feeCents)} | Final: ${formatCents(finalAmountCents)}`,
          messagePt: `ID: ${uData.userCode} | ${uData.name} | ${uData.phone} | ${method} | ${uData.savedWithdrawAddress} | Valor: ${formatCents(amountCents)} | Taxa: ${formatCents(feeCents)} | Final: ${formatCents(finalAmountCents)}`,
          data: {
            requestId,
            userId: user.uid,
            userCode: String(uData.userCode),
            name: String(uData.name),
            phone: String(uData.phone),
            fullAddress: String(uData.savedWithdrawAddress),
            network: method,
            amountCents,
            feeCents,
            finalAmountCents,
            createdAtIso: nowIso,
          },
          isRead: false,
          createdAt: serverTimestamp(),
        });
      });

      return { ok: true, id: requestId, status: 'pending', feeCents, finalAmountCents };
    }
  );
}

// ---------------------------------------------------------------------------
// Admin Actions
// ---------------------------------------------------------------------------
export async function getAdminPasscodeStatus() {
  return runWithFallback(
    () => apiGet<{ configured: boolean; envConfigured: boolean }>('/api/admin/action-passcode/status'),
    async () => {
      const user = requireSignedInUser();
      const snap = await getDoc(doc(db, 'kb_admin_secrets', user.uid));
      return { configured: Boolean(snap.exists() && snap.data().actionPasscodeHash), envConfigured: false };
    }
  );
}

export async function setAdminPasscode(payload: { currentPasscode?: string; newPasscode: string }) {
  return runWithFallback(
    () => apiPost<{ ok: boolean }>('/api/admin/action-passcode/set', payload),
    async () => {
      const user = requireSignedInUser();
      if (payload.newPasscode.length < 6 || payload.newPasscode.length > 100) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Passcode must be at least 6 characters.');
      }
      const ref = doc(db, 'kb_admin_secrets', user.uid);
      const snap = await getDoc(ref);
      if (snap.exists() && snap.data().actionPasscodeHash) {
        const ok = await bcrypt.compare(payload.currentPasscode ?? '', String(snap.data().actionPasscodeHash));
        if (!ok) {
          throw new ApiError(403, 'INVALID_PASSWORD', 'Current admin passcode is incorrect.');
        }
      }
      const hash = await bcrypt.hash(payload.newPasscode, 10);
      await setDoc(ref, {
        uid: user.uid,
        actionPasscodeHash: hash,
        updatedAt: serverTimestamp(),
      });
      return { ok: true };
    }
  );
}

export async function checkRechargeDuplicates(payload: {
  txHash: string;
  proofSha256: string;
  excludeRequestId?: string;
}) {
  return runWithFallback(
    () =>
      apiPost<{
        txHashDuplicate: boolean;
        txHashMatches: number;
        proofDuplicate: boolean;
        proofMatches: number;
      }>('/api/admin/recharges/check-duplicates', payload),
    async () => {
      requireSignedInUser();
      const exclude = payload.excludeRequestId ?? '';
      const [txSnap, proofSnap, taskProofSnap] = await Promise.all([
        getDocs(query(collection(db, 'kb_recharge_requests'), where('txHash', '==', payload.txHash.toLowerCase()), limit(10))),
        getDocs(query(collection(db, 'kb_recharge_requests'), where('proofSha256', '==', payload.proofSha256.toLowerCase()), limit(10))),
        getDocs(query(collection(db, 'kb_task_submissions'), where('proofSha256', '==', payload.proofSha256.toLowerCase()), limit(10))),
      ]);
      const otherTx = txSnap.docs.filter((d) => d.id !== exclude).length;
      const otherProof = proofSnap.docs.filter((d) => d.id !== exclude).length + taskProofSnap.docs.length;
      return {
        txHashDuplicate: otherTx > 0,
        txHashMatches: otherTx,
        proofDuplicate: otherProof > 0,
        proofMatches: otherProof,
      };
    }
  );
}

export async function reviewRechargeRequest(payload: {
  requestId: string;
  decision: 'approve' | 'reject';
  note?: string;
}) {
  return runWithFallback(
    () => apiPost<{ ok: boolean; status: string }>('/api/admin/recharges/review', payload),
    async () => {
      const admin = requireSignedInUser();
      const note = (payload.note ?? '').trim();
      if (payload.decision === 'reject' && note.length < 3) {
        throw new ApiError(400, 'REASON_REQUIRED', 'Please provide a rejection reason (min 3 characters).');
      }

      await runTransaction(db, async (tx) => {
        const rRef = doc(db, 'kb_recharge_requests', payload.requestId);
        const rSnap = await tx.get(rRef);
        if (!rSnap.exists()) throw new ApiError(404, 'NOT_FOUND', 'Recharge request not found.');
        const r = rSnap.data();
        if (r.status !== 'pending') throw new ApiError(409, 'ALREADY_REVIEWED', 'Already processed.');

        if (payload.decision === 'reject') {
          tx.update(rRef, {
            status: 'rejected',
            adminId: admin.uid,
            adminNote: note,
            reviewedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          tx.set(doc(db, 'kb_notifications', newId('ntf')), {
            audience: 'user',
            targetUserId: String(r.userId),
            senderUserId: admin.uid,
            type: 'recharge_rejected',
            title: 'Recharge Rejected',
            titlePt: 'Carregamento Rejeitado',
            message: `Your USDT ${formatCents(Number(r.amountCents))} recharge was rejected. Reason: ${note}`,
            messagePt: `O seu carregamento de USDT ${formatCents(Number(r.amountCents))} foi rejeitado. Motivo: ${note}`,
            data: { requestId: payload.requestId },
            isRead: false,
            createdAt: serverTimestamp(),
          });
          tx.set(
            doc(db, 'kb_admin_logs', newId('log')),
            makeAdminLogData(
              admin.uid,
              admin.email!,
              'recharge_reject',
              note,
              String(r.userId),
              String(r.userCode),
              `pending USDT ${formatCents(Number(r.amountCents))}`,
              'rejected'
            )
          );
          return;
        }

        const wRef = doc(db, 'kb_wallets', String(r.userId));
        const invRef = doc(db, 'kb_invitations', String(r.userId));
        const [wSnap, invSnap] = await Promise.all([tx.get(wRef), tx.get(invRef)]);
        if (!wSnap.exists()) throw new ApiError(404, 'WALLET_NOT_FOUND', 'Target user wallet not found.');

        const invData = invSnap.exists() ? invSnap.data() : null;
        let inviterUser: DocumentData | null = null;
        let inviterWallet: DocumentData | null = null;
        let inviterBps = 500;
        if (invData && !invData.firstChargeDone && invData.inviterId !== admin.uid) {
          const [iuSnap, iwSnap] = await Promise.all([
            tx.get(doc(db, 'kb_users', String(invData.inviterId))),
            tx.get(doc(db, 'kb_wallets', String(invData.inviterId))),
          ]);
          if (iuSnap.exists() && iwSnap.exists()) {
            inviterUser = iuSnap.data();
            inviterWallet = iwSnap.data();
            const inviterPlanCode = String(inviterUser.currentPlan || '');
            if (inviterPlanCode && inviterPlanCode !== 'NONE') {
              const ipSnap = await tx.get(doc(db, 'kb_plans', inviterPlanCode));
              if (ipSnap.exists()) inviterBps = Number(ipSnap.data().inviteRatioL1Bps ?? 500);
            }
          }
        }

        const amt = Number(r.amountCents);
        const before = Number(wSnap.data().balanceCents ?? 0);
        const after = before + amt;
        const reason = note || `Approved ${r.method} recharge ${payload.requestId}`;

        tx.update(rRef, {
          status: 'approved',
          adminId: admin.uid,
          adminNote: note || 'Approved',
          reviewedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        tx.update(wRef, {
          balanceCents: after,
          totalRechargeCents: Number(wSnap.data().totalRechargeCents ?? 0) + amt,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'kb_transactions', newId('txr')), {
          userId: String(r.userId),
          userCode: String(r.userCode),
          type: 'recharge',
          account: 'withdrawable',
          amountCents: amt,
          balanceBeforeCents: before,
          balanceAfterCents: after,
          referenceId: payload.requestId,
          adminId: admin.uid,
          reason,
          createdAt: serverTimestamp(),
        });
        tx.set(doc(db, 'kb_notifications', newId('ntf')), {
          audience: 'user',
          targetUserId: String(r.userId),
          senderUserId: admin.uid,
          type: 'recharge_approved',
          title: `Deposit Approved: +USDT ${formatCents(amt)}`,
          titlePt: `Depósito Aprovado: +USDT ${formatCents(amt)}`,
          message: `USDT ${formatCents(amt)} credited to your Withdrawable Balance. You can withdraw it or activate a VIP manually in Plans.`,
          messagePt: `USDT ${formatCents(amt)} creditado no seu Saldo Disponível para Saque. Pode levantar ou ativar um VIP manualmente em Planos.`,
          data: { requestId: payload.requestId },
          isRead: false,
          createdAt: serverTimestamp(),
        });
        tx.set(
          doc(db, 'kb_admin_logs', newId('log')),
          makeAdminLogData(
            admin.uid,
            admin.email!,
            'recharge_approve',
            reason,
            String(r.userId),
            String(r.userCode),
            `withdrawableBalance USDT ${formatCents(before)}`,
            `withdrawableBalance USDT ${formatCents(after)}`
          )
        );

        if (invData) {
          let addedReward = 0;
          if (inviterUser && inviterWallet && !invData.firstChargeDone) {
            addedReward = Math.round((amt * inviterBps) / 10000);
            if (addedReward > 0) {
              const invBefore = Number(inviterWallet.balanceCents ?? 0);
              tx.update(doc(db, 'kb_wallets', String(invData.inviterId)), {
                balanceCents: invBefore + addedReward,
                totalIncomeCents: Number(inviterWallet.totalIncomeCents ?? 0) + addedReward,
                totalInvitationCents: Number(inviterWallet.totalInvitationCents ?? 0) + addedReward,
                updatedAt: serverTimestamp(),
              });
              tx.set(doc(db, 'kb_transactions', newId('txi')), {
                userId: String(invData.inviterId),
                userCode: String(inviterUser.userCode),
                type: 'invitation',
                account: 'withdrawable',
                amountCents: addedReward,
                balanceBeforeCents: invBefore,
                balanceAfterCents: invBefore + addedReward,
                referenceId: payload.requestId,
                adminId: admin.uid,
                reason: `Level 1 invitation reward from ${r.userCode}`,
                createdAt: serverTimestamp(),
              });
              tx.set(doc(db, 'kb_notifications', newId('ntf')), {
                audience: 'user',
                targetUserId: String(invData.inviterId),
                senderUserId: admin.uid,
                type: 'invitation_reward',
                title: `Invitation Reward: +USDT ${formatCents(addedReward)}`,
                titlePt: `Recompensa de Convite: +USDT ${formatCents(addedReward)}`,
                message: `Earned from ${r.userCode}'s first approved recharge.`,
                messagePt: `Ganha no primeiro carregamento aprovado de ${r.userCode}.`,
                data: { requestId: payload.requestId },
                isRead: false,
                createdAt: serverTimestamp(),
              });
            }
          }
          tx.update(invRef, {
            totalRechargeCents: Number(invData.totalRechargeCents ?? 0) + amt,
            rechargeCount: Number(invData.rechargeCount ?? 0) + 1,
            firstChargeDone: true,
            rewardCents: Number(invData.rewardCents ?? 0) + addedReward,
            rewardStatus: addedReward > 0 || invData.rewardStatus === 'paid' ? 'paid' : 'pending',
            updatedAt: serverTimestamp(),
          });
        }
      });

      return { ok: true, status: payload.decision === 'approve' ? 'approved' : 'rejected' };
    }
  );
}

export async function reviewWithdrawalRequest(payload: {
  requestId: string;
  decision: 'sent' | 'reject';
  txHash?: string;
  proofUrl?: string;
  proofSha256?: string;
  note?: string;
}) {
  return runWithFallback(
    () => apiPost<{ ok: boolean; status: string }>('/api/admin/withdrawals/review', payload),
    async () => {
      const admin = requireSignedInUser();
      const note = (payload.note ?? '').trim();
      if (payload.decision === 'reject' && note.length < 3) {
        throw new ApiError(400, 'REASON_REQUIRED', 'Rejection reason is required (min 3 characters).');
      }
      let cleanTxId = '';
      let cleanSha = '';
      let cleanProof = '';
      if (payload.decision === 'sent') {
        if (!isValidTransactionId(payload.txHash ?? '')) {
          throw new ApiError(400, 'INVALID_TX_ID', 'Transaction ID must be 4–120 letters, numbers, dots, hyphens, or underscores.');
        }
        cleanTxId = normalizeTransactionId(payload.txHash ?? '');
        cleanSha = (payload.proofSha256 ?? '').trim().toLowerCase();
        cleanProof = (payload.proofUrl ?? '').trim();
        if (!/^[a-f0-9]{64}$/.test(cleanSha) || !cleanProof) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Upload the payout proof screenshot first.');
        }
        const [txLock, proofLock] = await Promise.all([
          getDoc(doc(db, 'kb_unique_tx_hashes', cleanTxId)),
          getDoc(doc(db, 'kb_unique_proof_hashes', cleanSha)),
        ]);
        if (txLock.exists()) throw new ApiError(409, 'DUPLICATE_TX_HASH', 'This payout Transaction ID was already used.');
        if (proofLock.exists()) throw new ApiError(409, 'DUPLICATE_PROOF', 'This proof screenshot was already used.');
      }

      await runTransaction(db, async (tx) => {
        const wReqRef = doc(db, 'kb_withdrawal_requests', payload.requestId);
        const wReqSnap = await tx.get(wReqRef);
        if (!wReqSnap.exists()) throw new ApiError(404, 'NOT_FOUND', 'Withdrawal request not found.');
        const wr = wReqSnap.data();
        if (wr.status !== 'pending') throw new ApiError(409, 'ALREADY_REVIEWED', 'Already processed.');
        const walRef = doc(db, 'kb_wallets', String(wr.userId));
        const walSnap = await tx.get(walRef);
        if (!walSnap.exists()) throw new ApiError(404, 'WALLET_NOT_FOUND', 'User wallet not found.');

        const amt = Number(wr.amountCents);
        const bal = Number(walSnap.data().balanceCents ?? 0);
        const frozen = Number(walSnap.data().frozenCents ?? 0);

        if (payload.decision === 'reject') {
          tx.update(wReqRef, {
            status: 'rejected',
            adminId: admin.uid,
            adminNote: note,
            reviewedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          tx.update(walRef, {
            balanceCents: bal + amt,
            frozenCents: Math.max(0, frozen - amt),
            updatedAt: serverTimestamp(),
          });
          tx.set(doc(db, 'kb_transactions', newId('txu')), {
            userId: String(wr.userId),
            userCode: String(wr.userCode),
            type: 'withdrawal_refund',
            account: 'withdrawable',
            amountCents: amt,
            balanceBeforeCents: bal,
            balanceAfterCents: bal + amt,
            referenceId: payload.requestId,
            adminId: admin.uid,
            reason: `Refund for rejected withdrawal: ${note}`,
            createdAt: serverTimestamp(),
          });
          tx.set(doc(db, 'kb_notifications', newId('ntf')), {
            audience: 'user',
            targetUserId: String(wr.userId),
            senderUserId: admin.uid,
            type: 'withdrawal_rejected',
            title: 'Withdrawal Rejected & Refunded',
            titlePt: 'Levantamento Rejeitado e Reembolsado',
            message: `USDT ${formatCents(amt)} returned to your balance. Reason: ${note}`,
            messagePt: `USDT ${formatCents(amt)} devolvido ao seu saldo. Motivo: ${note}`,
            data: { requestId: payload.requestId },
            isRead: false,
            createdAt: serverTimestamp(),
          });
          tx.set(
            doc(db, 'kb_admin_logs', newId('log')),
            makeAdminLogData(
              admin.uid,
              admin.email!,
              'withdrawal_reject',
              note,
              String(wr.userId),
              String(wr.userCode),
              `frozen USDT ${formatCents(amt)}`,
              'refunded to balance'
            )
          );
          return;
        }

        const reason = note || `Sent USDT ${formatCents(Number(wr.finalAmountCents))} via ${wr.method}`;
        tx.set(doc(db, 'kb_unique_tx_hashes', cleanTxId), {
          sourceType: 'withdrawal',
          sourceId: payload.requestId,
          network: String(wr.method),
          createdBy: admin.uid,
          createdAt: serverTimestamp(),
        });
        tx.set(doc(db, 'kb_unique_proof_hashes', cleanSha), {
          sourceType: 'withdrawal_admin',
          sourceId: payload.requestId,
          userId: admin.uid,
          createdAt: serverTimestamp(),
        });
        tx.update(wReqRef, {
          status: 'sent',
          adminId: admin.uid,
          adminTxHash: cleanTxId,
          adminProofUrl: cleanProof,
          adminProofSha256: cleanSha,
          adminNote: note || 'Sent',
          reviewedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        tx.update(walRef, {
          frozenCents: Math.max(0, frozen - amt),
          totalWithdrawalCents: Number(walSnap.data().totalWithdrawalCents ?? 0) + amt,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'kb_transactions', newId('txw')), {
          userId: String(wr.userId),
          userCode: String(wr.userCode),
          type: 'withdrawal',
          account: 'withdrawable',
          amountCents: -amt,
          balanceBeforeCents: bal,
          balanceAfterCents: bal,
          referenceId: payload.requestId,
          adminId: admin.uid,
          reason: `${reason} (ID: ${cleanTxId.slice(0, 18)})`,
          createdAt: serverTimestamp(),
        });
        tx.set(doc(db, 'kb_notifications', newId('ntf')), {
          audience: 'user',
          targetUserId: String(wr.userId),
          senderUserId: admin.uid,
          type: 'withdrawal_sent',
          title: `Withdrawal Sent: USDT ${formatCents(Number(wr.finalAmountCents))}`,
          titlePt: `Levantamento Enviado: USDT ${formatCents(Number(wr.finalAmountCents))}`,
          message: `Your ${wr.method} payout was sent. ID: ${cleanTxId}`,
          messagePt: `O seu pagamento ${wr.method} foi enviado. ID: ${cleanTxId}`,
          data: { requestId: payload.requestId, txHash: cleanTxId },
          isRead: false,
          createdAt: serverTimestamp(),
        });
        tx.set(
          doc(db, 'kb_admin_logs', newId('log')),
          makeAdminLogData(
            admin.uid,
            admin.email!,
            'withdrawal_sent',
            reason,
            String(wr.userId),
            String(wr.userCode),
            `pending USDT ${formatCents(amt)}`,
            `sent id ${cleanTxId}`
          )
        );
      });

      return { ok: true, status: payload.decision };
    }
  );
}

export async function reviewTaskSubmissions(payload: {
  submissionIds: string[];
  decision: 'approve' | 'reject';
  note?: string;
}): Promise<{ ok: boolean; processed: number; skippedCount: number }> {
  const res = await runWithFallback(
    () =>
      apiPost<{ ok: boolean; processed: number; skipped: number | Array<{ id: string; reason: string }> }>(
        '/api/admin/tasks/review',
        payload
      ),
    async () => {
      const admin = requireSignedInUser();
      const note = (payload.note ?? '').trim();
      if (payload.decision === 'reject' && note.length < 3) {
        throw new ApiError(400, 'REASON_REQUIRED', 'Rejection reason is required (min 3 characters).');
      }
      let processed = 0;
      let skipped = 0;

      for (const subId of payload.submissionIds.slice(0, 50)) {
        const ok = await runTransaction(db, async (tx) => {
          const subRef = doc(db, 'kb_task_submissions', subId);
          const subSnap = await tx.get(subRef);
          if (!subSnap.exists() || subSnap.data().status !== 'pending') return false;
          const sub = subSnap.data();

          const uRef = doc(db, 'kb_users', String(sub.userId));
          const uSnap = await tx.get(uRef);
          if (!uSnap.exists()) return false;
          const uData = uSnap.data();

          if (payload.decision === 'reject') {
            tx.update(subRef, {
              status: 'rejected',
              adminId: admin.uid,
              adminNote: note,
              reviewedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            tx.update(uRef, {
              rejectedTasksCount: Number(uData.rejectedTasksCount ?? 0) + 1,
              updatedAt: serverTimestamp(),
            });
            tx.set(doc(db, 'kb_notifications', newId('ntf')), {
              audience: 'user',
              targetUserId: String(sub.userId),
              senderUserId: admin.uid,
              type: 'task_rejected',
              title: 'Task Rejected',
              titlePt: 'Tarefa Rejeitada',
              message: `"${sub.taskTitle}" was rejected. Reason: ${note}`,
              messagePt: `"${sub.taskTitle}" foi rejeitada. Motivo: ${note}`,
              data: { submissionId: subId },
              isRead: false,
              createdAt: serverTimestamp(),
            });
            tx.set(
              doc(db, 'kb_admin_logs', newId('log')),
              makeAdminLogData(admin.uid, admin.email!, 'task_reject', note, String(sub.userId), String(sub.userCode), subId, 'rejected')
            );
            return true;
          }

          const wRef = doc(db, 'kb_wallets', String(sub.userId));
          const wSnap = await tx.get(wRef);
          if (!wSnap.exists()) return false;
          const reward = Number(sub.rewardCents);
          const isIntern = sub.isInternReward === true;
          const before = isIntern
            ? Number(wSnap.data().internLockedCents ?? 0)
            : Number(wSnap.data().balanceCents ?? 0);
          const after = before + reward;
          const reason = note || `Approved task: ${sub.taskTitle}`;

          tx.update(subRef, {
            status: 'approved',
            adminId: admin.uid,
            adminNote: note || 'Approved',
            reviewedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          tx.update(
            wRef,
            isIntern
              ? {
                  internLockedCents: after,
                  totalIncomeCents: Number(wSnap.data().totalIncomeCents ?? 0) + reward,
                  updatedAt: serverTimestamp(),
                }
              : {
                  balanceCents: after,
                  totalIncomeCents: Number(wSnap.data().totalIncomeCents ?? 0) + reward,
                  updatedAt: serverTimestamp(),
                }
          );
          tx.update(uRef, {
            completedTasksCount: Number(uData.completedTasksCount ?? 0) + 1,
            approvedTasksCount: Number(uData.approvedTasksCount ?? 0) + 1,
            updatedAt: serverTimestamp(),
          });
          tx.set(doc(db, 'kb_transactions', newId('txt')), {
            userId: String(sub.userId),
            userCode: String(sub.userCode),
            type: 'task_reward',
            account: isIntern ? 'intern_locked' : 'withdrawable',
            amountCents: reward,
            balanceBeforeCents: before,
            balanceAfterCents: after,
            referenceId: subId,
            adminId: admin.uid,
            reason,
            createdAt: serverTimestamp(),
          });
          tx.set(doc(db, 'kb_notifications', newId('ntf')), {
            audience: 'user',
            targetUserId: String(sub.userId),
            senderUserId: admin.uid,
            type: 'task_approved',
            title: `Task Approved: +USDT ${formatCents(reward)}`,
            titlePt: `Tarefa Aprovada: +USDT ${formatCents(reward)}`,
            message: isIntern
              ? `"${sub.taskTitle}" approved. Reward added to Intern Locked balance (withdrawable after ${INTERN_DURATION_DAYS} days).`
              : `"${sub.taskTitle}" approved. Reward added to your Withdrawable Balance.`,
            messagePt: isIntern
              ? `"${sub.taskTitle}" aprovada. Recompensa adicionada ao saldo bloqueado do VIP Interno (saque após ${INTERN_DURATION_DAYS} dias).`
              : `"${sub.taskTitle}" aprovada. Recompensa adicionada ao seu Saldo Disponível para Saque.`,
            data: { submissionId: subId, isInternReward: isIntern },
            isRead: false,
            createdAt: serverTimestamp(),
          });
          tx.set(
            doc(db, 'kb_admin_logs', newId('log')),
            makeAdminLogData(
              admin.uid,
              admin.email!,
              'task_approve',
              reason,
              String(sub.userId),
              String(sub.userCode),
              `${isIntern ? 'internLocked' : 'withdrawable'} USDT ${formatCents(before)}`,
              `${isIntern ? 'internLocked' : 'withdrawable'} USDT ${formatCents(after)}`
            )
          );
          return true;
        });
        if (ok) processed++;
        else skipped++;
      }
      return { ok: true, processed, skipped };
    }
  );
  const skippedCount = Array.isArray(res.skipped) ? res.skipped.length : Number(res.skipped ?? 0);
  return { ok: true, processed: Number(res.processed ?? 0), skippedCount };
}

export async function adjustUserBalance(payload: {
  targetUserId: string;
  amount: string | number;
  reason: string;
  adminPassword: string;
  account?: 'recharge' | 'withdrawable';
}) {
  const targetAccount: 'recharge' | 'withdrawable' =
    payload.account === 'recharge' ? 'recharge' : 'withdrawable';
  return runWithFallback(
    () =>
      apiPost<{ ok: boolean; balanceCents: number; account: 'recharge' | 'withdrawable' }>(
        '/api/admin/users/adjust-balance',
        { ...payload, account: targetAccount }
      ),
    async () => {
      const admin = requireSignedInUser();
      const reason = payload.reason.trim();
      if (reason.length < 3 || reason.length > 500) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Reason must be at least 3 characters.');
      }
      const deltaCents = parseUsdtInputToCents(String(payload.amount));
      if (deltaCents === null || deltaCents === 0) {
        throw new ApiError(400, 'INVALID_AMOUNT', 'Adjustment amount cannot be zero.');
      }
      if (!payload.adminPassword) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Enter your admin password or passcode.');
      }

      const secretSnap = await getDoc(doc(db, 'kb_admin_secrets', admin.uid));
      const passcodeHash = secretSnap.exists() ? secretSnap.data().actionPasscodeHash : null;
      if (typeof passcodeHash === 'string' && passcodeHash.length > 0) {
        const ok = await bcrypt.compare(payload.adminPassword, passcodeHash);
        if (!ok) {
          throw new ApiError(403, 'INVALID_PASSWORD', 'Admin password / passcode is incorrect.');
        }
      } else {
        const hasPasswordProvider = admin.providerData.some((p) => p.providerId === 'password');
        if (!hasPasswordProvider) {
          throw new ApiError(
            403,
            'PASSCODE_NOT_SET',
            'Set your Admin Action Passcode in Settings to confirm balance adjustments.'
          );
        }
        try {
          const cred = EmailAuthProvider.credential(admin.email!, payload.adminPassword);
          await reauthenticateWithCredential(admin, cred);
        } catch {
          throw new ApiError(403, 'INVALID_PASSWORD', 'Admin password / passcode is incorrect.');
        }
      }

      const txId = newId('txa');
      const isRecharge = targetAccount === 'recharge';
      const after = await runTransaction(db, async (tx) => {
        const uRef = doc(db, 'kb_users', payload.targetUserId);
        const wRef = doc(db, 'kb_wallets', payload.targetUserId);
        const [uSnap, wSnap] = await Promise.all([tx.get(uRef), tx.get(wRef)]);
        if (!uSnap.exists() || !wSnap.exists()) {
          throw new ApiError(404, 'NOT_FOUND', 'Target user or wallet not found.');
        }
        const before = isRecharge
          ? Number(wSnap.data().rechargeBalanceCents ?? 0)
          : Number(wSnap.data().balanceCents ?? 0);
        const next = before + deltaCents;
        if (next < 0) {
          throw new ApiError(400, 'NEGATIVE_BALANCE', 'Adjustment would result in a negative balance.');
        }
        const userCode = String(uSnap.data().userCode);
        tx.update(
          wRef,
          isRecharge
            ? { rechargeBalanceCents: next, updatedAt: serverTimestamp() }
            : { balanceCents: next, updatedAt: serverTimestamp() }
        );
        tx.set(doc(db, 'kb_transactions', txId), {
          userId: payload.targetUserId,
          userCode,
          type: 'admin_adjust',
          account: targetAccount,
          amountCents: deltaCents,
          balanceBeforeCents: before,
          balanceAfterCents: next,
          referenceId: txId,
          adminId: admin.uid,
          reason,
          createdAt: serverTimestamp(),
        });
        tx.set(doc(db, 'kb_notifications', newId('ntf')), {
          audience: 'user',
          targetUserId: payload.targetUserId,
          senderUserId: admin.uid,
          type: 'balance_adjusted',
          title: `${isRecharge ? 'VIP Recharge' : 'Withdrawable'} Balance Adjusted: ${deltaCents > 0 ? '+' : ''}USDT ${formatCents(deltaCents)}`,
          titlePt: `Saldo ${isRecharge ? 'Recarga VIP' : 'Disponível para Saque'} Ajustado: ${deltaCents > 0 ? '+' : ''}USDT ${formatCents(deltaCents)}`,
          message: `Reason: ${reason}.`,
          messagePt: `Motivo: ${reason}.`,
          data: { txId, account: targetAccount },
          isRead: false,
          createdAt: serverTimestamp(),
        });
        tx.set(
          doc(db, 'kb_admin_logs', newId('log')),
          makeAdminLogData(
            admin.uid,
            admin.email!,
            'balance_adjust',
            reason,
            payload.targetUserId,
            userCode,
            `${isRecharge ? 'rechargeBalance' : 'withdrawableBalance'} USDT ${formatCents(before)}`,
            `${isRecharge ? 'rechargeBalance' : 'withdrawableBalance'} USDT ${formatCents(next)}`
          )
        );
        return next;
      });
      return { ok: true, balanceCents: after, account: targetAccount };
    }
  );
}

export async function promoteUserPlan(payload: {
  targetUserId: string;
  toPlan: string;
  reason?: string;
  planRequestId?: string;
}) {
  return runWithFallback(
    () => apiPost<{ ok: boolean }>('/api/admin/users/promote-plan', payload),
    async () => {
      const admin = requireSignedInUser();
      const reason = (payload.reason ?? 'Admin plan update').trim() || 'Admin plan update';
      const toPlan = payload.toPlan.trim().toUpperCase();
      await runTransaction(db, async (tx) => {
        const uRef = doc(db, 'kb_users', payload.targetUserId);
        const pRef = toPlan !== 'NONE' ? doc(db, 'kb_plans', toPlan) : null;
        const invRef = doc(db, 'kb_invitations', payload.targetUserId);
        const prRef = payload.planRequestId ? doc(db, 'kb_plan_requests', payload.planRequestId) : null;
        const [uSnap, pSnap, invSnap, prSnap] = await Promise.all([
          tx.get(uRef),
          pRef ? tx.get(pRef) : Promise.resolve(null),
          tx.get(invRef),
          prRef ? tx.get(prRef) : Promise.resolve(null),
        ]);
        if (!uSnap.exists()) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
        if (pRef && (!pSnap || !pSnap.exists())) throw new ApiError(404, 'PLAN_NOT_FOUND', 'Plan not found.');
        const uData = uSnap.data();

        const userUpdate: Record<string, unknown> = {
          currentPlan: toPlan,
          planEffectiveDate: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (toPlan === 'INTERN' && !uData.internStartedAt) {
          userUpdate.internStartedAt = serverTimestamp();
          userUpdate.internExpiresAt = Timestamp.fromMillis(Date.now() + INTERN_DURATION_DAYS * 86_400_000);
        }
        tx.update(uRef, userUpdate);
        const labelEn = toPlan === 'NONE' ? 'No VIP' : toPlan === 'INTERN' ? 'Intern' : toPlan;
        const labelPt = toPlan === 'NONE' ? 'Sem VIP' : toPlan === 'INTERN' ? 'VIP Interno' : toPlan;
        tx.set(doc(db, 'kb_notifications', newId('ntf')), {
          audience: 'user',
          targetUserId: payload.targetUserId,
          senderUserId: admin.uid,
          type: 'plan_promoted',
          title: `Plan Updated to ${labelEn}`,
          titlePt: `Plano Atualizado para ${labelPt}`,
          message: `Your membership tier changed from ${uData.currentPlan} to ${labelEn}.`,
          messagePt: `O seu nível passou de ${uData.currentPlan} para ${labelPt}.`,
          data: { toPlan },
          isRead: false,
          createdAt: serverTimestamp(),
        });
        tx.set(
          doc(db, 'kb_admin_logs', newId('log')),
          makeAdminLogData(
            admin.uid,
            admin.email!,
            'plan_promote',
            reason,
            payload.targetUserId,
            String(uData.userCode),
            String(uData.currentPlan),
            toPlan
          )
        );
        if (invSnap.exists()) {
          tx.update(invRef, { invitedPlan: toPlan, updatedAt: serverTimestamp() });
        }
        if (prRef && prSnap?.exists()) {
          tx.update(prRef, {
            status: 'approved',
            adminId: admin.uid,
            adminNote: reason,
            updatedAt: serverTimestamp(),
          });
        }
      });
      return { ok: true };
    }
  );
}

export async function rejectPlanRequest(payload: { planRequestId: string; reason: string }) {
  return runWithFallback(
    () => apiPost<{ ok: boolean }>('/api/admin/plan-requests/reject', payload),
    async () => {
      const admin = requireSignedInUser();
      const reason = payload.reason.trim();
      if (reason.length < 3) throw new ApiError(400, 'REASON_REQUIRED', 'Reason required (min 3 chars).');
      await runTransaction(db, async (tx) => {
        const ref = doc(db, 'kb_plan_requests', payload.planRequestId);
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new ApiError(404, 'NOT_FOUND', 'Plan request not found.');
        const pr = snap.data();
        if (pr.status !== 'pending') throw new ApiError(409, 'ALREADY_REVIEWED', 'Already processed.');
        tx.update(ref, {
          status: 'rejected',
          adminId: admin.uid,
          adminNote: reason,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'kb_notifications', newId('ntf')), {
          audience: 'user',
          targetUserId: String(pr.userId),
          senderUserId: admin.uid,
          type: 'system',
          title: `Plan Request (${pr.toPlan}) Declined`,
          titlePt: `Pedido de Plano (${pr.toPlan}) Recusado`,
          message: `Reason: ${reason}`,
          messagePt: `Motivo: ${reason}`,
          data: { planRequestId: payload.planRequestId },
          isRead: false,
          createdAt: serverTimestamp(),
        });
        tx.set(
          doc(db, 'kb_admin_logs', newId('log')),
          makeAdminLogData(admin.uid, admin.email!, 'plan_request_reject', reason, String(pr.userId), String(pr.userCode), 'pending', 'rejected')
        );
      });
      return { ok: true };
    }
  );
}

export async function toggleUserStatus(payload: {
  targetUserId: string;
  status: 'active' | 'blocked';
  reason: string;
}) {
  return runWithFallback(
    () => apiPost<{ ok: boolean }>('/api/admin/users/toggle-status', payload),
    async () => {
      const admin = requireSignedInUser();
      if (payload.targetUserId === admin.uid) {
        throw new ApiError(403, 'SELF_ACTION_FORBIDDEN', 'You cannot block your own account.');
      }
      const reason = payload.reason.trim();
      if (reason.length < 3) throw new ApiError(400, 'REASON_REQUIRED', 'Reason required (min 3 chars).');
      await runTransaction(db, async (tx) => {
        const ref = doc(db, 'kb_users', payload.targetUserId);
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
        const u = snap.data();
        tx.update(ref, { status: payload.status, updatedAt: serverTimestamp() });
        tx.set(
          doc(db, 'kb_admin_logs', newId('log')),
          makeAdminLogData(
            admin.uid,
            admin.email!,
            payload.status === 'blocked' ? 'user_block' : 'user_unblock',
            reason,
            payload.targetUserId,
            String(u.userCode),
            String(u.status),
            payload.status
          )
        );
      });
      return { ok: true };
    }
  );
}

export async function updatePlatformSettings(payload: Record<string, unknown>) {
  return runWithFallback(
    () => apiPost<{ ok: boolean }>('/api/admin/settings/update', payload),
    async () => {
      const admin = requireSignedInUser();
      const prev = await loadSettingsDirect();
      const reason = String(payload.reason ?? 'Updated platform settings').trim().slice(0, 300) || 'Updated platform settings';
      const bep20 = String(payload.bep20Address ?? '').trim();
      const pol = String(payload.polAddress ?? '').trim();
      if (!/^0x[a-fA-F0-9]{40}$/.test(bep20)) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid BEP20 address.');
      if (!/^0x[a-fA-F0-9]{40}$/.test(pol)) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid POL (Polygon) address.');

      const minBep = Number(payload.minRechargeBep20Cents);
      const minPol = Number(payload.minRechargePolCents);
      const minWdr = Number(payload.minWithdrawalCents);

      const batch = writeBatch(db);
      batch.set(doc(db, 'kb_settings', 'global'), {
        appName: String(payload.appName ?? 'KlientBoost').trim(),
        announcement: String(payload.announcement ?? '').trim(),
        announcementPt: String(payload.announcementPt ?? '').trim(),
        minRechargeBep20Cents: minBep,
        maxRechargeBep20Cents: Math.max(minBep, Number(payload.maxRechargeBep20Cents)),
        minRechargePolCents: minPol,
        maxRechargePolCents: Math.max(minPol, Number(payload.maxRechargePolCents)),
        minWithdrawalCents: minWdr,
        maxWithdrawalCents: Math.max(minWdr, Number(payload.maxWithdrawalCents)),
        withdrawalFeeBps: Number(payload.withdrawalFeeBps),
        dailyTaskLimit: Number(payload.dailyTaskLimit),
        bep20Address: bep20,
        polAddress: pol,
        seeded: true,
        updatedAt: serverTimestamp(),
      });
      batch.set(
        doc(db, 'kb_admin_logs', newId('log')),
        makeAdminLogData(admin.uid, admin.email!, 'settings_update', reason, null, null, null, String(payload.appName ?? 'KlientBoost'))
      );
      if (prev.bep20Address !== bep20) {
        batch.set(doc(db, 'kb_address_logs', newId('adl')), {
          network: 'BEP20',
          oldAddress: prev.bep20Address,
          newAddress: bep20,
          adminId: admin.uid,
          adminEmail: admin.email!.toLowerCase(),
          reason,
          createdAt: serverTimestamp(),
        });
      }
      const prevPol = typeof prev.polAddress === 'string' ? prev.polAddress : '';
      if (prevPol !== pol) {
        batch.set(doc(db, 'kb_address_logs', newId('adl')), {
          network: 'POL',
          oldAddress: prevPol,
          newAddress: pol,
          adminId: admin.uid,
          adminEmail: admin.email!.toLowerCase(),
          reason,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
      return { ok: true };
    }
  );
}

export async function seedPlatformData(options: { resetPlans?: boolean } = {}) {
  return runWithFallback(
    () => apiPost<{ ok: boolean; createdCount: number }>('/api/admin/seed', options),
    async () => {
      const admin = requireSignedInUser();
      const resetPlans = Boolean(options.resetPlans);
      const batch = writeBatch(db);
      let count = 0;

      const settingsRef = doc(db, 'kb_settings', 'global');
      const settingsSnap = await getDoc(settingsRef);
      if (!settingsSnap.exists()) {
        batch.set(settingsRef, {
          ...DEFAULT_CLIENT_SETTINGS,
          polAddress: OFFICIAL_POL_ADDRESS,
          minRechargePolCents: 1000,
          maxRechargePolCents: 50_000_000,
          seeded: true,
          updatedAt: serverTimestamp(),
        });
        count++;
      } else if (resetPlans) {
        const s = settingsSnap.data();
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
            announcement: DEFAULT_CLIENT_SETTINGS.announcement,
            announcementPt: DEFAULT_CLIENT_SETTINGS.announcementPt,
            updatedAt: serverTimestamp(),
          };
          if (needsLimit) patch.dailyTaskLimit = 58;
          if (needsFee) patch.withdrawalFeeBps = OFFICIAL_WITHDRAWAL_FEE_BPS;
          if (needsBep) {
            patch.bep20Address = OFFICIAL_BEP20_ADDRESS;
            batch.set(doc(db, 'kb_address_logs', newId('adl')), {
              network: 'BEP20',
              oldAddress: oldBep,
              newAddress: OFFICIAL_BEP20_ADDRESS,
              adminId: admin.uid,
              adminEmail: admin.email!.toLowerCase(),
              reason: 'Synchronized official BEP-20 deposit address',
              createdAt: serverTimestamp(),
            });
          }
          if (needsPol) {
            patch.polAddress = OFFICIAL_POL_ADDRESS;
            batch.set(doc(db, 'kb_address_logs', newId('adl')), {
              network: 'POL',
              oldAddress: oldPol.slice(0, 80),
              newAddress: OFFICIAL_POL_ADDRESS,
              adminId: admin.uid,
              adminEmail: admin.email!.toLowerCase(),
              reason: 'Synchronized official POL (Polygon) deposit address',
              createdAt: serverTimestamp(),
            });
          }
          if (needsPolLimits) {
            patch.minRechargePolCents = 1000;
            patch.maxRechargePolCents = 50_000_000;
          }
          batch.update(settingsRef, patch);
          count++;
        }
      }

      for (const plan of DEFAULT_VIP_PLANS) {
        const ref = doc(db, 'kb_plans', plan.code);
        const snap = await getDoc(ref);
        if (!snap.exists() || resetPlans) {
          const { durationDays, ...restPlan } = plan;
          batch.set(ref, {
            ...restPlan,
            ...(typeof durationDays === 'number' ? { durationDays } : {}),
            updatedAt: serverTimestamp(),
          });
          count++;
        }
      }

      if (resetPlans) {
        for (const legacyCode of LEGACY_PLAN_CODES) {
          const ref = doc(db, 'kb_plans', legacyCode);
          const snap = await getDoc(ref);
          if (snap.exists() && snap.data().isActive !== false) {
            batch.update(ref, { isActive: false, updatedAt: serverTimestamp() });
            count++;
          }
        }
      }

      for (const task of DEFAULT_SEED_TASKS) {
        const ref = doc(db, 'kb_tasks', task.id);
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          const { id: _id, ...rest } = task;
          batch.set(ref, { ...rest, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
          count++;
        } else if (resetPlans && (snap.data().planRequired === 'F0' || snap.data().planRequired === 'F1')) {
          batch.update(ref, { planRequired: 'VIP0', updatedAt: serverTimestamp() });
          count++;
        }
      }

      if (count > 0) {
        batch.set(
          doc(db, 'kb_admin_logs', newId('log')),
          makeAdminLogData(
            admin.uid,
            admin.email!,
            resetPlans ? 'vip_plans_sync' : 'system_seed',
            resetPlans ? `Synchronized ${count} VIP plans & default records` : `Initialized ${count} default records`,
            null,
            null,
            null,
            String(count)
          )
        );
        await batch.commit();
      }
      return { ok: true, createdCount: count };
    }
  );
}

export async function writeAdminLog(payload: {
  action: string;
  reason: string;
  targetUserId?: string | null;
  targetUserCode?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
}) {
  return runWithFallback(
    () => apiPost<{ ok: boolean }>('/api/admin/log', payload),
    async () => {
      const admin = requireSignedInUser();
      await setDoc(
        doc(db, 'kb_admin_logs', newId('log')),
        makeAdminLogData(
          admin.uid,
          admin.email!,
          payload.action,
          payload.reason,
          payload.targetUserId,
          payload.targetUserCode,
          payload.oldValue,
          payload.newValue
        )
      );
      return { ok: true };
    }
  );
}

export function requestPlanPromotion(toPlan: string) {
  return apiPost<{ ok: boolean; id: string }>('/api/plans/request', { toPlan });
}
