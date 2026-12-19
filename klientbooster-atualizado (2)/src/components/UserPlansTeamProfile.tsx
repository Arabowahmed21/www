import { useState } from 'react';
import {
  ArrowLeft,
  Award,
  Bell,
  Briefcase,
  Calculator,
  CalendarHeart,
  CheckCircle2,
  ChevronRight,
  CreditCard,
  FileCheck2,
  FileText,
  Gem,
  Gift,
  Globe,
  Headphones,
  HelpCircle,
  Info,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Scale,
  Search,
  Shield,
  ShieldCheck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { QRCodeSVG } from 'qrcode.react';
import { LegalDocumentContent } from './LegalDocs';
import {
  computePlanEarnings,
  formatPlanLabel,
  getInternUnlockMillis,
  hasInternExpired,
  hasInternStarted,
  hasUserActiveTaskPlan,
  internDaysRemaining,
  isInternPlanActive,
  isPaidVipPlan,
} from '../lib/defaultCatalog';
import { ApiError } from '../lib/api';
import { db } from '../lib/firebase';
import { activateVipPlan } from '../lib/firestoreActions';
import {
  formatBpsPercent,
  formatDateShort,
  formatDateTime,
  formatUsdt,
  getInternLockedCents,
  getLockedVipBalanceCents,
  getRechargeCents,
  isSameUtcDay,
  todayUtcKey,
  toDate,
} from '../lib/format';
import { t } from '../lib/i18n';
import type {
  InfoTopic,
  KbInvitation,
  KbNotification,
  KbPlan,
  KbSettings,
  KbUser,
  KbWallet,
  Lang,
  UserRoute,
} from '../types/klientboost';
import { ConfirmModal, CopyButton, KbLogo, Modal, StatusLabel, UserAvatar } from './SharedUi';

function TopSubBar({
  title,
  onBack,
  right,
}: {
  title: string;
  onBack: () => void;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 pb-1">
      <button
        type="button"
        onClick={onBack}
        className="min-w-[40px] min-h-[40px] rounded-xl bg-[#12151D] border border-[#242A38] inline-flex items-center justify-center text-[#F2F4F8] hover:bg-[#1F2533] cursor-pointer"
        aria-label="Back"
      >
        <ArrowLeft className="w-4 h-4" />
      </button>
      <h1 className="text-base sm:text-lg font-bold text-[#F2F4F8] truncate">{title}</h1>
      <div className="min-w-[40px] flex justify-end">{right}</div>
    </div>
  );
}

export function PlansView({
  lang,
  user,
  wallet,
  plans,
  settings: _settings,
  onNavigate,
}: {
  lang: Lang;
  user: KbUser;
  wallet: KbWallet;
  plans: KbPlan[];
  settings: KbSettings;
  onNavigate: (route: UserRoute) => void;
}) {
  const [incomeOpen, setIncomeOpen] = useState(false);
  const sorted = [...plans].sort((a, b) => a.sortOrder - b.sortOrder);
  const current = sorted.find((p) => p.code === user.currentPlan) ?? null;
  const hasActiveTaskPlan = hasUserActiveTaskPlan(user, plans);
  const internActive = isInternPlanActive(user);
  const internStarted = hasInternStarted(user);
  const internExpired = hasInternExpired(user);
  const internDaysLeft = internDaysRemaining(user);
  const rechargeCents = getRechargeCents(wallet);
  const lockedVipCents = getLockedVipBalanceCents(wallet);

  return (
    <div className="space-y-4">
      <TopSubBar
        title={t(lang, 'plans')}
        onBack={() => onNavigate({ page: 'home' })}
        right={
          <button
            type="button"
            onClick={() => setIncomeOpen(true)}
            className="text-xs font-semibold text-[#4CC4E3] hover:underline whitespace-nowrap cursor-pointer"
          >
            {t(lang, 'incomeHelp')}
          </button>
        }
      />

      {/* Current Status Card */}
      <section className="kb-balance-surface rounded-2xl p-5 text-white flex flex-col justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <UserAvatar avatarKey={user.avatarKey} name={user.name} size="lg" />
          <div className="min-w-0 space-y-1">
            <p className="text-xs text-[#9AA3B5]">{t(lang, 'currentPlan')}</p>
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-2xl font-extrabold font-display tracking-tight">
                {formatPlanLabel(user.currentPlan, lang)}
              </p>
              {internActive ? (
                <span className="px-2 py-0.5 rounded-md bg-[#23293A] border border-[#323A4D] text-white text-[11px] font-bold tabular-nums">
                  {t(lang, 'activePlan')} · {internDaysLeft}d
                </span>
              ) : user.currentPlan === 'INTERN' && internExpired ? (
                <span className="px-2 py-0.5 rounded-md bg-[#23293A] border border-[#323A4D] text-white text-[11px] font-bold">
                  {t(lang, 'internExpired')}
                </span>
              ) : !hasActiveTaskPlan ? (
                <span className="px-2 py-0.5 rounded-md bg-[#23293A] border border-[#323A4D] text-white text-[11px] font-bold">
                  {t(lang, 'noActiveVip')}
                </span>
              ) : null}
            </div>
            <p className="text-xs text-[#C5CDDC] tabular-nums">
              {t(lang, 'dailyTasks')}: {hasActiveTaskPlan && current ? current.dailyTasks : 0} · {t(lang, 'effectiveDate')}:{' '}
              {formatDateShort(user.planEffectiveDate, lang)}
            </p>
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#2A3348]">
          <div className="min-w-0">
            <p className="text-[11px] text-[#9AA3B5]">{t(lang, 'withdrawableBalance')}</p>
            <p className="font-mono text-lg font-extrabold text-[#2DD48F] tabular-nums">{formatUsdt(wallet.balanceCents)}</p>
            {rechargeCents > 0 && (
              <p className="text-[11px] font-mono text-[#9AA3B5] tabular-nums">
                + {formatUsdt(rechargeCents)} {lang === 'pt' ? 'crédito anterior' : 'prior credit'}
              </p>
            )}
            {lockedVipCents > 0 && (
              <p className="text-[11px] font-mono text-[#4CC4E3] tabular-nums mt-0.5 truncate">
                {t(lang, 'rechargeBalanceShort')}: {formatUsdt(lockedVipCents)}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => onNavigate({ page: 'recharge' })}
            className="min-h-[38px] px-3.5 rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
          >
            {t(lang, 'rechargeNow')}
          </button>
        </div>
      </section>

      {/* VIP Packages Comparison Table */}
      {sorted.length > 0 && (
        <section className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#242A38] flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#F2F4F8]">
              {lang === 'pt' ? 'Tabela de Pacotes VIP (USDT)' : 'VIP Packages Overview (USDT)'}
            </h2>
            <span className="text-[11px] text-[#9AA3B5]">
              {lang === 'pt' ? 'Mês = 30d · Ano = 360d' : 'Month = 30d · Year = 360d'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead className="bg-[#181C27] text-[#9AA3B5]">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">{lang === 'pt' ? 'Nível' : 'Level'}</th>
                  <th className="px-3 py-2.5 font-semibold text-right">{lang === 'pt' ? 'Depósito' : 'Deposit'}</th>
                  <th className="px-3 py-2.5 font-semibold text-right">{lang === 'pt' ? 'Tarefas' : 'Tasks'}</th>
                  <th className="px-3 py-2.5 font-semibold text-right">{lang === 'pt' ? 'Preço' : 'Price'}</th>
                  <th className="px-3 py-2.5 font-semibold text-right">{t(lang, 'daily')}</th>
                  <th className="px-3 py-2.5 font-semibold text-right">{t(lang, 'monthly')}</th>
                  <th className="px-3 py-2.5 font-semibold text-right">{t(lang, 'yearly')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#242A38] font-mono tabular-nums">
                {sorted.map((plan) => {
                  const e = computePlanEarnings(plan);
                  const isIntern = plan.code === 'INTERN';
                  const isCurrent = isIntern ? internActive : plan.code === user.currentPlan;
                  return (
                    <tr
                      key={plan.code}
                      onClick={() => onNavigate({ page: 'plan_detail', planCode: plan.code })}
                      className={`cursor-pointer transition-colors ${
                        isCurrent ? 'bg-[#22A6C9]/12' : 'hover:bg-[#181C27]'
                      }`}
                    >
                      <td className="px-3 py-2.5 font-sans font-bold text-[#F2F4F8]">
                        <span className="inline-flex items-center gap-1.5">
                          {formatPlanLabel(plan.code, lang)}
                          {isIntern && (
                            <span className="px-1.5 py-0.5 rounded bg-[#22A6C9] text-[#071017] text-[9px] font-extrabold uppercase">
                              90d
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-[#F2F4F8]">
                        {formatUsdt(plan.depositCents ?? 0, false)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[#9AA3B5]">{e.dailyTasks}</td>
                      <td className="px-3 py-2.5 text-right text-[#9AA3B5]">{formatUsdt(e.reward, false)}</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-[#2DD48F]">
                        {formatUsdt(e.dailyCents, false)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold text-[#2DD48F]">
                        {formatUsdt(e.monthlyCents, false)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold text-[#2DD48F]">
                        {isIntern ? `${formatUsdt(e.totalTermCents, false)} (90d)` : formatUsdt(e.annualCents, false)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Individual VIP Cards */}
      <div className="grid grid-cols-1 gap-3.5">
        {sorted.length === 0 ? (
          <div className="col-span-full bg-[#12151D] border border-[#242A38] rounded-2xl p-8 text-center text-sm text-[#9AA3B5]">
            {t(lang, 'noRecords')}
          </div>
        ) : (
          sorted.map((plan) => {
            const isIntern = plan.code === 'INTERN';
            const isCurrent = isIntern ? internActive : plan.code === user.currentPlan;
            const isPaid = isPaidVipPlan(plan);
            const blockedByOtherVip = !isCurrent && hasActiveTaskPlan;
            const e = computePlanEarnings(plan);
            const depositCents = plan.depositCents ?? 0;
            return (
              <article
                key={plan.code}
                className={`bg-[#12151D] rounded-2xl p-4 sm:p-5 border space-y-3.5 ${
                  isCurrent ? 'border-[#22A6C9]' : 'border-[#242A38]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-10 h-10 rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] flex items-center justify-center shrink-0">
                      <Gem className="w-5 h-5" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="text-base font-bold text-[#F2F4F8] truncate">
                          {formatPlanLabel(plan.code, lang)}
                        </h2>
                        {isIntern && (
                          <span className="px-1.5 py-0.5 rounded bg-[#22A6C9] text-[#071017] text-[9px] font-extrabold uppercase">
                            90d
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#9AA3B5] tabular-nums">
                        {e.dailyTasks} {lang === 'pt' ? (e.dailyTasks === 1 ? 'tarefa/dia' : 'tarefas/dia') : (e.dailyTasks === 1 ? 'task/day' : 'tasks/day')} ·{' '}
                        <span className="font-mono font-semibold text-[#2DD48F]">
                          {formatUsdt(e.reward)}/{lang === 'pt' ? 'tarefa' : 'task'}
                        </span>
                      </p>
                    </div>
                  </div>

                  {isCurrent ? (
                    <span className="min-h-[36px] px-3 rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] text-xs font-bold inline-flex items-center whitespace-nowrap shrink-0 tabular-nums">
                      {t(lang, 'activePlan')}{isIntern ? ` (${internDaysLeft}d)` : ''}
                    </span>
                  ) : isIntern && internExpired ? (
                    <button
                      type="button"
                      onClick={() => onNavigate({ page: 'plan_detail', planCode: plan.code })}
                      className="min-h-[36px] px-3 rounded-xl bg-[#181C27] text-[#9AA3B5] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {lang === 'pt' ? 'Expirado (90d)' : 'Expired (90d)'}
                    </button>
                  ) : blockedByOtherVip ? (
                    <button
                      type="button"
                      onClick={() => onNavigate({ page: 'plan_detail', planCode: plan.code })}
                      className="min-h-[36px] px-3 rounded-xl bg-[#181C27] hover:bg-[#242A38] text-[#9AA3B5] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Lock className="w-3 h-3" />
                      {lang === 'pt' ? '1 VIP por vez' : '1 VIP only'}
                    </button>
                  ) : isIntern ? (
                    internStarted ? (
                      <button
                        type="button"
                        onClick={() => onNavigate({ page: 'plan_detail', planCode: plan.code })}
                        className="min-h-[36px] px-3 rounded-xl bg-[#181C27] text-[#9AA3B5] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {t(lang, 'view')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onNavigate({ page: 'plan_detail', planCode: plan.code })}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {t(lang, 'activateIntern')}
                      </button>
                    )
                  ) : !isPaid ? (
                    <button
                      type="button"
                      onClick={() => onNavigate({ page: 'plan_detail', planCode: plan.code })}
                      className="min-h-[36px] px-3 rounded-xl bg-[#181C27] hover:bg-[#242A38] text-[#F2F4F8] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {t(lang, 'view')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onNavigate({ page: 'plan_detail', planCode: plan.code })}
                      className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {t(lang, 'activateVip')}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#242A38] text-xs">
                  <div>
                    <p className="text-[11px] text-[#9AA3B5]">{lang === 'pt' ? 'Depósito' : 'Deposit'}</p>
                    <p className="font-mono font-bold text-[#F2F4F8] tabular-nums">{formatUsdt(depositCents)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#9AA3B5]">{t(lang, 'daily')}</p>
                    <p className="font-mono font-bold text-[#2DD48F] tabular-nums">{formatUsdt(e.dailyCents)}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] text-[#9AA3B5]">
                      {isIntern ? (lang === 'pt' ? 'Total 90d' : '90d Total') : t(lang, 'monthly')}
                    </p>
                    <p className="font-mono font-bold text-[#2DD48F] tabular-nums">
                      {formatUsdt(isIntern ? e.totalTermCents : e.monthlyCents)}
                    </p>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>

      <Modal open={incomeOpen} onClose={() => setIncomeOpen(false)} title={t(lang, 'incomeHelp')} maxWidth="max-w-md">
        <div className="space-y-3 text-sm text-[#9AA3B5] leading-relaxed">
          <p>{t(lang, 'unlockNote')}</p>
          <p>
            {lang === 'pt'
              ? 'Os valores mensais usam 30 dias e os anuais 360 dias (12 × 30). Todas as comissões são calculadas em cêntimos inteiros exatos e entram no saldo após aprovação manual das tarefas.'
              : 'Monthly totals use 30 days and annual totals use 360 days (12 × 30). All commissions are computed in exact integer cents and credited after manual task audit approval.'}
          </p>
        </div>
      </Modal>
    </div>
  );
}

export function PlanDetailView({
  lang,
  user,
  wallet,
  plans,
  plan,
  onNavigate,
  onToast,
}: {
  lang: Lang;
  user: KbUser;
  wallet: KbWallet;
  plans: KbPlan[];
  plan: KbPlan | undefined;
  onNavigate: (route: UserRoute) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!plan) {
    return (
      <div className="space-y-4">
        <TopSubBar title={t(lang, 'plans')} onBack={() => onNavigate({ page: 'plans' })} />
        <div className="bg-[#12151D] border border-[#242A38] rounded-2xl p-8 text-center text-sm text-[#9AA3B5]">
          {t(lang, 'noRecords')}
        </div>
      </div>
    );
  }

  const earnings = computePlanEarnings(plan);
  const depositCents = plan.depositCents ?? 0;
  const isIntern = plan.code === 'INTERN';
  const isPaid = isPaidVipPlan(plan);
  const hasActiveTaskPlan = hasUserActiveTaskPlan(user, plans);
  const internActive = isInternPlanActive(user);
  const internStarted = hasInternStarted(user);
  const internExpired = hasInternExpired(user);
  const internDaysLeft = internDaysRemaining(user);
  const unlockMs = getInternUnlockMillis(user);
  const isCurrent = isIntern ? internActive : user.currentPlan === plan.code;
  const blockedByActiveVip = !isCurrent && hasActiveTaskPlan;
  const activePlanLabel = formatPlanLabel(user.currentPlan, lang);
  const withdrawableCents = Math.max(0, wallet.balanceCents);
  const rechargeCents = getRechargeCents(wallet);
  const totalAvailableCents = rechargeCents + withdrawableCents;
  const hasEnough = totalAvailableCents >= depositCents;
  const missingCents = Math.max(0, depositCents - totalAvailableCents);
  const fromRech = Math.min(rechargeCents, depositCents);
  const fromBal = Math.max(0, depositCents - fromRech);
  const remainingWithdrawableCents = Math.max(0, withdrawableCents - fromBal);
  const planLabel = formatPlanLabel(plan.code, lang);
  const activateActionLabel = isIntern
    ? t(lang, 'activateIntern')
    : lang === 'pt'
    ? `Ativar ${plan.code}`
    : `Activate ${plan.code}`;

  const formatActivationError = (err: unknown): string => {
    const code = err instanceof ApiError ? err.code : '';
    const raw = err instanceof Error ? err.message : '';
    if (code === 'ALREADY_HAS_ACTIVE_VIP') {
      return lang === 'pt'
        ? 'Já tem um VIP ativo. Só é possível manter um VIP por vez.'
        : 'You already have an active VIP. Only one VIP can be active at a time.';
    }
    if (code === 'ALREADY_ON_PLAN') {
      return lang === 'pt' ? 'Este plano VIP já está ativo.' : 'This VIP plan is already active.';
    }
    if (code === 'INSUFFICIENT_BALANCE') {
      return lang === 'pt'
        ? 'Saldo insuficiente para ativar este plano.'
        : 'Insufficient balance to activate this plan.';
    }
    if (code === 'INTERN_ALREADY_USED') {
      return lang === 'pt'
        ? 'O VIP Interno de 90 dias já foi utilizado.'
        : 'The 90-day Intern VIP has already been used.';
    }
    if (code === 'PLAN_NOT_FOUND') {
      return lang === 'pt' ? 'Pacote VIP indisponível no momento.' : 'VIP package is currently unavailable.';
    }
    if (code === 'ACCOUNT_BLOCKED') {
      return lang === 'pt' ? 'A sua conta não está ativa.' : 'Your account is not active.';
    }
    if (code === 'CONFLICT' || code === 'ALREADY_EXISTS') {
      return lang === 'pt'
        ? 'O seu saldo ou plano foi atualizado. Tente novamente.'
        : 'Your balance or plan was just updated. Please try again.';
    }
    if (code === 'RATE_LIMITED') {
      return lang === 'pt'
        ? 'Muitas tentativas seguidas. Aguarde alguns minutos e tente novamente.'
        : 'Too many attempts. Please wait a few minutes and try again.';
    }
    if (code === 'EMAIL_NOT_VERIFIED') {
      return lang === 'pt'
        ? 'Verifique o seu e-mail antes de ativar um plano.'
        : 'Please verify your email before activating a plan.';
    }
    if (
      code === 'VIP_ACTIVATION_DENIED' ||
      code === 'PERMISSION_DENIED' ||
      /missing or insufficient permissions/i.test(raw)
    ) {
      const tagMatch = raw.match(/\[E-[A-Z0-9_-]{2,24}\]/);
      const suffix = tagMatch ? ` ${tagMatch[0]}` : '';
      return lang === 'pt'
        ? `Não foi possível ativar agora. Atualize a página e tente novamente.${suffix}`
        : `Could not activate right now. Refresh the page and try again.${suffix}`;
    }
    return raw || (lang === 'pt' ? 'Falha ao ativar o plano.' : 'Activation failed.');
  };

  const handleConfirmActivate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await activateVipPlan(plan.code);
      const deducted = Number(res.deductedCents ?? 0);
      setConfirmOpen(false);
      const lockedSuffix =
        deducted > 0
          ? lang === 'pt'
            ? ` ${formatUsdt(deducted)} retido em Depósito de Segurança VIP.`
            : ` ${formatUsdt(deducted)} locked in VIP Security Deposit.`
          : '';
      onToast(
        'success',
        isIntern
          ? lang === 'pt'
            ? `${planLabel} ativado por 90 dias.`
            : `${planLabel} activated for 90 days.`
          : lang === 'pt'
          ? `${planLabel} ativado.${lockedSuffix}`
          : `${planLabel} activated.${lockedSuffix}`
      );
      onNavigate({ page: 'tasks', network: 'all' });
    } catch (err) {
      onToast('error', formatActivationError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <TopSubBar
        title={`${planLabel} ${t(lang, 'planBenefits')}`}
        onBack={() => onNavigate({ page: 'plans' })}
      />

      <section className="kb-balance-surface rounded-2xl p-5 text-white space-y-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Gem className="w-6 h-6" />
            <h2 className="text-xl font-extrabold">{planLabel}</h2>
          </div>
          <span className="font-mono text-sm font-bold bg-[#0B0D12]/60 border border-[#242A38] px-3 py-1 rounded-lg tabular-nums">
            {isIntern
              ? lang === 'pt' ? 'Gratuito · 90 dias' : 'Free · 90 days'
              : `${t(lang, 'securityDeposit')}: ${formatUsdt(depositCents)}`}
          </span>
        </div>
        <p className="text-sm text-[#C5CDDC] leading-relaxed">{lang === 'pt' ? plan.descriptionPt : plan.description}</p>
      </section>

      {/* Earnings Table (30-day month, 360-day year, strict 2 decimals) */}
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#242A38]">
          <h3 className="text-sm font-bold text-[#F2F4F8]">
            {planLabel} {t(lang, 'planBenefits')}
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-[#181C27] text-[#9AA3B5]">
              <tr>
                <th className="px-4 py-2.5 font-semibold">{t(lang, 'timeUnit')}</th>
                <th className="px-4 py-2.5 font-semibold text-right">{t(lang, 'numberTasks')}</th>
                <th className="px-4 py-2.5 font-semibold text-right">{t(lang, 'taskCommission')}</th>
                <th className="px-4 py-2.5 font-semibold text-right">{t(lang, 'totalCommission')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242A38] font-mono tabular-nums">
              <tr>
                <td className="px-4 py-3 font-sans font-medium text-[#F2F4F8]">{t(lang, 'daily')}</td>
                <td className="px-4 py-3 text-right">{earnings.dailyTasks}</td>
                <td className="px-4 py-3 text-right">{formatUsdt(earnings.reward, false)}</td>
                <td className="px-4 py-3 text-right font-bold text-[#2DD48F]">{formatUsdt(earnings.dailyCents)}</td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-sans font-medium text-[#F2F4F8]">{t(lang, 'monthly')}</td>
                <td className="px-4 py-3 text-right">{earnings.monthlyTasks}</td>
                <td className="px-4 py-3 text-right">{formatUsdt(earnings.reward, false)}</td>
                <td className="px-4 py-3 text-right font-bold text-[#2DD48F]">{formatUsdt(earnings.monthlyCents)}</td>
              </tr>
              {isIntern ? (
                <tr>
                  <td className="px-4 py-3 font-sans font-medium text-[#F2F4F8]">
                    {lang === 'pt' ? `Total (${earnings.durationDays} dias)` : `${earnings.durationDays} Days Total`}
                  </td>
                  <td className="px-4 py-3 text-right">{earnings.dailyTasks * earnings.durationDays}</td>
                  <td className="px-4 py-3 text-right">{formatUsdt(earnings.reward, false)}</td>
                  <td className="px-4 py-3 text-right font-bold text-[#2DD48F]">{formatUsdt(earnings.totalTermCents)}</td>
                </tr>
              ) : (
                <tr>
                  <td className="px-4 py-3 font-sans font-medium text-[#F2F4F8]">{t(lang, 'yearly')}</td>
                  <td className="px-4 py-3 text-right">{earnings.annualTasks}</td>
                  <td className="px-4 py-3 text-right">{formatUsdt(earnings.reward, false)}</td>
                  <td className="px-4 py-3 text-right font-bold text-[#2DD48F]">{formatUsdt(earnings.annualCents)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Invitation & Rebate Ratio Tables */}
      <section className="grid grid-cols-1 gap-3.5">
        <div className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#242A38]">
            <h3 className="text-sm font-bold text-[#F2F4F8]">{t(lang, 'invitationRewardRatio')}</h3>
          </div>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-[#242A38]">
              <tr className="h-11">
                <td className="px-4 text-[#9AA3B5]">{t(lang, 'level1')}</td>
                <td className="px-4 text-right font-mono font-bold text-[#4CC4E3] tabular-nums">{formatBpsPercent(plan.inviteRatioL1Bps)}</td>
              </tr>
              <tr className="h-11">
                <td className="px-4 text-[#9AA3B5]">{t(lang, 'level2')}</td>
                <td className="px-4 text-right font-mono font-bold text-[#4CC4E3] tabular-nums">{formatBpsPercent(plan.inviteRatioL2Bps)}</td>
              </tr>
              <tr className="h-11">
                <td className="px-4 text-[#9AA3B5]">{t(lang, 'level3')}</td>
                <td className="px-4 text-right font-mono font-bold text-[#4CC4E3] tabular-nums">{formatBpsPercent(plan.inviteRatioL3Bps)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#242A38]">
            <h3 className="text-sm font-bold text-[#F2F4F8]">{t(lang, 'taskRebateRatio')}</h3>
          </div>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-[#242A38]">
              <tr className="h-11">
                <td className="px-4 text-[#9AA3B5]">{t(lang, 'level1')}</td>
                <td className="px-4 text-right font-mono font-bold text-[#2DD48F] tabular-nums">{formatBpsPercent(plan.rebateRatioL1Bps)}</td>
              </tr>
              <tr className="h-11">
                <td className="px-4 text-[#9AA3B5]">{t(lang, 'level2')}</td>
                <td className="px-4 text-right font-mono font-bold text-[#2DD48F] tabular-nums">{formatBpsPercent(plan.rebateRatioL2Bps)}</td>
              </tr>
              <tr className="h-11">
                <td className="px-4 text-[#9AA3B5]">{t(lang, 'level3')}</td>
                <td className="px-4 text-right font-mono font-bold text-[#2DD48F] tabular-nums">{formatBpsPercent(plan.rebateRatioL3Bps)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Activation Summary & Balance Check */}
      {isPaid && (
        <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4 sm:p-5 space-y-2.5 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#9AA3B5]">{t(lang, 'securityDeposit')}</span>
            <span className="font-mono font-bold text-[#F2F4F8] tabular-nums">{formatUsdt(depositCents)}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#9AA3B5]">{t(lang, 'withdrawableBalance')}</span>
            <span className="font-mono font-bold text-[#2DD48F] tabular-nums">{formatUsdt(withdrawableCents)}</span>
          </div>
          {rechargeCents > 0 && (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#9AA3B5]">
                  + {lang === 'pt' ? 'Crédito recarga anterior' : 'Prior recharge credit'}
                </span>
                <span className="font-mono font-bold text-[#4CC4E3] tabular-nums">
                  {formatUsdt(rechargeCents)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#242A38]">
                <span className="font-semibold text-[#F2F4F8]">
                  {lang === 'pt' ? 'Total disponível para ativação' : 'Total available for activation'}
                </span>
                <span className={`font-mono font-extrabold tabular-nums ${hasEnough ? 'text-[#2DD48F]' : 'text-[#F87171]'}`}>
                  {formatUsdt(totalAvailableCents)}
                </span>
              </div>
            </>
          )}
          {!isCurrent && !blockedByActiveVip && hasEnough && (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#242A38]">
              <span className="text-[#9AA3B5]">
                {lang === 'pt' ? 'Disponível após ativação' : 'Withdrawable after activation'}
              </span>
              <span className="font-mono font-bold text-[#2DD48F] tabular-nums">
                {formatUsdt(remainingWithdrawableCents)}
              </span>
            </div>
          )}
        </section>
      )}

      {isCurrent ? (
        <button
          type="button"
          disabled
          className="w-full min-h-[48px] rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] text-sm font-bold opacity-90"
        >
          {t(lang, 'activePlan')}
          {isIntern
            ? ` · ${internDaysLeft}${lang === 'pt' ? 'd restantes' : 'd left'}${unlockMs ? ` (${formatDateShort(new Date(unlockMs), lang)})` : ''}`
            : ''}
        </button>
      ) : isIntern && internStarted ? (
        <button
          type="button"
          disabled
          className="w-full min-h-[48px] rounded-xl bg-[#181C27] text-[#9AA3B5] text-sm font-bold"
        >
          {internExpired
            ? lang === 'pt' ? 'Expirado (90d) — já utilizado' : 'Expired (90d) — already used'
            : lang === 'pt' ? 'VIP Interno já utilizado' : 'Intern VIP already used'}
        </button>
      ) : blockedByActiveVip ? (
        <button
          type="button"
          disabled
          className="w-full min-h-[48px] rounded-xl bg-[#181C27] text-[#9AA3B5] text-sm font-bold inline-flex items-center justify-center gap-2"
        >
          <Lock className="w-4 h-4" />
          {lang === 'pt'
            ? `Apenas 1 VIP por vez (${activePlanLabel} ativo)`
            : `Only 1 active VIP at a time (${activePlanLabel} active)`}
        </button>
      ) : isIntern ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirmOpen(true)}
          className="w-full min-h-[48px] rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-sm font-bold disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {t(lang, 'activateIntern')}
        </button>
      ) : !isPaid ? (
        <p className="text-xs text-center text-[#9AA3B5] bg-[#12151D] border border-[#242A38] rounded-xl py-3.5 px-4">
          {lang === 'pt'
            ? 'Este é o nível inicial gratuito. Ative VIP Interno ou VIP0–VIP5 para desbloquear tarefas.'
            : 'This is a starter level. Activate Intern VIP or VIP0–VIP5 to unlock tasks.'}
        </p>
      ) : !hasEnough ? (
        <button
          type="button"
          onClick={() => onNavigate({ page: 'recharge' })}
          className="w-full min-h-[48px] rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-sm font-bold cursor-pointer"
        >
          {t(lang, 'rechargeNow')} ({lang === 'pt' ? 'faltam' : 'need'} {formatUsdt(missingCents)})
        </button>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirmOpen(true)}
          className="w-full min-h-[48px] rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-sm font-bold disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {activateActionLabel} — {formatUsdt(depositCents)}
        </button>
      )}

      <ConfirmModal
        open={confirmOpen}
        title={activateActionLabel}
        message={
          isIntern
            ? lang === 'pt'
              ? 'Ativar o VIP Interno gratuito (90 dias · 1 tarefa/dia a USDT 0.10)?'
              : 'Activate free Intern VIP (90 days · 1 task/day at USDT 0.10)?'
            : lang === 'pt'
            ? `Ativar ${plan.code} por ${formatUsdt(depositCents)}? Este valor ficará retido em Depósito de Segurança VIP.`
            : `Activate ${plan.code} for ${formatUsdt(depositCents)}? This amount will be locked as your VIP Security Deposit.`
        }
        confirmLabel={activateActionLabel}
        cancelLabel={t(lang, 'cancel')}
        tone="red"
        loading={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void handleConfirmActivate()}
      />
    </div>
  );
}

export function TeamReportsView({
  lang,
  user,
  wallet,
  invitations,
  onNavigate,
}: {
  lang: Lang;
  user: KbUser;
  wallet: KbWallet;
  invitations: KbInvitation[];
  onNavigate: (route: UserRoute) => void;
}) {
  const [tab, setTab] = useState<'reports' | 'team'>('reports');
  const [level, setLevel] = useState<1 | 2 | 3>(1);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [queryText, setQueryText] = useState('');

  const filteredByDate = invitations.filter((inv) => {
    const d = toDate(inv.createdAt);
    if (!d) return true;
    const iso = d.toISOString().slice(0, 10);
    if (dateFrom && iso < dateFrom) return false;
    if (dateTo && iso > dateTo) return false;
    if (queryText.trim()) {
      const q = queryText.trim().toLowerCase();
      return inv.invitedUserCode.toLowerCase().includes(q) || inv.invitedDisplayName.toLowerCase().includes(q);
    }
    return true;
  });

  const levelRows = filteredByDate.filter((inv) => {
    if (level === 1) return inv.inviterId === user.uid;
    if (level === 2) return inv.inviterL2Id === user.uid;
    return inv.inviterL3Id === user.uid;
  });

  const firstCharges = filteredByDate.filter((i) => i.firstChargeDone).length;
  const firstPush = filteredByDate.filter((i) => i.inviterId === user.uid).length;
  const newToday = filteredByDate.filter((i) => isSameUtcDay(i.createdAt)).length;
  const levelRechargeCents = levelRows.reduce((s, r) => s + r.totalRechargeCents, 0);
  const levelRechargeNum = levelRows.reduce((s, r) => s + r.rechargeCount, 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-bold text-[#F2F4F8]">{t(lang, 'teamReports')}</h1>
        <button
          type="button"
          onClick={() => onNavigate({ page: 'invitation' })}
          className="min-h-[38px] px-3.5 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-bold cursor-pointer whitespace-nowrap"
        >
          {t(lang, 'invitation')}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1 p-1 bg-[#12151D] border border-[#242A38] rounded-xl">
        <button
          type="button"
          onClick={() => setTab('reports')}
          className={`min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
            tab === 'reports' ? 'bg-[#22A6C9] text-[#071017]' : 'text-[#9AA3B5]'
          }`}
        >
          {t(lang, 'teamReports')}
        </button>
        <button
          type="button"
          onClick={() => setTab('team')}
          className={`min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
            tab === 'team' ? 'bg-[#22A6C9] text-[#071017]' : 'text-[#9AA3B5]'
          }`}
        >
          {t(lang, 'myTeam')} ({invitations.length})
        </button>
      </div>

      {/* 5 Stats */}
      <section className="grid grid-cols-2 gap-3">
        <div className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4 col-span-2">
          <p className="text-xs text-[#9AA3B5]">{t(lang, 'teamBenefits')}</p>
          <p className="font-mono text-xl font-bold text-[#2DD48F] tabular-nums mt-1">
            {formatUsdt(wallet.totalInvitationCents)}
          </p>
        </div>
        <div className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4">
          <p className="text-xs text-[#9AA3B5]">{t(lang, 'firstChargeCount')}</p>
          <p className="font-mono text-xl font-bold text-[#F2F4F8] tabular-nums mt-1">{firstCharges}</p>
        </div>
        <div className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4">
          <p className="text-xs text-[#9AA3B5]">{t(lang, 'teamSize')}</p>
          <p className="font-mono text-xl font-bold text-[#F2F4F8] tabular-nums mt-1">{filteredByDate.length}</p>
        </div>
        <div className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4">
          <p className="text-xs text-[#9AA3B5]">{t(lang, 'firstPushCount')}</p>
          <p className="font-mono text-xl font-bold text-[#F2F4F8] tabular-nums mt-1">{firstPush}</p>
        </div>
        <div className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4">
          <p className="text-xs text-[#9AA3B5]">{t(lang, 'newTeam')}</p>
          <p className="font-mono text-xl font-bold text-[#4CC4E3] tabular-nums mt-1">{newToday}</p>
        </div>
      </section>

      {/* Date Filter + Search */}
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4 grid grid-cols-2 gap-2.5">
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          aria-label={t(lang, 'from')}
          className="min-h-[42px] px-3 rounded-xl bg-[#181C27] text-xs font-mono outline-none min-w-0"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          aria-label={t(lang, 'to')}
          className="min-h-[42px] px-3 rounded-xl bg-[#181C27] text-xs font-mono outline-none min-w-0"
        />
        <div className="relative col-span-2">
          <Search className="w-4 h-4 text-[#9AA3B5] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder={t(lang, 'search')}
            className="w-full min-h-[42px] pl-9 pr-3 rounded-xl bg-[#181C27] text-xs outline-none"
          />
        </div>
      </section>

      {/* Level Tabs */}
      <div className="grid grid-cols-3 gap-1 p-1 bg-[#12151D] border border-[#242A38] rounded-xl">
        {([1, 2, 3] as const).map((lv) => (
          <button
            key={lv}
            type="button"
            onClick={() => setLevel(lv)}
            className={`min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
              level === lv ? 'bg-[#23293A] border border-[#323A4D] text-[#F2F4F8]' : 'text-[#9AA3B5]'
            }`}
          >
            {lv === 1 ? t(lang, 'level1') : lv === 2 ? t(lang, 'level2') : t(lang, 'level3')}
          </button>
        ))}
      </div>

      {tab === 'reports' ? (
        <section className="grid grid-cols-2 gap-3">
          <div className="bg-[#12151D] border border-[#242A38] rounded-2xl p-5">
            <p className="text-xs text-[#9AA3B5]">{t(lang, 'rechargeAmount')}</p>
            <p className="font-mono text-2xl font-bold text-[#2DD48F] tabular-nums mt-1">
              {formatUsdt(levelRechargeCents)}
            </p>
          </div>
          <div className="bg-[#12151D] border border-[#242A38] rounded-2xl p-5">
            <p className="text-xs text-[#9AA3B5]">{t(lang, 'rechargeNumber')}</p>
            <p className="font-mono text-2xl font-bold text-[#F2F4F8] tabular-nums mt-1">{levelRechargeNum}</p>
          </div>
        </section>
      ) : (
        <section className="bg-[#12151D] border border-[#242A38] rounded-2xl divide-y divide-[#242A38]">
          {levelRows.length === 0 ? (
            <p className="p-8 text-center text-sm text-[#9AA3B5]">{t(lang, 'noRecords')}</p>
          ) : (
            levelRows.map((inv) => (
              <div key={inv.id} className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#F2F4F8]">
                    {inv.invitedDisplayName} · <span className="font-mono text-xs text-[#4CC4E3]">{inv.invitedUserCode}</span>
                  </p>
                  <p className="text-xs text-[#9AA3B5] mt-0.5 tabular-nums">
                    {formatPlanLabel(inv.invitedPlan, lang)} · {formatDateShort(inv.createdAt, lang)}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono text-sm font-bold text-[#F2F4F8] tabular-nums">
                    {formatUsdt(inv.totalRechargeCents)}
                  </p>
                  <StatusLabel status={inv.rewardStatus} lang={lang} />
                </div>
              </div>
            ))
          )}
        </section>
      )}
    </div>
  );
}

export function InvitationView({
  lang,
  user,
  invitations,
  onNavigate,
}: {
  lang: Lang;
  user: KbUser;
  invitations: KbInvitation[];
  onNavigate: (route: UserRoute) => void;
}) {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const inviteUrl = `${origin}/?ref=${user.invitationCode}`;
  const direct = invitations.filter((i) => i.inviterId === user.uid);

  return (
    <div className="space-y-4">
      <TopSubBar title={t(lang, 'invitation')} onBack={() => onNavigate({ page: 'team' })} />

      <section className="kb-balance-surface rounded-2xl p-5 text-[#F2F4F8] flex flex-col items-center gap-5">
        <div className="p-3 bg-white rounded-2xl shrink-0">
          <QRCodeSVG value={inviteUrl} size={136} level="M" />
        </div>
        <div className="min-w-0 flex-1 space-y-3 w-full">
          <div>
            <p className="text-xs text-[#9AA3B5]">{t(lang, 'yourInviteCode')}</p>
            <div className="flex items-center justify-between gap-3 bg-[#0B0D12]/60 border border-[#242A38] rounded-xl px-3.5 py-2.5 mt-1">
              <span className="font-mono text-lg font-bold tracking-wider text-[#F2F4F8]">{user.invitationCode}</span>
              <CopyButton value={user.invitationCode} lang={lang} />
            </div>
          </div>
          <div>
            <p className="text-xs text-[#9AA3B5]">{t(lang, 'yourInviteLink')}</p>
            <div className="flex items-center justify-between gap-3 bg-[#0B0D12]/60 border border-[#242A38] rounded-xl px-3.5 py-2.5 mt-1">
              <span className="font-mono text-xs text-[#F2F4F8] truncate">{inviteUrl}</span>
              <CopyButton value={inviteUrl} lang={lang} />
            </div>
          </div>
        </div>
      </section>

      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#242A38]">
          <h2 className="text-sm font-bold text-[#F2F4F8]">
            {t(lang, 'invitedMembers')} ({direct.length})
          </h2>
        </div>
        <div className="divide-y divide-[#242A38]">
          {direct.length === 0 ? (
            <p className="p-8 text-center text-sm text-[#9AA3B5]">{t(lang, 'noRecords')}</p>
          ) : (
            direct.map((inv) => (
              <div key={inv.id} className="p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-[#F2F4F8]">
                    {inv.invitedDisplayName} · <span className="font-mono text-xs text-[#4CC4E3]">{inv.invitedUserCode}</span>
                  </p>
                  <p className="text-xs text-[#9AA3B5]">{formatDateTime(inv.createdAt, lang)}</p>
                </div>
                <StatusLabel status={inv.rewardStatus} lang={lang} />
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

export function ProfileView({
  lang,
  user,
  wallet,
  isAdmin,
  unreadCount,
  onNavigate,
  onOpenModal,
  onLogout,
  onGoAdmin,
}: {
  lang: Lang;
  user: KbUser;
  wallet: KbWallet;
  isAdmin: boolean;
  unreadCount: number;
  onNavigate: (route: UserRoute) => void;
  onOpenModal: (name: 'profile' | 'login_pw' | 'fund_pw' | 'usdt' | 'chat') => void;
  onLogout: () => void;
  onGoAdmin: () => void;
}) {
  const menuItems = [
    { label: t(lang, 'wallet'), icon: Wallet, action: () => onNavigate({ page: 'wallet' }) },
    { label: t(lang, 'loginPassword'), icon: KeyRound, action: () => onOpenModal('login_pw') },
    { label: t(lang, 'fundPassword'), icon: Lock, action: () => onOpenModal('fund_pw') },
    { label: t(lang, 'record'), icon: FileText, action: () => onNavigate({ page: 'records', tab: 'transactions' }) },
    { label: t(lang, 'usdtAccount'), icon: CreditCard, action: () => onOpenModal('usdt') },
    { label: t(lang, 'notify'), icon: Bell, badge: unreadCount, action: () => onNavigate({ page: 'notifications' }) },
    { label: t(lang, 'officialWebsite'), icon: Globe, action: () => onNavigate({ page: 'info', topic: 'website' }) },
    { label: t(lang, 'customerService'), icon: Headphones, action: () => onOpenModal('chat') },
    { label: t(lang, 'helpCenter'), icon: HelpCircle, action: () => onNavigate({ page: 'info', topic: 'help' }) },
    { label: t(lang, 'aboutUs'), icon: Info, action: () => onNavigate({ page: 'info', topic: 'about' }) },
    { label: t(lang, 'holidayAllowance'), icon: CalendarHeart, action: () => onNavigate({ page: 'info', topic: 'holiday' }) },
    { label: t(lang, 'electronicContract'), icon: FileCheck2, action: () => onNavigate({ page: 'info', topic: 'contract' }) },
    { label: t(lang, 'creditCentres'), icon: Shield, action: () => onNavigate({ page: 'info', topic: 'credit' }) },
    { label: t(lang, 'employeeBenefits'), icon: Briefcase, action: () => onNavigate({ page: 'info', topic: 'benefits' }) },
    { label: t(lang, 'legalStatement'), icon: Scale, action: () => onNavigate({ page: 'info', topic: 'legal' }) },
    { label: t(lang, 'agentsObligations'), icon: UserCheck, action: () => onNavigate({ page: 'info', topic: 'agent' }) },
    { label: t(lang, 'privacyPolicy'), icon: ShieldCheck, action: () => onNavigate({ page: 'info', topic: 'privacy' }) },
    { label: t(lang, 'termsOfUse'), icon: FileCheck2, action: () => onNavigate({ page: 'info', topic: 'terms' }) },
    { label: t(lang, 'logout'), icon: LogOut, action: onLogout },
  ];

  return (
    <div className="space-y-4">
      {/* Header & Highlighted Dual Balances Card */}
      <section className="kb-balance-surface rounded-2xl p-5 text-[#F2F4F8] space-y-4">
        <button
          type="button"
          onClick={() => onOpenModal('profile')}
          className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <UserAvatar avatarKey={user.avatarKey} name={user.name} size="xl" />
            <div className="min-w-0 space-y-1">
              <p className="text-lg font-bold text-[#F2F4F8] truncate">{user.name}</p>
              <p className="text-xs font-mono text-[#9AA3B5] tabular-nums">
                ID {user.userCode} · {formatPlanLabel(user.currentPlan, lang)}
                {isInternPlanActive(user)
                  ? ` · ${internDaysRemaining(user)}d`
                  : user.currentPlan === 'NONE' || (user.currentPlan === 'INTERN' && !isInternPlanActive(user))
                  ? ` · ${t(lang, 'noActiveVip')}`
                  : ''}
              </p>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 text-[#7C869B] shrink-0" />
        </button>

        <div className="grid grid-cols-1 rounded-xl bg-[#0B0D12]/60 border border-[#242A38] divide-y divide-[#242A38] overflow-hidden">
          <button
            type="button"
            onClick={() => onNavigate({ page: 'wallet' })}
            className="hover:bg-[#181C27]/80 p-3.5 text-left transition-colors cursor-pointer min-w-0"
          >
            <p className="text-[11px] font-medium text-[#9AA3B5]">{t(lang, 'withdrawableBalance')}</p>
            <p className="text-xl sm:text-2xl font-mono font-semibold text-[#2DD48F] tabular-nums mt-0.5 truncate">
              {formatUsdt(wallet.balanceCents)}
            </p>
            {wallet.frozenCents > 0 && (
              <p className="text-[11px] font-mono text-[#F0B44C] tabular-nums mt-0.5">
                {t(lang, 'frozenBalance')}: {formatUsdt(wallet.frozenCents)}
              </p>
            )}
          </button>

          <button
            type="button"
            onClick={() => onNavigate({ page: 'wallet' })}
            className="hover:bg-[#181C27]/80 p-3.5 text-left transition-colors cursor-pointer min-w-0"
          >
            <p className="text-[11px] font-medium text-[#9AA3B5]">{t(lang, 'rechargeBalance')}</p>
            <p className="text-xl sm:text-2xl font-mono font-semibold text-[#4CC4E3] tabular-nums mt-0.5 truncate">
              {formatUsdt(getLockedVipBalanceCents(wallet))}
            </p>
            <p className="text-[11px] text-[#7C869B] mt-0.5">{t(lang, 'usedForVip')}</p>
            {getRechargeCents(wallet) > 0 && (
              <p className="text-[11px] font-mono text-[#9AA3B5] tabular-nums mt-0.5 truncate">
                {lang === 'pt' ? 'Crédito de recarga anterior' : 'Prior recharge credit'}: {formatUsdt(getRechargeCents(wallet))}
              </p>
            )}
          </button>
        </div>

        {getInternLockedCents(wallet) > 0 && (
          <button
            type="button"
            onClick={() => onNavigate({ page: 'wallet' })}
            className="w-full rounded-xl bg-[#0B0D12]/60 hover:bg-[#181C27] border border-[#242A38] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[#F0B44C] cursor-pointer transition-colors"
          >
            <span className="truncate">
              {t(lang, 'internLocked')}:{' '}
              <strong className="font-mono tabular-nums">{formatUsdt(getInternLockedCents(wallet))}</strong>
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 font-bold">
              {hasInternExpired(user)
                ? t(lang, 'unlockIntern')
                : `${internDaysRemaining(user)}${lang === 'pt' ? 'd restantes' : 'd left'}`}
              <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </button>
        )}
      </section>

      {isAdmin && (
        <button
          type="button"
          onClick={onGoAdmin}
          className="w-full bg-[#23293A] hover:bg-[#2B3348] border border-[#323A4D] text-[#F2F4F8] rounded-2xl px-5 py-3.5 flex items-center justify-between text-sm font-bold cursor-pointer transition-colors"
        >
          <span className="inline-flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#4CC4E3]" />
            {t(lang, 'adminPanel')}
          </span>
          <ChevronRight className="w-4 h-4 text-[#9AA3B5]" />
        </button>
      )}

      {/* 2 Summary Cards */}
      <section className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => onNavigate({ page: 'records', tab: 'withdrawals' })}
          className="bg-[#12151D] border border-[#242A38] hover:border-[#22A6C9] rounded-2xl p-4 text-left cursor-pointer"
        >
          <p className="text-xs text-[#9AA3B5]">{t(lang, 'totalWithdrawals')}</p>
          <p className="font-mono text-xl font-bold text-[#F2F4F8] tabular-nums mt-1">
            {formatUsdt(wallet.totalWithdrawalCents)}
          </p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate({ page: 'records', tab: 'income' })}
          className="bg-[#12151D] border border-[#242A38] hover:border-[#22A6C9] rounded-2xl p-4 text-left cursor-pointer"
        >
          <p className="text-xs text-[#9AA3B5]">{t(lang, 'totalIncome')}</p>
          <p className="font-mono text-xl font-bold text-[#2DD48F] tabular-nums mt-1">
            {formatUsdt(wallet.totalIncomeCents)}
          </p>
        </button>
      </section>

      {/* 3-Column Menu Grid (17 items) */}
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-3 grid grid-cols-3 gap-1">
        {menuItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.action}
              className="relative flex flex-col items-center justify-center gap-2 py-4 px-2 rounded-xl hover:bg-[#1F2533] transition-colors cursor-pointer text-center min-h-[88px]"
            >
              <Icon className="w-5 h-5 text-[#4CC4E3]" />
              <span className="text-xs font-medium text-[#F2F4F8] leading-tight">{item.label}</span>
              {item.badge && item.badge > 0 ? (
                <span className="absolute top-2.5 right-3 min-w-[18px] h-[18px] px-1 rounded-full bg-[#DC3535] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {item.badge > 99 ? '99+' : item.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </section>
    </div>
  );
}

export function UserNotificationsView({
  lang,
  notifications,
  onNavigate,
}: {
  lang: Lang;
  notifications: KbNotification[];
  onNavigate: (route: UserRoute) => void;
}) {
  const markRead = async (n: KbNotification) => {
    if (n.isRead) return;
    await updateDoc(doc(db, 'kb_notifications', n.id), { isRead: true }).catch(() => {});
  };
  const markAll = async () => {
    const unread = notifications.filter((n) => !n.isRead);
    await Promise.all(unread.map((n) => updateDoc(doc(db, 'kb_notifications', n.id), { isRead: true }).catch(() => {})));
  };

  return (
    <div className="space-y-4">
      <TopSubBar
        title={t(lang, 'notify')}
        onBack={() => onNavigate({ page: 'profile' })}
        right={
          notifications.some((n) => !n.isRead) ? (
            <button type="button" onClick={() => void markAll()} className="text-xs font-semibold text-[#4CC4E3] cursor-pointer whitespace-nowrap">
              {t(lang, 'markAllRead')}
            </button>
          ) : null
        }
      />

      <div className="bg-[#12151D] border border-[#242A38] rounded-2xl divide-y divide-[#242A38]">
        {notifications.length === 0 ? (
          <p className="p-8 text-center text-sm text-[#9AA3B5]">{t(lang, 'noRecords')}</p>
        ) : (
          notifications.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => void markRead(n)}
              className={`w-full p-4 text-left space-y-1 transition-colors cursor-pointer ${
                n.isRead ? 'bg-[#12151D]' : 'bg-[#22A6C9]/12'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-bold text-[#F2F4F8]">{lang === 'pt' ? n.titlePt : n.title}</p>
                <span className="text-[11px] font-mono text-[#9AA3B5] shrink-0 tabular-nums">
                  {formatDateTime(n.createdAt, lang)}
                </span>
              </div>
              <p className="text-xs text-[#9AA3B5] leading-relaxed">{lang === 'pt' ? n.messagePt : n.message}</p>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

export function AiRobotView({
  lang,
  plans,
  currentPlan,
  onNavigate,
}: {
  lang: Lang;
  plans: KbPlan[];
  currentPlan: string;
  onNavigate: (route: UserRoute) => void;
}) {
  const sorted = [...plans].sort((a, b) => a.sortOrder - b.sortOrder);
  const [selectedCode, setSelectedCode] = useState(
    currentPlan && sorted.some((p) => p.code === currentPlan) ? currentPlan : 'VIP1'
  );
  const [days, setDays] = useState(30);
  const [teamL1, setTeamL1] = useState(5);

  const plan = sorted.find((p) => p.code === selectedCode) ?? sorted[0];
  const unit = plan?.rewardPerTaskCents ?? 35;
  const perDay = plan?.dailyTasks ?? 5;
  const ownCents = unit * perDay * days;
  const rebateCents = Math.round((ownCents * teamL1 * (plan?.rebateRatioL1Bps ?? 500)) / 10000);
  const totalCents = ownCents + rebateCents;

  return (
    <div className="space-y-4">
      <TopSubBar title={t(lang, 'aiRobot')} onBack={() => onNavigate({ page: 'home' })} />
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] flex items-center justify-center">
            <Calculator className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#F2F4F8]">
              {lang === 'pt' ? 'Simulador de Ganhos e Agenda' : 'Earnings & Schedule Planner'}
            </h2>
            <p className="text-xs text-[#9AA3B5]">
              {lang === 'pt'
                ? 'Cálculo exato em cêntimos com base nas taxas oficiais dos planos.'
                : 'Exact integer-cent projections based on live platform plan rates.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1 col-span-2">
            <span className="text-xs font-semibold text-[#9AA3B5]">{t(lang, 'plans')}</span>
            <select
              value={selectedCode}
              onChange={(e) => setSelectedCode(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#181C27] text-sm font-semibold outline-none"
            >
              {sorted.map((p) => (
                <option key={p.code} value={p.code}>
                  {formatPlanLabel(p.code)} ({formatUsdt(p.rewardPerTaskCents)}/task)
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#9AA3B5]">{lang === 'pt' ? 'Dias ativos' : 'Active days'}</span>
            <input
              type="number"
              min={1}
              max={360}
              value={days}
              onChange={(e) => setDays(Math.max(1, Math.min(360, Number(e.target.value) || 1)))}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#181C27] font-mono text-sm font-semibold tabular-nums outline-none"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#9AA3B5]">
              {lang === 'pt' ? 'Membros ativos Nível 1' : 'Active Level 1 members'}
            </span>
            <input
              type="number"
              min={0}
              max={500}
              value={teamL1}
              onChange={(e) => setTeamL1(Math.max(0, Math.min(500, Number(e.target.value) || 0)))}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#181C27] font-mono text-sm font-semibold tabular-nums outline-none"
            />
          </label>
        </div>

        <div className="grid grid-cols-3 gap-3 pt-2 border-t border-[#242A38]">
          <div>
            <p className="text-xs text-[#9AA3B5]">{lang === 'pt' ? 'Suas tarefas' : 'Own tasks'}</p>
            <p className="font-mono text-lg font-bold text-[#F2F4F8] tabular-nums mt-0.5">{formatUsdt(ownCents)}</p>
          </div>
          <div>
            <p className="text-xs text-[#9AA3B5]">{lang === 'pt' ? 'Comissão equipa' : 'Team rebate'}</p>
            <p className="font-mono text-lg font-bold text-[#4CC4E3] tabular-nums mt-0.5">{formatUsdt(rebateCents)}</p>
          </div>
          <div>
            <p className="text-xs text-[#9AA3B5]">Total</p>
            <p className="font-mono text-lg font-bold text-[#2DD48F] tabular-nums mt-0.5">{formatUsdt(totalCents)}</p>
          </div>
        </div>
      </section>
    </div>
  );
}

export function LuckyBoxView({
  lang,
  user,
  todayApprovedCount,
  claimedToday,
  onClaimed,
  onNavigate,
  onToast,
}: {
  lang: Lang;
  user: KbUser;
  todayApprovedCount: number;
  claimedToday: string | null;
  onClaimed: (label: string) => void;
  onNavigate: (route: UserRoute) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const unlocked = todayApprovedCount >= 3;

  const handleClaim = async () => {
    if (!unlocked || claimedToday) return;
    setBusy(true);
    try {
      const dayKey = todayUtcKey();
      const label =
        lang === 'pt'
          ? 'Bilhete de Bónus Diário (+10 pontos de prioridade)'
          : 'Daily Bonus Ticket (+10 priority audit points)';
      await setDoc(doc(db, 'kb_lucky_claims', `${user.uid}__${dayKey}`), {
        userId: user.uid,
        dayKey,
        rewardLabel: label,
        status: 'claimed',
        createdAt: serverTimestamp(),
      });
      onClaimed(label);
      onToast('success', lang === 'pt' ? 'Caixa aberta com sucesso!' : 'Daily reward ticket claimed!');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Claim failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <TopSubBar title={t(lang, 'luckyBox')} onBack={() => onNavigate({ page: 'home' })} />
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-6 text-center space-y-4">
        <div className="w-16 h-16 rounded-2xl bg-[#22A6C9]/12 text-[#4CC4E3] mx-auto flex items-center justify-center">
          <Gift className="w-8 h-8" />
        </div>
        <div className="space-y-1.5 max-w-sm mx-auto">
          <h2 className="text-xl font-bold text-[#F2F4F8]">{t(lang, 'luckyBox')}</h2>
          <p className="text-sm text-[#9AA3B5]">
            {lang === 'pt'
              ? `Complete 3 tarefas aprovadas hoje para desbloquear o seu bilhete diário (${todayApprovedCount}/3).`
              : `Complete 3 approved tasks today to unlock your daily reward ticket (${todayApprovedCount}/3).`}
          </p>
        </div>
        {claimedToday ? (
          <div className="p-4 rounded-xl bg-[#16C47F]/12 text-[#2DD48F] text-sm font-semibold inline-flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5" />
            <span>{claimedToday}</span>
          </div>
        ) : (
          <button
            type="button"
            disabled={!unlocked || busy}
            onClick={() => void handleClaim()}
            className="min-h-[46px] px-8 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-sm font-bold disabled:opacity-45 cursor-pointer"
          >
            {lang === 'pt' ? 'Abrir Caixa' : 'Open Lucky Box'}
          </button>
        )}
      </section>
    </div>
  );
}

export function InfoTopicView({
  lang,
  topic,
  user,
  onNavigate,
}: {
  lang: Lang;
  topic: InfoTopic;
  user: KbUser;
  onNavigate: (route: UserRoute) => void;
}) {
  const totalReviewed = user.approvedTasksCount + user.rejectedTasksCount;
  const approvalScore = totalReviewed === 0 ? 100 : Math.round((user.approvedTasksCount / totalReviewed) * 100);

  const titles: Record<InfoTopic, string> = {
    tutorial: t(lang, 'tutorial'),
    community: t(lang, 'community'),
    cpv: t(lang, 'cpv'),
    whitepaper: t(lang, 'whitePaper'),
    website: t(lang, 'officialWebsite'),
    help: t(lang, 'helpCenter'),
    about: t(lang, 'aboutUs'),
    holiday: t(lang, 'holidayAllowance'),
    contract: t(lang, 'electronicContract'),
    credit: t(lang, 'creditCentres'),
    benefits: t(lang, 'employeeBenefits'),
    legal: t(lang, 'legalStatement'),
    agent: t(lang, 'agentsObligations'),
    privacy: t(lang, 'privacyPolicy'),
    terms: t(lang, 'termsOfUse'),
  };

  const backRoute: UserRoute =
    topic === 'privacy' || topic === 'terms' ? { page: 'profile' } : { page: 'home' };

  return (
    <div className="space-y-4">
      <TopSubBar title={titles[topic]} onBack={() => onNavigate(backRoute)} />
      <article className="bg-[#12151D] border border-[#242A38] rounded-2xl p-5 sm:p-6 space-y-4 text-sm text-[#9AA3B5] leading-relaxed">
        {topic === 'privacy' || topic === 'terms' ? (
          <LegalDocumentContent docType={topic} lang={lang} />
        ) : topic === 'credit' ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Award className="w-8 h-8 text-[#4CC4E3]" />
                <div>
                  <p className="text-xs text-[#9AA3B5]">
                    {lang === 'pt' ? 'Índice real de aprovação em auditoria' : 'Real audit approval rate'}
                  </p>
                  <p className="font-mono text-3xl font-bold text-[#2DD48F] tabular-nums">{approvalScore}%</p>
                </div>
              </div>
              <div className="text-right text-xs font-mono tabular-nums space-y-0.5">
                <p className="text-[#2DD48F]">{t(lang, 'approved')}: {user.approvedTasksCount}</p>
                <p className="text-[#F87171]">{t(lang, 'rejected')}: {user.rejectedTasksCount}</p>
              </div>
            </div>
            <p>
              {lang === 'pt'
                ? 'A pontuação reflete exclusivamente as suas submissões auditadas manualmente pela equipa KlientBoost.'
                : 'Your score is derived strictly from your real manually audited task submissions on KlientBoost.'}
            </p>
          </div>
        ) : topic === 'contract' ? (
          <div className="space-y-3">
            <KbLogo size="sm" />
            <h2 className="text-base font-bold text-[#F2F4F8]">
              {lang === 'pt' ? 'Acordo Eletrónico de Participação' : 'Electronic Contributor Agreement'}
            </h2>
            <p>
              {lang === 'pt' ? 'Colaborador:' : 'Contributor:'} <strong className="text-[#F2F4F8]">{user.name}</strong> ({user.userCode})
            </p>
            <p>
              {lang === 'pt' ? 'Plano Atual:' : 'Current Plan:'} <strong className="text-[#F2F4F8]">{formatPlanLabel(user.currentPlan)}</strong> ·{' '}
              {t(lang, 'effectiveDate')}: {formatDateShort(user.planEffectiveDate, lang)}
            </p>
            <p>
              {lang === 'pt'
                ? '1. Todas as tarefas devem ser concluídas de forma autêntica (assistir vídeos, visitar páginas ou seguir canais oficiais). É proibida a reutilização de capturas de ecrã ou o uso de automação.'
                : '1. All tasks must be completed authentically (watching videos, visiting official sites, or following official pages). Reusing screenshots or automated scripts is prohibited.'}
            </p>
            <p>
              {lang === 'pt'
                ? '2. Os créditos e levantamentos em USDT são processados exclusivamente após verificação manual pelo administrador e registados num livro-razão imutável.'
                : '2. USDT credits and withdrawals are processed solely after manual administrator verification and recorded in an immutable transaction ledger.'}
            </p>
            <p>
              {lang === 'pt'
                ? '3. Os pacotes VIP (VIP0–VIP5) são ativados diretamente pelo utilizador em Planos usando saldo aprovado, desbloqueando os links de vídeos diários.'
                : '3. VIP packages (VIP0–VIP5) are activated directly by the user in Plans using approved balance, unlocking daily video links.'}
            </p>
          </div>
        ) : topic === 'tutorial' ? (
          <ol className="list-decimal pl-5 space-y-2.5 text-[#F2F4F8]">
            <li>{lang === 'pt' ? 'Carregue o seu saldo em USDT, informe o ID de Transação + comprovativo e aguarde aprovação.' : 'Recharge your USDT balance, enter your Transaction ID + proof screenshot, and wait for approval.'}</li>
            <li>{lang === 'pt' ? 'Abra Planos e ative um pacote VIP (VIP0–VIP5) para liberar os links de TikTok, Facebook, YouTube e Instagram.' : 'Open Plans and activate a VIP package (VIP0–VIP5) to unlock TikTok, Facebook, YouTube, and Instagram links.'}</li>
            <li>{lang === 'pt' ? 'Clique em "Abrir Link" (o sistema regista o momento exato de abertura) e execute a ação real.' : 'Click "Open Link" (the server logs the exact timestamp) and complete the genuine action.'}</li>
            <li>{lang === 'pt' ? 'Carregue uma captura de ecrã original (JPG/PNG/WEBP, máx. 5 MB) e clique em Submeter.' : 'Upload an original proof screenshot (JPG/PNG/WEBP, max 5 MB) and click Submit.'}</li>
            <li>{lang === 'pt' ? 'Após aprovação do administrador, a recompensa em USDT é creditada no seu saldo.' : 'Once approved by an administrator, the USDT reward is credited to your wallet.'}</li>
            <li>{lang === 'pt' ? 'Configure a sua Conta USDT (BEP20 / POL Polygon) e Senha de Fundos de 6 dígitos para pedir levantamentos.' : 'Bind your USDT Account (BEP20 / POL Polygon) and 6-digit Fund Password to submit withdrawals.'}</li>
          </ol>
        ) : topic === 'community' ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-[#F2F4F8] font-bold">
              <Users className="w-5 h-5 text-[#4CC4E3]" />
              <span>{lang === 'pt' ? 'Canais Oficiais da Comunidade' : 'Official Community Channels'}</span>
            </div>
            <p>
              {lang === 'pt'
                ? 'Partilhe o seu código de convite com amigos, acompanhe o crescimento em 3 níveis na aba Equipa e consulte o Apoio ao Cliente para dúvidas.'
                : 'Share your invitation code with peers, track 3-level team activity inside Team Reports, and contact Customer Service directly for assistance.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <p>
              {lang === 'pt'
                ? `KlientBoost opera com foco em transparência total: ações reais de descoberta de criadores (sem gostos falsos), verificação manual de comprovativos com hash SHA-256 único e contabilidade exata em cêntimos de USDT.`
                : `KlientBoost operates on full transparency: authentic creator discovery actions (no fake likes), manual proof auditing with unique SHA-256 duplicate checks, and exact-cent USDT ledger accounting.`}
            </p>
            <p>
              {lang === 'pt'
                ? 'Para suporte dedicado sobre este tópico, abra o chat de Apoio ao Cliente no menu superior.'
                : 'For dedicated questions regarding this policy, open Customer Service chat from the top bar.'}
            </p>
          </div>
        )}
      </article>
    </div>
  );
}
