import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Loader2,
  Lock,
  Unlock,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { UploadedProof } from '../lib/api';
import {
  getInternUnlockMillis,
  hasInternExpired,
  internDaysRemaining,
  isInternPlanActive,
} from '../lib/defaultCatalog';
import { submitRechargeRequest, submitWithdrawalRequest, unlockInternBalance } from '../lib/firestoreActions';
import {
  formatBpsPercent,
  formatDateShort,
  formatDateTime,
  formatNetworkLabel,
  formatSignedUsdt,
  formatUsdt,
  getExplorerUrl,
  getInternLockedCents,
  getLockedVipBalanceCents,
  getMaxRechargePolCents,
  getMinRechargePolCents,
  getPolAddress,
  getRechargeCents,
  isSameUtcDay,
  isValidTransactionId,
  isValidTxHash,
  maskAddress,
  OFFICIAL_BEP20_ADDRESS,
  OFFICIAL_BEP20_QR_URL,
  OFFICIAL_POL_ADDRESS,
  OFFICIAL_POL_QR_URL,
  parseUsdtInputToCents,
  truncateMiddle,
} from '../lib/format';
import { t } from '../lib/i18n';
import type {
  ActiveUsdtMethod,
  KbRechargeRequest,
  KbSettings,
  KbTransaction,
  KbUser,
  KbWallet,
  KbWithdrawalRequest,
  Lang,
  UserRoute,
} from '../types/klientboost';
import { CopyButton, ProofUploader, StatusLabel, UserAvatar } from './SharedUi';

function SubHeader({
  title,
  onBack,
  rightLabel,
  onRight,
}: {
  title: string;
  onBack: () => void;
  rightLabel?: string;
  onRight?: () => void;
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
      {rightLabel && onRight ? (
        <button
          type="button"
          onClick={onRight}
          className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-[#4CC4E3] hover:bg-[#181C27] cursor-pointer whitespace-nowrap"
        >
          {rightLabel}
        </button>
      ) : (
        <span className="w-[40px]" />
      )}
    </div>
  );
}

export function WalletView({
  lang,
  user,
  wallet,
  transactions,
  onNavigate,
  onToast,
}: {
  lang: Lang;
  user: KbUser;
  wallet: KbWallet;
  transactions: KbTransaction[];
  onNavigate: (route: UserRoute) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [unlocking, setUnlocking] = useState(false);

  const todayIncomeCents = transactions
    .filter(
      (tx) =>
        isSameUtcDay(tx.createdAt) &&
        tx.amountCents > 0 &&
        ['task_reward', 'invitation', 'rebate', 'fund_income'].includes(tx.type)
    )
    .reduce((acc, tx) => acc + tx.amountCents, 0);

  const rechargeCents = getRechargeCents(wallet);
  const lockedVipCents = getLockedVipBalanceCents(wallet);
  const lockedCents = getInternLockedCents(wallet);
  const internActive = isInternPlanActive(user);
  const internReady = hasInternExpired(user);
  const unlockMs = getInternUnlockMillis(user);
  const daysLeft = internDaysRemaining(user);

  const handleUnlockIntern = async () => {
    setUnlocking(true);
    try {
      const res = await unlockInternBalance();
      onToast(
        'success',
        lang === 'pt'
          ? `${formatUsdt(res.unlockedCents)} liberado para o Saldo Disponível para Saque!`
          : `${formatUsdt(res.unlockedCents)} released to your Withdrawable Balance!`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not release Intern balance.');
    } finally {
      setUnlocking(false);
    }
  };

  const rows = [
    { label: t(lang, 'todaysIncome'), cents: todayIncomeCents, positive: true, tab: 'today' as const },
    { label: t(lang, 'totalFundIncome'), cents: wallet.totalFundIncomeCents, positive: true, tab: 'fund' as const },
    { label: t(lang, 'totalIncome'), cents: wallet.totalIncomeCents, positive: true, tab: 'income' as const },
    { label: t(lang, 'totalInvitationRewards'), cents: wallet.totalInvitationCents, positive: true, tab: 'invitation' as const },
    { label: t(lang, 'totalRecharge'), cents: wallet.totalRechargeCents, positive: false, tab: 'recharges' as const },
    { label: t(lang, 'totalWithdrawal'), cents: wallet.totalWithdrawalCents, positive: false, tab: 'withdrawals' as const },
  ];

  return (
    <div className="space-y-4">
      <SubHeader
        title={t(lang, 'wallet')}
        onBack={() => onNavigate({ page: 'profile' })}
        rightLabel={t(lang, 'record')}
        onRight={() => onNavigate({ page: 'records', tab: 'transactions' })}
      />

      {/* Dark Dual Balance Card */}
      <section className="kb-balance-surface rounded-2xl p-5 sm:p-6 text-[#F2F4F8] space-y-4">
        <div className="flex items-center gap-3">
          <UserAvatar avatarKey={user.avatarKey} name={user.name} size="md" />
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#F2F4F8] truncate">{user.name}</p>
            <p className="text-xs font-mono text-[#9AA3B5] tabular-nums">ID {user.userCode}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 rounded-xl bg-[#0B0D12]/60 border border-[#242A38] divide-y divide-[#242A38] overflow-hidden">
          <div className="p-4 space-y-0.5">
            <p className="text-xs font-medium text-[#9AA3B5]">{t(lang, 'withdrawableBalance')}</p>
            <p className="font-mono text-2xl sm:text-3xl font-semibold text-[#2DD48F] tracking-tight tabular-nums">
              {formatUsdt(wallet.balanceCents)}
            </p>
            {wallet.frozenCents > 0 ? (
              <p className="text-[11px] font-mono text-[#F0B44C] tabular-nums">
                {t(lang, 'frozenBalance')}: {formatUsdt(wallet.frozenCents)}
              </p>
            ) : (
              <p className="text-[11px] text-[#7C869B]">
                {lang === 'pt' ? 'Depósitos, ganhos de tarefas e convites' : 'Deposits, task & invitation earnings'}
              </p>
            )}
          </div>

          <div className="p-4 space-y-0.5">
            <p className="text-xs font-medium text-[#9AA3B5]">{t(lang, 'rechargeBalance')}</p>
            <p className="font-mono text-2xl sm:text-3xl font-semibold text-[#4CC4E3] tracking-tight tabular-nums">
              {formatUsdt(lockedVipCents)}
            </p>
            <p className="text-[11px] text-[#7C869B] mt-0.5">
              {t(lang, 'usedForVip')}
            </p>
            {rechargeCents > 0 && (
              <p className="text-[11px] font-mono text-[#9AA3B5] tabular-nums">
                {lang === 'pt' ? 'Crédito de recarga anterior' : 'Prior recharge credit'}: {formatUsdt(rechargeCents)}
              </p>
            )}
          </div>
        </div>

        {(lockedCents > 0 || internActive) && (
          <div className="rounded-xl bg-[#0B0D12]/60 border border-[#242A38] p-3.5 flex flex-col items-stretch justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              {internReady ? (
                <Unlock className="w-4 h-4 text-[#2DD48F] shrink-0 mt-0.5" />
              ) : (
                <Clock className="w-4 h-4 text-[#F0B44C] shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#F2F4F8]">
                  {t(lang, 'internLocked')}:{' '}
                  <span className="font-mono tabular-nums text-[#F0B44C]">{formatUsdt(lockedCents)}</span>
                </p>
                <p className="text-[11px] text-[#9AA3B5]">
                  {internReady
                    ? lang === 'pt'
                      ? 'Período de 90 dias concluído — pronto a liberar para saque.'
                      : '90-day period complete — ready to release for withdrawal.'
                    : lang === 'pt'
                    ? `${daysLeft} dias restantes${unlockMs ? ` · libera em ${formatDateShort(new Date(unlockMs), lang)}` : ''}`
                    : `${daysLeft} days remaining${unlockMs ? ` · unlocks ${formatDateShort(new Date(unlockMs), lang)}` : ''}`}
                </p>
              </div>
            </div>
            {internReady && lockedCents > 0 && (
              <button
                type="button"
                disabled={unlocking}
                onClick={() => void handleUnlockIntern()}
                className="min-h-[38px] px-4 rounded-xl bg-[#16C47F] hover:bg-[#12A86C] text-[#051610] text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
              >
                {unlocking && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t(lang, 'unlockIntern')}
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => onNavigate({ page: 'recharge' })}
            className="min-h-[46px] rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-sm font-bold transition-colors cursor-pointer"
          >
            {t(lang, 'recharge')}
          </button>
          <button
            type="button"
            onClick={() => onNavigate({ page: 'withdraw' })}
            className="min-h-[46px] rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-sm font-bold transition-colors cursor-pointer"
          >
            {t(lang, 'withdrawal')}
          </button>
        </div>
      </section>

      {/* Summary Rows */}
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl divide-y divide-[#242A38]">
        {rows.map((row) => (
          <button
            key={row.label}
            type="button"
            onClick={() => onNavigate({ page: 'records', tab: row.tab })}
            className="w-full min-h-[58px] px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#1F2533]/70 transition-colors cursor-pointer text-left"
          >
            <span className="text-sm font-medium text-[#F2F4F8]">{row.label}</span>
            <span className="inline-flex items-center gap-2 shrink-0">
              <span
                className={`font-mono text-sm font-bold tabular-nums ${
                  row.positive && row.cents > 0 ? 'text-[#2DD48F]' : 'text-[#F2F4F8]'
                }`}
              >
                {formatUsdt(row.cents)}
              </span>
              <ChevronRight className="w-4 h-4 text-[#9AA3B5]" />
            </span>
          </button>
        ))}
      </section>
    </div>
  );
}

const RECHARGE_PRESETS = [20, 50, 125, 350, 500, 980, 1000, 2300];

export function RechargeView({
  lang,
  wallet,
  settings,
  onNavigate,
  onToast,
}: {
  lang: Lang;
  wallet: KbWallet;
  settings: KbSettings;
  onNavigate: (route: UserRoute) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [amount, setAmount] = useState('50');
  const [method, setMethod] = useState<ActiveUsdtMethod>('USDT-BEP20');
  const [transactionId, setTransactionId] = useState('');
  const [amountSent, setAmountSent] = useState('50');
  const [proof, setProof] = useState<UploadedProof | null>(null);
  const [busy, setBusy] = useState(false);

  const address = method === 'USDT-BEP20' ? settings.bep20Address : getPolAddress(settings);
  const minCents = method === 'USDT-BEP20' ? settings.minRechargeBep20Cents : getMinRechargePolCents(settings);
  const maxCents = method === 'USDT-BEP20' ? settings.maxRechargeBep20Cents : getMaxRechargePolCents(settings);
  const txIdValid = isValidTransactionId(transactionId);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!proof) {
      onToast('error', t(lang, 'uploadProof'));
      return;
    }
    if (!txIdValid) {
      onToast(
        'error',
        lang === 'pt'
          ? 'Insira um ID de transação válido (4–120 caracteres: letras, números, . - _).'
          : 'Enter a valid Transaction ID (4–120 chars: letters, numbers, . - _).'
      );
      return;
    }
    setBusy(true);
    try {
      await submitRechargeRequest({
        amount,
        amountSent,
        method,
        transactionId: transactionId.trim(),
        proofImageUrl: proof.url,
        proofSha256: proof.sha256,
      });
      setTransactionId('');
      setProof(null);
      onToast(
        'success',
        lang === 'pt'
          ? 'Pedido enviado! Após aprovação do admin, entra no Saldo Disponível para Saque.'
          : 'Recharge submitted! Once approved, it credits your Withdrawable Balance.'
      );
      onNavigate({ page: 'records', tab: 'recharges' });
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Recharge submission failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      <SubHeader
        title={t(lang, 'recharge')}
        onBack={() => onNavigate({ page: 'wallet' })}
        rightLabel={t(lang, 'record')}
        onRight={() => onNavigate({ page: 'records', tab: 'recharges' })}
      />

      {/* Balance Card */}
      <section className="kb-balance-surface rounded-2xl p-5 text-white space-y-1">
        <p className="text-xs text-[#9AA3B5]">{t(lang, 'withdrawableBalance')}</p>
        <p className="font-mono text-3xl font-extrabold text-[#2DD48F] tabular-nums">{formatUsdt(wallet.balanceCents)}</p>
        <p className="text-[11px] text-[#9AA3B5] leading-relaxed">
          {lang === 'pt'
            ? 'Os depósitos aprovados entram no Saldo Disponível para Saque. Pode levantar ou ativar um VIP manualmente em Planos.'
            : 'Approved deposits credit your Withdrawable Balance. You can withdraw them or activate a VIP manually in Plans.'}
        </p>
      </section>

      {/* Amount Selection */}
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4 sm:p-5 space-y-3.5">
        <h2 className="text-sm font-bold text-[#F2F4F8]">{t(lang, 'rechargeOptions')}</h2>
        <div className="grid grid-cols-4 gap-2">
          {RECHARGE_PRESETS.map((val) => {
            const selected = Number(amount) === val;
            return (
              <button
                key={val}
                type="button"
                onClick={() => {
                  setAmount(String(val));
                  setAmountSent(String(val));
                }}
                className={`min-h-[42px] rounded-xl font-mono text-xs sm:text-sm font-bold tabular-nums transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[#22A6C9] text-[#071017]'
                    : 'bg-[#181C27] text-[#F2F4F8] hover:bg-[#22A6C9]/20'
                }`}
              >
                {val}
              </button>
            );
          })}
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-semibold text-[#9AA3B5]">
            {t(lang, 'otherAmounts')} ({formatUsdt(minCents, false)} – {formatUsdt(maxCents, false)} USDT)
          </span>
          <input
            type="number"
            step="0.01"
            min={minCents / 100}
            max={maxCents / 100}
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#181C27] font-mono text-sm font-semibold tabular-nums text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
          />
        </label>
      </section>

      {/* Network Method Radio + Address + QR */}
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4 sm:p-5 space-y-4">
        <h2 className="text-sm font-bold text-[#F2F4F8]">{t(lang, 'selectMethod')}</h2>
        <div className="space-y-2.5">
          {(
            [
              {
                id: 'USDT-BEP20' as const,
                label: 'USDT-BEP20',
                range: `${formatUsdt(settings.minRechargeBep20Cents, false)} – ${formatUsdt(settings.maxRechargeBep20Cents, false)}`,
              },
              {
                id: 'USDT-POL' as const,
                label: 'USDT-POL (Polygon)',
                range: `${formatUsdt(getMinRechargePolCents(settings), false)} – ${formatUsdt(getMaxRechargePolCents(settings), false)}`,
              },
            ]
          ).map((opt) => {
            const active = method === opt.id;
            return (
              <label
                key={opt.id}
                className={`flex items-center justify-between gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                  active ? 'border-[#22A6C9] bg-[#22A6C9]/12' : 'border-[#242A38] bg-[#181C27]/50'
                }`}
              >
                <div className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="rechargeMethod"
                    checked={active}
                    onChange={() => setMethod(opt.id)}
                    className="w-4 h-4 accent-[#22A6C9]"
                  />
                  <div>
                    <p className="text-sm font-bold text-[#F2F4F8]">{opt.label}</p>
                    <p className="text-xs font-mono text-[#9AA3B5] tabular-nums">{opt.range} USDT</p>
                  </div>
                </div>
              </label>
            );
          })}
        </div>

        <div className="p-4 rounded-xl bg-[#181C27] space-y-3">
          <div className="flex flex-col items-center gap-3.5">
            {method === 'USDT-BEP20' && address.trim().toLowerCase() === OFFICIAL_BEP20_ADDRESS.toLowerCase() ? (
              <div className="rounded-xl overflow-hidden bg-[#050609] p-0.5 shrink-0 border border-[#242A38]">
                <img
                  src={OFFICIAL_BEP20_QR_URL}
                  alt="USDT-BEP20 QR"
                  className="w-[128px] h-[128px] object-contain"
                />
              </div>
            ) : method === 'USDT-POL' && address.trim().toLowerCase() === OFFICIAL_POL_ADDRESS.toLowerCase() ? (
              <div className="w-[128px] h-[128px] rounded-xl overflow-hidden bg-black border border-[#242A38] shrink-0 relative">
                <img
                  src={OFFICIAL_POL_QR_URL}
                  alt="USDT-POL (Polygon) QR"
                  className="absolute left-[-0.4%] top-[-4.8%] w-[111.2%] h-auto max-w-none"
                />
              </div>
            ) : (
              <div className="p-2.5 bg-white rounded-xl border border-[#242A38] shrink-0">
                <QRCodeSVG value={address} size={116} level="M" />
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-2 w-full">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#9AA3B5]">
                  {t(lang, 'depositAddress')} ({formatNetworkLabel(method, lang)})
                </span>
                <CopyButton value={address} lang={lang} />
              </div>
              <p className="font-mono text-xs text-[#F2F4F8] break-all bg-[#12151D] p-2.5 rounded-lg border border-[#242A38]">
                {address}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Step 2: Proof */}
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4 sm:p-5 space-y-3.5">
        <h2 className="text-sm font-bold text-[#F2F4F8]">{t(lang, 'step2Proof')}</h2>
        <ProofUploader lang={lang} value={proof} onChange={setProof} onError={(m) => onToast('error', m)} />

        <label className="block space-y-1">
          <span className="text-xs font-semibold text-[#F2F4F8]">
            {t(lang, 'txHash')} <span className="text-[#F87171]">*</span>
          </span>
          <input
            type="text"
            required
            minLength={4}
            maxLength={120}
            value={transactionId}
            onChange={(e) => setTransactionId(e.target.value)}
            placeholder={lang === 'pt' ? 'Ex: 123456789012 ou TX-2026-001' : 'e.g. 123456789012 or TX-2026-001'}
            className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#181C27] font-mono text-xs text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
          />
          <span className="block text-[11px] text-[#9AA3B5]">
            {lang === 'pt'
              ? 'Informe o ID/referência da transação do comprovativo (4–120 caracteres: letras, números, ponto, hífen ou _).'
              : 'Enter the transaction ID/reference from your payment receipt (4–120 chars: letters, numbers, . - _).'}
          </span>
        </label>

        <label className="block space-y-1">
          <span className="text-xs font-semibold text-[#F2F4F8]">
            {t(lang, 'amountSent')} <span className="text-[#F87171]">*</span>
          </span>
          <input
            type="number"
            step="0.01"
            min="0.01"
            required
            value={amountSent}
            onChange={(e) => setAmountSent(e.target.value)}
            className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#181C27] font-mono text-sm font-semibold tabular-nums text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
          />
        </label>

        <button
          type="submit"
          disabled={busy || !proof || !txIdValid}
          className="w-full min-h-[48px] rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-sm font-bold disabled:opacity-45 inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {t(lang, 'submitRecharge')}
        </button>
      </section>
    </form>
  );
}

const WITHDRAW_AMOUNTS = [1, 5, 10, 50, 100, 500, 1000, 3000, 5000, 10000, 50000];

export function WithdrawView({
  lang,
  user,
  wallet,
  settings,
  onNavigate,
  onOpenUsdtAccount,
  onOpenFundPassword,
  onToast,
}: {
  lang: Lang;
  user: KbUser;
  wallet: KbWallet;
  settings: KbSettings;
  onNavigate: (route: UserRoute) => void;
  onOpenUsdtAccount: () => void;
  onOpenFundPassword: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [amount, setAmount] = useState('10');
  const [fundPassword, setFundPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const amountCents = parseUsdtInputToCents(amount) ?? 0;
  const feeCents = amountCents > 0 ? Math.round((amountCents * settings.withdrawalFeeBps) / 10000) : 0;
  const finalCents = Math.max(0, amountCents - feeCents);

  const hasAddress = Boolean(user.savedWithdrawNetwork && user.savedWithdrawAddress);
  const isLegacyTrc20 = user.savedWithdrawNetwork === 'TRC20';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!hasAddress || isLegacyTrc20) {
      onOpenUsdtAccount();
      return;
    }
    if (!user.hasFundPassword) {
      onOpenFundPassword();
      return;
    }
    setBusy(true);
    try {
      await submitWithdrawalRequest({ amount, fundPassword });
      setFundPassword('');
      onToast('success', lang === 'pt' ? 'Pedido de levantamento submetido! Valor congelado até envio.' : 'Withdrawal submitted! Amount frozen pending admin payout.');
      onNavigate({ page: 'records', tab: 'withdrawals' });
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Withdrawal failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      <SubHeader
        title={t(lang, 'withdraw')}
        onBack={() => onNavigate({ page: 'wallet' })}
        rightLabel={t(lang, 'record')}
        onRight={() => onNavigate({ page: 'records', tab: 'withdrawals' })}
      />

      {/* Balance Card */}
      <section className="kb-balance-surface rounded-2xl p-5 text-white space-y-1">
        <p className="text-xs text-[#9AA3B5]">{t(lang, 'withdrawableBalance')}</p>
        <p className="font-mono text-3xl font-extrabold tabular-nums">{formatUsdt(wallet.balanceCents)}</p>
        {wallet.frozenCents > 0 && (
          <p className="text-xs text-[#C5CDDC] font-mono tabular-nums">
            {t(lang, 'frozenBalance')}: {formatUsdt(wallet.frozenCents)}
          </p>
        )}
        <p className="text-[11px] text-[#9AA3B5]">
          {lang === 'pt'
            ? `Apenas o Saldo Disponível para Saque pode ser levantado. Taxa: ${formatBpsPercent(settings.withdrawalFeeBps)}.`
            : `Only Withdrawable Balance can be withdrawn (excludes locked VIP deposit & Intern balance). Fee: ${formatBpsPercent(settings.withdrawalFeeBps)}.`}
        </p>
      </section>

      {/* Saved Method */}
      <button
        type="button"
        onClick={onOpenUsdtAccount}
        className="w-full bg-[#12151D] border border-[#242A38] hover:border-[#22A6C9] rounded-2xl p-4 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
      >
        <div className="min-w-0">
          <p className="text-xs text-[#9AA3B5]">{t(lang, 'withdrawalMethod')}</p>
          <p className="text-sm font-bold font-mono text-[#F2F4F8] mt-0.5 truncate">
            {hasAddress
              ? `${formatNetworkLabel(user.savedWithdrawNetwork!, lang)} · ${maskAddress(user.savedWithdrawAddress!)}`
              : t(lang, 'notBound')}
          </p>
          {isLegacyTrc20 && (
            <p className="text-[11px] text-[#9AA3B5] mt-1">
              {lang === 'pt'
                ? 'A rede TRC-20 foi substituída por POL (Polygon). Toque aqui para atualizar para BEP20 ou POL.'
                : 'TRC-20 was replaced by POL (Polygon). Tap here to update to BEP20 or POL.'}
            </p>
          )}
        </div>
        <ChevronRight className="w-4 h-4 text-[#9AA3B5] shrink-0" />
      </button>

      {/* Amount Grid */}
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div className="grid grid-cols-4 gap-2">
          {WITHDRAW_AMOUNTS.map((val) => {
            const selected = Number(amount) === val;
            return (
              <button
                key={val}
                type="button"
                onClick={() => setAmount(String(val))}
                className={`min-h-[42px] rounded-xl font-mono text-xs sm:text-sm font-bold tabular-nums transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[#22A6C9] text-[#071017] font-bold'
                    : 'bg-[#181C27] text-[#F2F4F8] border border-[#242A38] hover:bg-[#1F2533]'
                }`}
              >
                {val.toLocaleString('en-US')}
              </button>
            );
          })}
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-semibold text-[#9AA3B5]">
            {t(lang, 'customAmount')} ({formatUsdt(settings.minWithdrawalCents, false)} – {formatUsdt(settings.maxWithdrawalCents, false)})
          </span>
          <input
            type="number"
            step="0.01"
            min={settings.minWithdrawalCents / 100}
            max={settings.maxWithdrawalCents / 100}
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#181C27] font-mono text-sm font-semibold tabular-nums text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
          />
        </label>

        <div className="pt-2 border-t border-[#242A38] space-y-1.5 text-xs">
          <div className="flex items-center justify-between text-[#9AA3B5]">
            <span>{t(lang, 'fee')} ({formatBpsPercent(settings.withdrawalFeeBps)})</span>
            <span className="font-mono tabular-nums">{formatUsdt(feeCents)}</span>
          </div>
          <div className="flex items-center justify-between text-sm font-bold text-[#F2F4F8]">
            <span>{t(lang, 'finalAmount')}</span>
            <span className="font-mono text-[#2DD48F] tabular-nums">{formatUsdt(finalCents)}</span>
          </div>
        </div>
      </section>

      {/* Fund Password & Submit */}
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#F2F4F8]">{t(lang, 'fundPassword6')}</span>
          {!user.hasFundPassword && (
            <button
              type="button"
              onClick={onOpenFundPassword}
              className="text-xs font-semibold text-[#4CC4E3] hover:underline cursor-pointer"
            >
              {t(lang, 'setFundPasswordFirst')}
            </button>
          )}
        </div>
        <div className="relative">
          <Lock className="w-4 h-4 text-[#9AA3B5] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="password"
            inputMode="numeric"
            required
            maxLength={6}
            value={fundPassword}
            onChange={(e) => setFundPassword(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="••••••"
            className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl bg-[#181C27] font-mono text-base tracking-[0.35em] text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
          />
        </div>

        <button
          type="submit"
          disabled={busy || isLegacyTrc20 || amountCents <= 0 || fundPassword.length !== 6}
          className="w-full min-h-[48px] rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-sm font-bold disabled:opacity-45 inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {t(lang, 'submit')}
        </button>
      </section>
    </form>
  );
}

function formatTxType(type: KbTransaction['type'], lang: Lang): string {
  const map: Record<KbTransaction['type'], { en: string; pt: string }> = {
    recharge: { en: 'Recharge', pt: 'Carregamento' },
    withdrawal: { en: 'Withdrawal', pt: 'Levantamento' },
    withdrawal_freeze: { en: 'Withdrawal Frozen', pt: 'Levantamento Congelado' },
    withdrawal_refund: { en: 'Withdrawal Refund', pt: 'Reembolso de Levantamento' },
    task_reward: { en: 'Task Reward', pt: 'Recompensa de Tarefa' },
    invitation: { en: 'Invitation Reward', pt: 'Recompensa de Convite' },
    rebate: { en: 'Team Rebate', pt: 'Comissão da Equipa' },
    admin_adjust: { en: 'Admin Adjustment', pt: 'Ajuste Admin' },
    fund_income: { en: 'Fund Income', pt: 'Rendimento de Fundos' },
    vip_activation: { en: 'VIP Activation', pt: 'Ativação VIP' },
    balance_transfer: { en: 'VIP Balance Transfer', pt: 'Transferência para VIP' },
    intern_unlock: { en: 'Intern VIP Release', pt: 'Liberação VIP Interno' },
  };
  return map[type]?.[lang] ?? type.replace(/_/g, ' ');
}

function accountTag(account: KbTransaction['account'], lang: Lang): { label: string; cls: string } | null {
  if (account === 'recharge') {
    return { label: lang === 'pt' ? 'Recarga VIP' : 'VIP Recharge', cls: 'bg-[#22A6C9]/12 text-[#4CC4E3]' };
  }
  if (account === 'withdrawable') {
    return { label: lang === 'pt' ? 'Saque' : 'Withdrawable', cls: 'bg-[#16C47F]/12 text-[#2DD48F]' };
  }
  if (account === 'intern_locked') {
    return { label: 'Intern 90d', cls: 'bg-[#E5A031]/12 text-[#F0B44C]' };
  }
  return null;
}

export function RecordsView({
  lang,
  initialTab = 'transactions',
  transactions,
  recharges,
  withdrawals,
  onNavigate,
}: {
  lang: Lang;
  initialTab?: 'transactions' | 'recharges' | 'withdrawals' | 'income' | 'invitation' | 'today' | 'fund';
  transactions: KbTransaction[];
  recharges: KbRechargeRequest[];
  withdrawals: KbWithdrawalRequest[];
  onNavigate: (route: UserRoute) => void;
}) {
  const mappedInitial =
    initialTab === 'recharges' ? 'recharges' : initialTab === 'withdrawals' ? 'withdrawals' : 'transactions';
  const [tab, setTab] = useState<'transactions' | 'recharges' | 'withdrawals'>(mappedInitial);
  const [txFilter, setTxFilter] = useState<'all' | 'today' | 'income' | 'invitation' | 'fund'>(
    initialTab === 'today' || initialTab === 'income' || initialTab === 'invitation' || initialTab === 'fund'
      ? initialTab
      : 'all'
  );

  const filteredTx = transactions.filter((tx) => {
    if (txFilter === 'today') return isSameUtcDay(tx.createdAt);
    if (txFilter === 'income') return ['task_reward', 'invitation', 'rebate', 'fund_income'].includes(tx.type);
    if (txFilter === 'invitation') return ['invitation', 'rebate'].includes(tx.type);
    if (txFilter === 'fund') return tx.type === 'fund_income';
    return true;
  });

  return (
    <div className="space-y-4">
      <SubHeader title={t(lang, 'record')} onBack={() => onNavigate({ page: 'wallet' })} />

      <div className="grid grid-cols-3 gap-1 p-1 bg-[#12151D] border border-[#242A38] rounded-xl">
        {(
          [
            { id: 'transactions', label: lang === 'pt' ? 'Transações' : 'Transactions' },
            { id: 'recharges', label: t(lang, 'recharges') },
            { id: 'withdrawals', label: t(lang, 'withdrawals') },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              tab === item.id ? 'bg-[#22A6C9] text-[#071017]' : 'text-[#9AA3B5] hover:text-[#F2F4F8]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'transactions' && (
        <>
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {(
              [
                { id: 'all', label: t(lang, 'all') },
                { id: 'today', label: lang === 'pt' ? 'Hoje' : 'Today' },
                { id: 'income', label: lang === 'pt' ? 'Rendimentos' : 'Income' },
                { id: 'invitation', label: lang === 'pt' ? 'Convites' : 'Invitations' },
                { id: 'fund', label: lang === 'pt' ? 'Fundos' : 'Fund' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTxFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap border cursor-pointer ${
                  txFilter === f.id
                    ? 'bg-[#23293A] text-[#F2F4F8] border-[#384156]'
                    : 'bg-[#12151D] text-[#9AA3B5] border-[#242A38]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="bg-[#12151D] border border-[#242A38] rounded-2xl divide-y divide-[#242A38]">
            {filteredTx.length === 0 ? (
              <p className="p-8 text-center text-sm text-[#9AA3B5]">{t(lang, 'noRecords')}</p>
            ) : (
              filteredTx.map((tx) => {
                const tag = accountTag(tx.account, lang);
                return (
                <div key={tx.id} className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="text-sm font-semibold text-[#F2F4F8]">{formatTxType(tx.type, lang)}</p>
                      {tag && (
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${tag.cls}`}>
                          {tag.label}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#9AA3B5] break-words">{tx.reason}</p>
                    <p className="text-[11px] font-mono text-[#9AA3B5] tabular-nums">
                      {formatDateTime(tx.createdAt, lang)}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`font-mono text-sm font-bold tabular-nums ${
                        tx.amountCents > 0 ? 'text-[#2DD48F]' : 'text-[#F2F4F8]'
                      }`}
                    >
                      {formatSignedUsdt(tx.amountCents)}
                    </p>
                    <p className="text-[11px] font-mono text-[#9AA3B5] tabular-nums">
                      {lang === 'pt' ? 'Saldo' : 'Bal'}: {formatUsdt(tx.balanceAfterCents, false)}
                    </p>
                  </div>
                </div>
                );
              })
            )}
          </div>
        </>
      )}

      {tab === 'recharges' && (
        <div className="bg-[#12151D] border border-[#242A38] rounded-2xl divide-y divide-[#242A38]">
          {recharges.length === 0 ? (
            <p className="p-8 text-center text-sm text-[#9AA3B5]">{t(lang, 'noRecords')}</p>
          ) : (
            recharges.map((r) => (
              <div key={r.id} className="p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-[#F2F4F8] tabular-nums">
                    {formatUsdt(r.amountCents)} · {formatNetworkLabel(r.method, lang)}
                  </span>
                  <StatusLabel status={r.status} lang={lang} />
                </div>
                <div className="flex items-center justify-between gap-2 text-xs text-[#9AA3B5]">
                  {isValidTxHash(r.txHash) ? (
                    <a
                      href={getExplorerUrl(r.method, r.txHash)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono text-[#4CC4E3] hover:underline inline-flex items-center gap-1"
                    >
                      ID: {truncateMiddle(r.txHash)}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 font-mono text-[#F2F4F8]">
                      ID: {truncateMiddle(r.txHash)}
                      <CopyButton value={r.txHash} lang={lang} label="" />
                    </span>
                  )}
                  <span className="font-mono tabular-nums">{formatDateTime(r.createdAt, lang)}</span>
                </div>
                {r.status === 'rejected' && r.adminNote && (
                  <p className="text-xs text-[#F87171] font-medium">
                    {t(lang, 'reason')}: {r.adminNote}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'withdrawals' && (
        <div className="bg-[#12151D] border border-[#242A38] rounded-2xl divide-y divide-[#242A38]">
          {withdrawals.length === 0 ? (
            <p className="p-8 text-center text-sm text-[#9AA3B5]">{t(lang, 'noRecords')}</p>
          ) : (
            withdrawals.map((w) => (
              <div key={w.id} className="p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-[#F2F4F8] tabular-nums">
                    {formatUsdt(w.amountCents)} ({t(lang, 'finalAmount')}: {formatUsdt(w.finalAmountCents, false)})
                  </span>
                  <StatusLabel status={w.status} lang={lang} />
                </div>
                <div className="flex items-center justify-between gap-2 text-xs text-[#9AA3B5]">
                  <span className="font-mono">{formatNetworkLabel(w.method, lang)} · {maskAddress(w.withdrawalAddress)}</span>
                  <span className="font-mono tabular-nums">{formatDateTime(w.createdAt, lang)}</span>
                </div>
                {w.adminTxHash &&
                  (isValidTxHash(w.adminTxHash) ? (
                    <a
                      href={getExplorerUrl(w.method, w.adminTxHash)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-mono text-[#4CC4E3] hover:underline inline-flex items-center gap-1"
                    >
                      ID: {truncateMiddle(w.adminTxHash)}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    <span className="text-xs font-mono text-[#F2F4F8] inline-flex items-center gap-1.5">
                      ID: {truncateMiddle(w.adminTxHash)}
                      <CopyButton value={w.adminTxHash} lang={lang} label="" />
                    </span>
                  ))}
                {w.status === 'rejected' && w.adminNote && (
                  <p className="text-xs text-[#F87171] font-medium">
                    {t(lang, 'reason')}: {w.adminNote}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
