import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Star,
  Video,
} from 'lucide-react';
import type { UploadedProof } from '../lib/api';
import { exportRowsToCsv } from '../lib/csv';
import { formatPlanLabel } from '../lib/defaultCatalog';
import { db } from '../lib/firebase';
import {
  checkRechargeDuplicates,
  reviewRechargeRequest,
  reviewTaskSubmissions,
  reviewWithdrawalRequest,
  writeAdminLog,
} from '../lib/firestoreActions';
import {
  formatDateTime,
  formatElapsed,
  formatNetworkLabel,
  formatUsdt,
  getExplorerUrl,
  isSafeHttpsUrl,
  isValidTransactionId,
  isValidTxHash,
  maskAddress,
  parseUsdtInputToCents,
  todayUtcKey,
  truncateMiddle,
} from '../lib/format';
import { t } from '../lib/i18n';
import type {
  KbPlan,
  KbRechargeRequest,
  KbTask,
  KbTaskSubmission,
  KbWithdrawalRequest,
  Lang,
  SocialNetwork,
  TaskActionType,
} from '../types/klientboost';
import { AdminFilterBar, inDateRange } from './AdminDashboardAndUsers';
import {
  ConfirmModal,
  CopyButton,
  Modal,
  ProofThumbnail,
  ProofUploader,
  SocialIcon,
  StatusLabel,
} from './SharedUi';

function StatusTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { key: T; label: string; count: number }[];
  value: T;
  onChange: (k: T) => void;
}) {
  return (
    <div className="flex items-center gap-1 border-b border-[#242A38] overflow-x-auto">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          onClick={() => onChange(tab.key)}
          className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
            value === tab.key
              ? 'border-[#22A6C9] text-[#4CC4E3]'
              : 'border-transparent text-[#9AA3B5] hover:text-[#F2F4F8]'
          }`}
        >
          {tab.label} <span className="font-mono text-[11px] opacity-80">({tab.count})</span>
        </button>
      ))}
    </div>
  );
}

export function AdminRechargesView({
  lang,
  adminUid,
  globalSearch,
  recharges,
  focusId,
  onClearFocus,
  onZoom,
  onToast,
}: {
  lang: Lang;
  adminUid: string;
  globalSearch: string;
  recharges: KbRechargeRequest[];
  focusId?: string;
  onClearFocus: () => void;
  onZoom: (url: string) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [tab, setTab] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDateValue, setToDateValue] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dupState, setDupState] = useState<null | {
    loading: boolean;
    txHashDuplicate: boolean;
    txHashMatches: number;
    proofDuplicate: boolean;
    proofMatches: number;
  }>(null);
  const [confirmMode, setConfirmMode] = useState<null | 'approve' | 'reject'>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (focusId) {
      setSelectedId(focusId);
      setTab('all');
      onClearFocus();
    }
  }, [focusId, onClearFocus]);

  const selected = useMemo(() => recharges.find((r) => r.id === selectedId) ?? null, [recharges, selectedId]);

  useEffect(() => {
    if (!selected) {
      setDupState(null);
      return;
    }
    let cancelled = false;
    setDupState({ loading: true, txHashDuplicate: false, txHashMatches: 0, proofDuplicate: false, proofMatches: 0 });
    checkRechargeDuplicates({
      txHash: selected.txHash,
      proofSha256: selected.proofSha256,
      excludeRequestId: selected.id,
    })
      .then((res) => {
        if (!cancelled) setDupState({ loading: false, ...res });
      })
      .catch(() => {
        if (!cancelled) setDupState(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const counts = useMemo(
    () => ({
      pending: recharges.filter((r) => r.status === 'pending').length,
      approved: recharges.filter((r) => r.status === 'approved').length,
      rejected: recharges.filter((r) => r.status === 'rejected').length,
      all: recharges.length,
    }),
    [recharges]
  );

  const filtered = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return recharges.filter((r) => {
      if (tab !== 'all' && r.status !== tab) return false;
      if (!inDateRange(r.createdAt, fromDate, toDateValue)) return false;
      if (!q) return true;
      return (
        r.userName.toLowerCase().includes(q) ||
        r.userCode.toLowerCase().includes(q) ||
        r.txHash.toLowerCase().includes(q) ||
        r.method.toLowerCase().includes(q)
      );
    });
  }, [recharges, tab, search, globalSearch, fromDate, toDateValue]);

  const handleExport = () => {
    exportRowsToCsv(
      `klientboost-recharges-${todayUtcKey()}.csv`,
      ['ID', 'User ID', 'Name', 'Requested USDT', 'Sent USDT', 'Method', 'Transaction ID', 'Status', 'Note', 'Date'],
      filtered.map((r) => [
        r.id,
        r.userCode,
        r.userName,
        formatUsdt(r.amountCents, false),
        formatUsdt(r.amountSentCents, false),
        r.method,
        r.txHash,
        r.status,
        r.adminNote ?? '',
        formatDateTime(r.createdAt, lang),
      ])
    );
  };

  const handleDecision = async (reason: string) => {
    if (!selected || !confirmMode) return;
    setBusy(true);
    try {
      await reviewRechargeRequest({
        requestId: selected.id,
        decision: confirmMode,
        note: reason,
      });
      setConfirmMode(null);
      onToast(
        'success',
        confirmMode === 'approve'
          ? lang === 'pt' ? 'Carregamento aprovado e creditado no Saldo Disponível para Saque.' : 'Recharge approved and credited to Withdrawable Balance.'
          : lang === 'pt' ? 'Carregamento rejeitado.' : 'Recharge rejected.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Review failed.');
    } finally {
      setBusy(false);
    }
  };

  const isSelf = selected?.userId === adminUid;
  const amountMismatch = selected ? selected.amountCents !== selected.amountSentCents : false;

  return (
    <div className="space-y-4">
      <StatusTabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'pending', label: t(lang, 'pending'), count: counts.pending },
          { key: 'approved', label: t(lang, 'approved'), count: counts.approved },
          { key: 'rejected', label: t(lang, 'rejected'), count: counts.rejected },
          { key: 'all', label: t(lang, 'all'), count: counts.all },
        ]}
      />
      <AdminFilterBar
        lang={lang}
        search={search}
        onSearch={setSearch}
        fromDate={fromDate}
        onFromDate={setFromDate}
        toDateValue={toDateValue}
        onToDate={setToDateValue}
        onExport={handleExport}
        placeholder={lang === 'pt' ? 'Pesquisar utilizador, ID, ID de transação...' : 'Search user, ID, Transaction ID...'}
      />

      <div className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#242A38] bg-[#151924] text-[11px] font-semibold uppercase tracking-wide text-[#9AA3B5]">
                <th className="py-3 px-4">{t(lang, 'user')}</th>
                <th className="py-3 px-3 text-right">{t(lang, 'amount')}</th>
                <th className="py-3 px-3">{t(lang, 'method')}</th>
                <th className="py-3 px-3">{t(lang, 'txHash')}</th>
                <th className="py-3 px-3">{t(lang, 'date')}</th>
                <th className="py-3 px-3">{t(lang, 'status')}</th>
                <th className="py-3 px-4 text-right">{t(lang, 'actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242A38]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-[#9AA3B5]">
                    {t(lang, 'noRecords')}
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-[#181C27]">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[#F2F4F8] text-xs">{r.userName}</p>
                      <p className="font-mono text-[11px] text-[#9AA3B5]">{r.userCode}</p>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs font-bold tabular-nums whitespace-nowrap">
                      <span className="text-[#2DD48F]">{formatUsdt(r.amountCents)}</span>
                      {r.amountCents !== r.amountSentCents && (
                        <span className="block text-[10px] text-[#F87171]">
                          {lang === 'pt' ? 'Enviado' : 'Sent'}: {formatUsdt(r.amountSentCents, false)}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs font-medium text-[#F2F4F8] whitespace-nowrap">{formatNetworkLabel(r.method, lang)}</td>
                    <td className="py-3 px-3">
                      <div className="inline-flex items-center gap-2">
                        <span className="font-mono text-xs text-[#F2F4F8]">{truncateMiddle(r.txHash, 8, 6)}</span>
                        <CopyButton value={r.txHash} lang={lang} label="" />
                        {isValidTxHash(r.txHash) && (
                          <a
                            href={getExplorerUrl(r.method, r.txHash)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#4CC4E3] hover:text-[#7AD7EF]"
                            aria-label="Explorer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-[#9AA3B5] tabular-nums whitespace-nowrap">
                      {formatDateTime(r.createdAt, lang)}
                    </td>
                    <td className="py-3 px-3">
                      <StatusLabel status={r.status} lang={lang} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedId(r.id)}
                        className="text-xs font-semibold text-[#4CC4E3] hover:text-[#7AD7EF] cursor-pointer"
                      >
                        {t(lang, 'view')}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelectedId(null)}
        title={selected ? `${t(lang, 'recharge')} · ${selected.userCode}` : ''}
        maxWidth="max-w-3xl"
      >
        {selected && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="space-y-3">
                <ProofThumbnail src={selected.proofImageUrl} alt="Recharge proof" onZoom={onZoom} className="w-full h-64" />
                <div className="bg-[#151924] border border-[#242A38] rounded-xl p-3 space-y-2 text-xs">
                  <p className="font-bold text-[#F2F4F8]">
                    {lang === 'pt' ? 'Verificação de duplicados' : 'Duplicate checks'}
                  </p>
                  {dupState?.loading ? (
                    <p className="text-[#9AA3B5] inline-flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#4CC4E3]" />
                      {t(lang, 'loading')}
                    </p>
                  ) : dupState ? (
                    <div className="space-y-1">
                      <p className={`flex items-center gap-1.5 font-semibold ${dupState.txHashDuplicate ? 'text-[#F87171]' : 'text-[#2DD48F]'}`}>
                        {dupState.txHashDuplicate ? <AlertTriangle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        {t(lang, 'txHash')}:{' '}
                        {dupState.txHashDuplicate
                          ? `${lang === 'pt' ? 'DUPLICADO' : 'DUPLICATE'} (${dupState.txHashMatches})`
                          : lang === 'pt' ? 'Sem duplicados' : 'No duplicate'}
                      </p>
                      <p className={`flex items-center gap-1.5 font-semibold ${dupState.proofDuplicate ? 'text-[#F87171]' : 'text-[#2DD48F]'}`}>
                        {dupState.proofDuplicate ? <AlertTriangle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        {lang === 'pt' ? 'Imagem SHA-256' : 'Image SHA-256'}:{' '}
                        {dupState.proofDuplicate
                          ? `${lang === 'pt' ? 'DUPLICADA' : 'DUPLICATE'} (${dupState.proofMatches})`
                          : lang === 'pt' ? 'Sem duplicados' : 'No duplicate'}
                      </p>
                    </div>
                  ) : (
                    <p className="text-[#9AA3B5]">SHA-256: {(selected.proofSha256 ?? '').slice(0, 18)}...</p>
                  )}
                </div>
              </div>

              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between">
                  <StatusLabel status={selected.status} lang={lang} />
                  <span className="font-mono text-xs text-[#9AA3B5]">{formatDateTime(selected.createdAt, lang)}</span>
                </div>
                <InfoGrid
                  items={[
                    [t(lang, 'user'), `${selected.userName} (${selected.userCode})`],
                    [t(lang, 'phone'), selected.userPhone],
                    [t(lang, 'method'), formatNetworkLabel(selected.method, lang)],
                  ]}
                />
                <div className={`p-3.5 rounded-xl border ${amountMismatch ? 'bg-[#DC3535]/12 border-[#DC3535]/40' : 'bg-[#151924] border-[#242A38]'}`}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#9AA3B5]">{lang === 'pt' ? 'Valor solicitado' : 'Amount requested'}</span>
                    <span className="font-mono font-bold text-[#F2F4F8] tabular-nums">{formatUsdt(selected.amountCents)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs mt-1.5">
                    <span className="text-[#9AA3B5]">{lang === 'pt' ? 'Valor enviado' : 'Amount sent'}</span>
                    <span className={`font-mono font-bold tabular-nums ${amountMismatch ? 'text-[#F87171]' : 'text-[#2DD48F]'}`}>
                      {formatUsdt(selected.amountSentCents)}
                    </span>
                  </div>
                  {amountMismatch && (
                    <p className="text-[11px] font-bold text-[#F87171] mt-2 flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      {lang === 'pt' ? 'Divergência entre valor solicitado e enviado!' : 'Amount mismatch between requested and sent!'}
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#9AA3B5]">{t(lang, 'depositAddress')}</span>
                    <CopyButton value={selected.walletAddressShown} lang={lang} />
                  </div>
                  <p className="font-mono text-[11px] bg-[#181C27] p-2.5 rounded-lg break-all text-[#F2F4F8]">
                    {selected.walletAddressShown}
                  </p>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#9AA3B5]">{t(lang, 'txHash')}</span>
                    <div className="flex items-center gap-3">
                      <CopyButton value={selected.txHash} lang={lang} />
                      {isValidTxHash(selected.txHash) && (
                        <a
                          href={getExplorerUrl(selected.method, selected.txHash)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#4CC4E3] hover:underline"
                        >
                          Explorer <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>
                  <p className="font-mono text-[11px] bg-[#181C27] p-2.5 rounded-lg break-all text-[#F2F4F8]">
                    {selected.txHash}
                  </p>
                </div>

                {selected.adminNote && (
                  <div className="p-3 rounded-xl bg-[#151924] border border-[#242A38] text-xs">
                    <span className="font-semibold text-[#9AA3B5] block mb-0.5">{t(lang, 'reason')}</span>
                    <p className="text-[#F2F4F8]">{selected.adminNote}</p>
                  </div>
                )}
              </div>
            </div>

            {selected.status === 'pending' && (
              <div className="pt-4 border-t border-[#242A38] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                {isSelf ? (
                  <p className="text-xs text-[#F0B44C] flex items-center gap-1.5 font-medium">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    {t(lang, 'selfApprovalBlocked')}
                  </p>
                ) : (
                  <span className="text-xs text-[#9AA3B5]">
                    {lang === 'pt' ? 'Crédito apenas após confirmação.' : 'Balance is credited atomically upon confirmation.'}
                  </span>
                )}
                <div className="flex items-center gap-2.5 justify-end">
                  <button
                    type="button"
                    onClick={() => setConfirmMode('reject')}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-xs font-bold disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    {t(lang, 'reject')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmMode('approve')}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#16C47F] hover:bg-[#12A86C] text-[#051610] text-xs font-bold disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    {t(lang, 'approveAddCredit')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(confirmMode && selected)}
        title={confirmMode === 'approve' ? t(lang, 'approveAddCredit') : t(lang, 'reject')}
        message={
          selected
            ? confirmMode === 'approve'
              ? lang === 'pt'
                ? `Confirmar crédito de ${formatUsdt(selected.amountCents)} no Saldo Disponível para Saque de ${selected.userName} (${selected.userCode})? NÃO ativa VIP automaticamente — o utilizador pode levantar ou ativar um VIP em Planos.`
                : `Confirm crediting ${formatUsdt(selected.amountCents)} to the Withdrawable Balance of ${selected.userName} (${selected.userCode})? This does NOT activate VIP automatically — the user may withdraw or activate a VIP in Plans.`
              : `${lang === 'pt' ? 'Rejeitar pedido de carregamento de' : 'Reject recharge request from'} ${selected.userName} (${selected.userCode})?`
            : ''
        }
        confirmLabel={confirmMode === 'approve' ? t(lang, 'approve') : t(lang, 'reject')}
        cancelLabel={t(lang, 'cancel')}
        tone={confirmMode === 'approve' ? 'green' : 'red'}
        requireReason={confirmMode === 'reject'}
        reasonLabel={t(lang, 'reason')}
        loading={busy}
        onCancel={() => setConfirmMode(null)}
        onConfirm={(reason) => void handleDecision(reason)}
      />
    </div>
  );
}

export function AdminWithdrawalsView({
  lang,
  adminUid,
  globalSearch,
  withdrawals,
  focusId,
  onClearFocus,
  onZoom,
  onToast,
}: {
  lang: Lang;
  adminUid: string;
  globalSearch: string;
  withdrawals: KbWithdrawalRequest[];
  focusId?: string;
  onClearFocus: () => void;
  onZoom: (url: string) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [tab, setTab] = useState<'pending' | 'sent' | 'rejected' | 'all'>('pending');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDateValue, setToDateValue] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adminTxHash, setAdminTxHash] = useState('');
  const [adminProof, setAdminProof] = useState<UploadedProof | null>(null);
  const [confirmMode, setConfirmMode] = useState<null | 'sent' | 'reject'>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (focusId) {
      setSelectedId(focusId);
      setTab('all');
      onClearFocus();
    }
  }, [focusId, onClearFocus]);

  const selected = useMemo(() => withdrawals.find((w) => w.id === selectedId) ?? null, [withdrawals, selectedId]);

  useEffect(() => {
    setAdminTxHash('');
    setAdminProof(null);
  }, [selectedId]);

  const counts = useMemo(
    () => ({
      pending: withdrawals.filter((w) => w.status === 'pending').length,
      sent: withdrawals.filter((w) => w.status === 'sent').length,
      rejected: withdrawals.filter((w) => w.status === 'rejected').length,
      all: withdrawals.length,
    }),
    [withdrawals]
  );

  const filtered = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return withdrawals.filter((w) => {
      if (tab !== 'all' && w.status !== tab) return false;
      if (!inDateRange(w.createdAt, fromDate, toDateValue)) return false;
      if (!q) return true;
      return (
        w.userName.toLowerCase().includes(q) ||
        w.userCode.toLowerCase().includes(q) ||
        w.userPhone.toLowerCase().includes(q) ||
        w.withdrawalAddress.toLowerCase().includes(q) ||
        (w.adminTxHash ?? '').toLowerCase().includes(q)
      );
    });
  }, [withdrawals, tab, search, globalSearch, fromDate, toDateValue]);

  const prevUserWithdrawals = useMemo(
    () =>
      selected
        ? withdrawals.filter((w) => w.userId === selected.userId && w.id !== selected.id).slice(0, 5)
        : [],
    [withdrawals, selected]
  );

  const handleExport = () => {
    exportRowsToCsv(
      `klientboost-withdrawals-${todayUtcKey()}.csv`,
      ['ID', 'User ID', 'Name', 'Phone', 'Method', 'Full Address', 'Amount', 'Fee', 'Final Amount', 'Fund Verified', 'Status', 'Admin Transaction ID', 'Date'],
      filtered.map((w) => [
        w.id,
        w.userCode,
        w.userName,
        w.userPhone,
        w.method,
        w.withdrawalAddress,
        formatUsdt(w.amountCents, false),
        formatUsdt(w.feeCents, false),
        formatUsdt(w.finalAmountCents, false),
        w.fundPasswordVerified ? 'Yes' : 'No',
        w.status,
        w.adminTxHash ?? '',
        formatDateTime(w.createdAt, lang),
      ])
    );
  };

  const handleDecision = async (reason: string) => {
    if (!selected || !confirmMode) return;
    setBusy(true);
    try {
      await reviewWithdrawalRequest({
        requestId: selected.id,
        decision: confirmMode,
        txHash: confirmMode === 'sent' ? adminTxHash.trim() : '',
        proofUrl: confirmMode === 'sent' ? adminProof?.url ?? '' : '',
        proofSha256: confirmMode === 'sent' ? adminProof?.sha256 ?? '' : '',
        note: reason,
      });
      setConfirmMode(null);
      onToast(
        'success',
        confirmMode === 'sent'
          ? lang === 'pt' ? 'Levantamento marcado como enviado.' : 'Withdrawal marked as sent.'
          : lang === 'pt' ? 'Levantamento rejeitado e valor reembolsado.' : 'Withdrawal rejected and frozen amount refunded.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Review failed.');
    } finally {
      setBusy(false);
    }
  };

  const isSelf = selected?.userId === adminUid;
  const canMarkSent = Boolean(adminProof) && isValidTransactionId(adminTxHash);

  return (
    <div className="space-y-4">
      <StatusTabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'pending', label: t(lang, 'pending'), count: counts.pending },
          { key: 'sent', label: t(lang, 'sent'), count: counts.sent },
          { key: 'rejected', label: t(lang, 'rejected'), count: counts.rejected },
          { key: 'all', label: t(lang, 'all'), count: counts.all },
        ]}
      />
      <AdminFilterBar
        lang={lang}
        search={search}
        onSearch={setSearch}
        fromDate={fromDate}
        onFromDate={setFromDate}
        toDateValue={toDateValue}
        onToDate={setToDateValue}
        onExport={handleExport}
        placeholder={lang === 'pt' ? 'Pesquisar utilizador, telefone, endereço...' : 'Search user, phone, address...'}
      />

      <div className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#242A38] bg-[#151924] text-[11px] font-semibold uppercase tracking-wide text-[#9AA3B5]">
                <th className="py-3 px-4">{t(lang, 'user')}</th>
                <th className="py-3 px-3 text-right">{t(lang, 'amount')}</th>
                <th className="py-3 px-3 text-right">{t(lang, 'fee')}</th>
                <th className="py-3 px-3 text-right">{t(lang, 'finalAmount')}</th>
                <th className="py-3 px-3">{lang === 'pt' ? 'Endereço' : 'Address'}</th>
                <th className="py-3 px-3">{t(lang, 'date')}</th>
                <th className="py-3 px-3">{t(lang, 'status')}</th>
                <th className="py-3 px-4 text-right">{t(lang, 'actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242A38]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-sm text-[#9AA3B5]">
                    {t(lang, 'noRecords')}
                  </td>
                </tr>
              ) : (
                filtered.map((w) => (
                  <tr key={w.id} className="hover:bg-[#181C27]">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[#F2F4F8] text-xs">{w.userName}</p>
                      <p className="font-mono text-[11px] text-[#9AA3B5]">{w.userCode}</p>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">{formatUsdt(w.amountCents)}</td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-[#9AA3B5] tabular-nums whitespace-nowrap">{formatUsdt(w.feeCents)}</td>
                    <td className="py-3 px-3 text-right font-mono text-xs font-bold text-[#2DD48F] tabular-nums whitespace-nowrap">
                      {formatUsdt(w.finalAmountCents)}
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-[#F2F4F8] whitespace-nowrap">
                      <span className="text-[#9AA3B5] mr-1">{formatNetworkLabel(w.method, lang).replace('USDT-', '')}</span>
                      {maskAddress(w.withdrawalAddress)}
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-[#9AA3B5] tabular-nums whitespace-nowrap">
                      {formatDateTime(w.createdAt, lang)}
                    </td>
                    <td className="py-3 px-3">
                      <StatusLabel status={w.status} lang={lang} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedId(w.id)}
                        className="text-xs font-semibold text-[#4CC4E3] hover:text-[#7AD7EF] cursor-pointer"
                      >
                        {t(lang, 'view')}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelectedId(null)}
        title={selected ? `${t(lang, 'withdrawal')} · ${selected.userCode}` : ''}
        maxWidth="max-w-3xl"
      >
        {selected && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <StatusLabel status={selected.status} lang={lang} />
              <span className="font-mono text-xs text-[#9AA3B5]">{formatDateTime(selected.createdAt, lang)}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-[#151924] border border-[#242A38] rounded-xl p-4 space-y-2.5 text-xs">
                <p className="font-bold text-[#F2F4F8] uppercase tracking-wide text-[11px]">
                  {lang === 'pt' ? 'Dados completos do pedido' : 'Full payout details'}
                </p>
                <InfoRow label="User ID" value={selected.userCode} mono />
                <InfoRow label={lang === 'pt' ? 'Nome' : 'Name'} value={selected.userName} />
                <InfoRow label={t(lang, 'phone')} value={selected.userPhone} mono />
                <InfoRow label={t(lang, 'network')} value={formatNetworkLabel(selected.method, lang)} />
                <InfoRow
                  label={lang === 'pt' ? 'Senha de fundos verificada?' : 'Fund password verified?'}
                  value={
                    <span className="inline-flex items-center gap-1 text-[#2DD48F] font-semibold">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {selected.fundPasswordVerified ? (lang === 'pt' ? 'Sim' : 'Yes') : 'No'}
                    </span>
                  }
                />
                <div className="pt-1.5 border-t border-[#242A38]">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[#9AA3B5] font-semibold">{lang === 'pt' ? 'Endereço completo' : 'Full address'}</span>
                    <CopyButton value={selected.withdrawalAddress} lang={lang} />
                  </div>
                  <p className="font-mono text-[11px] bg-[#12151D] border border-[#242A38] p-2.5 rounded-lg break-all select-all text-[#F2F4F8]">
                    {selected.withdrawalAddress}
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div className="bg-[#151924] border border-[#242A38] rounded-xl p-4 space-y-2 text-xs">
                  <InfoRow label={t(lang, 'amount')} value={formatUsdt(selected.amountCents)} mono />
                  <InfoRow label={t(lang, 'fee')} value={formatUsdt(selected.feeCents)} mono />
                  <div className="pt-2 border-t border-[#242A38] flex items-center justify-between">
                    <span className="font-bold text-[#F2F4F8]">{t(lang, 'finalAmount')}</span>
                    <span className="font-mono text-lg font-extrabold text-[#2DD48F] tabular-nums">
                      {formatUsdt(selected.finalAmountCents)}
                    </span>
                  </div>
                </div>

                <div className="bg-[#12151D] border border-[#242A38] rounded-xl p-3.5 space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#9AA3B5]">
                    {lang === 'pt' ? 'Levantamentos anteriores' : 'Previous withdrawals'} ({prevUserWithdrawals.length})
                  </p>
                  {prevUserWithdrawals.length === 0 ? (
                    <p className="text-xs text-[#9AA3B5]">{t(lang, 'noRecords')}</p>
                  ) : (
                    <div className="space-y-1.5">
                      {prevUserWithdrawals.map((pw) => (
                        <div key={pw.id} className="flex items-center justify-between text-xs">
                          <span className="font-mono tabular-nums text-[#F2F4F8]">{formatUsdt(pw.amountCents)}</span>
                          <StatusLabel status={pw.status} lang={lang} />
                          <span className="font-mono text-[10px] text-[#9AA3B5]">{formatDateTime(pw.createdAt, lang)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {selected.status === 'pending' && (
              <div className="pt-4 border-t border-[#242A38] space-y-4">
                <p className="text-xs font-bold uppercase tracking-wide text-[#F2F4F8]">
                  {lang === 'pt' ? 'Envio manual do administrador' : 'Manual payout proof'}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <label className="space-y-1.5 block">
                    <span className="text-xs font-semibold text-[#F2F4F8]">
                      {lang === 'pt' ? 'O seu ID de Transação' : 'Your Transaction ID'} <span className="text-[#F87171]">*</span>
                    </span>
                    <input
                      type="text"
                      value={adminTxHash}
                      onChange={(e) => setAdminTxHash(e.target.value)}
                      placeholder={lang === 'pt' ? 'Ex: 123456789012 ou 0x...' : 'e.g. 123456789012 or 0x...'}
                      className="w-full h-11 px-3.5 rounded-xl bg-[#181C27] font-mono text-xs text-[#F2F4F8] border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D] outline-none"
                    />
                    {adminTxHash.trim() && !isValidTransactionId(adminTxHash) && (
                      <p className="text-[11px] text-[#F87171]">
                        {lang === 'pt'
                          ? 'ID inválido (4–120 caracteres: letras, números, . - _).'
                          : 'Invalid Transaction ID (4–120 chars: letters, numbers, . - _).'}
                      </p>
                    )}
                  </label>
                  <div className="space-y-1.5">
                    <span className="text-xs font-semibold text-[#F2F4F8] block">
                      {lang === 'pt' ? 'O seu comprovativo' : 'Your Proof'} <span className="text-[#F87171]">*</span>
                    </span>
                    <ProofUploader
                      lang={lang}
                      value={adminProof}
                      onChange={setAdminProof}
                      onError={(m) => onToast('error', m)}
                      label={lang === 'pt' ? 'Enviar comprovativo de envio' : 'Upload transfer proof'}
                    />
                  </div>
                </div>

                {isSelf && (
                  <p className="text-xs text-[#F0B44C] flex items-center gap-1.5 font-medium">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    {t(lang, 'selfApprovalBlocked')}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setConfirmMode('reject')}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-xs font-bold disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    {t(lang, 'reject')}
                  </button>
                  <button
                    type="button"
                    disabled={!canMarkSent}
                    onClick={() => setConfirmMode('sent')}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-[#16C47F] hover:bg-[#12A86C] text-[#051610] text-xs font-bold disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    {t(lang, 'markAsSent')}
                  </button>
                </div>
              </div>
            )}

            {selected.status === 'sent' && (
              <div className="pt-4 border-t border-[#242A38] grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2 text-xs">
                  <p className="font-bold text-[#F2F4F8]">{lang === 'pt' ? 'ID de Transação do envio' : 'Admin Transaction ID'}</p>
                  {selected.adminTxHash && (
                    <>
                      <p className="font-mono text-[11px] bg-[#181C27] p-2.5 rounded-lg break-all">{selected.adminTxHash}</p>
                      <div className="flex items-center gap-4">
                        <CopyButton value={selected.adminTxHash} lang={lang} />
                        {isValidTxHash(selected.adminTxHash) && (
                          <a
                            href={getExplorerUrl(selected.method, selected.adminTxHash)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#4CC4E3] hover:underline"
                          >
                            Explorer <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </>
                  )}
                  <p className="text-[#9AA3B5] pt-1">{formatDateTime(selected.reviewedAt, lang)}</p>
                </div>
                {selected.adminProofUrl && (
                  <ProofThumbnail src={selected.adminProofUrl} alt="Payout proof" onZoom={onZoom} className="w-full h-44" />
                )}
              </div>
            )}

            {selected.status === 'rejected' && selected.adminNote && (
              <div className="p-3.5 rounded-xl bg-[#DC3535]/12 text-[#F87171] text-xs">
                <strong className="block mb-0.5">{t(lang, 'reason')}</strong>
                {selected.adminNote}
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(confirmMode && selected)}
        title={confirmMode === 'sent' ? t(lang, 'markAsSent') : t(lang, 'reject')}
        message={
          selected
            ? confirmMode === 'sent'
              ? `${lang === 'pt' ? 'Confirmar que enviou' : 'Confirm you sent'} ${formatUsdt(selected.finalAmountCents)} ${lang === 'pt' ? 'para' : 'to'} ${selected.userName} (${selected.userCode})?`
              : `${lang === 'pt' ? 'Rejeitar levantamento e reembolsar' : 'Reject withdrawal and refund'} ${formatUsdt(selected.amountCents)} ${lang === 'pt' ? 'ao saldo disponível de' : 'to available balance of'} ${selected.userName}?`
            : ''
        }
        confirmLabel={confirmMode === 'sent' ? t(lang, 'markAsSent') : t(lang, 'reject')}
        cancelLabel={t(lang, 'cancel')}
        tone={confirmMode === 'sent' ? 'green' : 'red'}
        requireReason={confirmMode === 'reject'}
        reasonLabel={t(lang, 'reason')}
        loading={busy}
        onCancel={() => setConfirmMode(null)}
        onConfirm={(reason) => void handleDecision(reason)}
      />
    </div>
  );
}

export function AdminTasksAuditView({
  lang,
  adminUid,
  globalSearch,
  tasks,
  plans,
  submissions,
  focusId,
  onClearFocus,
  onOpenVideos,
  onZoom,
  onToast,
}: {
  lang: Lang;
  adminUid: string;
  globalSearch: string;
  tasks: KbTask[];
  plans: KbPlan[];
  submissions: KbTaskSubmission[];
  focusId?: string;
  onClearFocus: () => void;
  onOpenVideos?: () => void;
  onZoom: (url: string) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [viewMode, setViewMode] = useState<'audit' | 'manage'>('audit');
  const [tab, setTab] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDateValue, setToDateValue] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [confirmState, setConfirmState] = useState<null | { ids: string[]; decision: 'approve' | 'reject' }>(null);
  const [busy, setBusy] = useState(false);

  // Task manager modal
  const [editingTask, setEditingTask] = useState<KbTask | null | 'new'>(null);

  useEffect(() => {
    if (focusId) {
      setViewMode('audit');
      setSelectedId(focusId);
      setTab('all');
      onClearFocus();
    }
  }, [focusId, onClearFocus]);

  const selected = useMemo(() => submissions.find((s) => s.id === selectedId) ?? null, [submissions, selectedId]);

  const counts = useMemo(
    () => ({
      pending: submissions.filter((s) => s.status === 'pending').length,
      approved: submissions.filter((s) => s.status === 'approved').length,
      rejected: submissions.filter((s) => s.status === 'rejected').length,
      all: submissions.length,
    }),
    [submissions]
  );

  const filteredSubs = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return submissions.filter((s) => {
      if (tab !== 'all' && s.status !== tab) return false;
      if (!inDateRange(s.createdAt, fromDate, toDateValue)) return false;
      if (!q) return true;
      return (
        s.userName.toLowerCase().includes(q) ||
        s.userCode.toLowerCase().includes(q) ||
        s.taskTitle.toLowerCase().includes(q) ||
        s.network.toLowerCase().includes(q)
      );
    });
  }, [submissions, tab, search, globalSearch, fromDate, toDateValue]);

  const eligiblePendingIds = useMemo(
    () => filteredSubs.filter((s) => s.status === 'pending').map((s) => s.id),
    [filteredSubs]
  );

  const toggleAll = () => {
    if (checkedIds.size === eligiblePendingIds.length && eligiblePendingIds.length > 0) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(eligiblePendingIds));
    }
  };

  const toggleOne = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleReview = async (reason: string) => {
    if (!confirmState) return;
    setBusy(true);
    try {
      const res = await reviewTaskSubmissions({
        submissionIds: confirmState.ids,
        decision: confirmState.decision,
        note: reason,
      });
      setConfirmState(null);
      setCheckedIds(new Set());
      onToast(
        'success',
        lang === 'pt'
          ? `Processadas ${res.processed} tarefa(s)${res.skippedCount ? ` (${res.skippedCount} ignoradas)` : ''}.`
          : `Processed ${res.processed} task(s)${res.skippedCount ? ` (${res.skippedCount} skipped)` : ''}.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Review failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportSubs = () => {
    exportRowsToCsv(
      `klientboost-tasks-audit-${todayUtcKey()}.csv`,
      ['ID', 'User ID', 'Name', 'Task', 'Network', 'Reward USDT', 'Rating', 'Intern 90d', 'Link Opened', 'Submitted', 'Elapsed (s)', 'Status', 'Note'],
      filteredSubs.map((s) => [
        s.id,
        s.userCode,
        s.userName,
        s.taskTitle,
        s.network,
        formatUsdt(s.rewardCents, false),
        typeof s.rating === 'number' && s.rating >= 1 ? `${s.rating}/5` : '',
        s.isInternReward ? 'Yes' : 'No',
        formatDateTime(s.linkOpenedAt, lang),
        formatDateTime(s.createdAt, lang),
        s.elapsedSeconds,
        s.status,
        s.adminNote ?? '',
      ])
    );
  };

  const filteredTasks = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return tasks.filter((tk) => {
      if (!q) return true;
      return tk.title.toLowerCase().includes(q) || tk.titlePt.toLowerCase().includes(q) || tk.network.includes(q);
    });
  }, [tasks, search, globalSearch]);

  const userHistory = useMemo(
    () => (selected ? submissions.filter((s) => s.userId === selected.userId && s.id !== selected.id).slice(0, 6) : []),
    [submissions, selected]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 bg-[#12151D] border border-[#242A38] rounded-xl">
          <button
            type="button"
            onClick={() => setViewMode('audit')}
            className={`px-4 py-2 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
              viewMode === 'audit' ? 'bg-[#23293A] border border-[#323A4D] text-[#F2F4F8]' : 'text-[#9AA3B5] hover:text-[#F2F4F8]'
            }`}
          >
            {t(lang, 'tasksAudit')}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('manage')}
            className={`px-4 py-2 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
              viewMode === 'manage' ? 'bg-[#23293A] border border-[#323A4D] text-[#F2F4F8]' : 'text-[#9AA3B5] hover:text-[#F2F4F8]'
            }`}
          >
            {lang === 'pt' ? 'Gerir Tarefas' : 'Manage Tasks'} ({tasks.length})
          </button>
        </div>
        {onOpenVideos && (
          <button
            type="button"
            onClick={onOpenVideos}
            className="h-10 px-4 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Video className="w-4 h-4" />
            {lang === 'pt' ? 'Publicar Links de Vídeos' : 'Publish Video Links'}
          </button>
        )}
      </div>

      {viewMode === 'audit' ? (
        <>
          <StatusTabs
            value={tab}
            onChange={(k) => {
              setTab(k);
              setCheckedIds(new Set());
            }}
            tabs={[
              { key: 'pending', label: t(lang, 'pending'), count: counts.pending },
              { key: 'approved', label: t(lang, 'approved'), count: counts.approved },
              { key: 'rejected', label: t(lang, 'rejected'), count: counts.rejected },
              { key: 'all', label: t(lang, 'all'), count: counts.all },
            ]}
          />
          <AdminFilterBar
            lang={lang}
            search={search}
            onSearch={setSearch}
            fromDate={fromDate}
            onFromDate={setFromDate}
            toDateValue={toDateValue}
            onToDate={setToDateValue}
            onExport={handleExportSubs}
            placeholder={lang === 'pt' ? 'Pesquisar utilizador, tarefa, rede...' : 'Search user, task, network...'}
          />

          {checkedIds.size > 0 && (
            <div className="bg-[#23293A] border border-[#323A4D] text-[#F2F4F8] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold tabular-nums">
                {checkedIds.size} {lang === 'pt' ? 'selecionada(s)' : 'selected'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmState({ ids: Array.from(checkedIds), decision: 'approve' })}
                  className="h-8 px-3 rounded-lg bg-[#16C47F] hover:bg-[#12A86C] text-[#051610] text-xs font-bold cursor-pointer"
                >
                  {lang === 'pt' ? 'Aprovar em massa' : 'Bulk Approve'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmState({ ids: Array.from(checkedIds), decision: 'reject' })}
                  className="h-8 px-3 rounded-lg bg-[#DC3535] hover:bg-[#B92828] text-white text-xs font-bold cursor-pointer"
                >
                  {lang === 'pt' ? 'Rejeitar em massa' : 'Bulk Reject'}
                </button>
              </div>
            </div>
          )}

          <div className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#242A38] bg-[#151924] text-[11px] font-semibold uppercase tracking-wide text-[#9AA3B5]">
                    <th className="py-3 px-4 w-10">
                      <input
                        type="checkbox"
                        checked={eligiblePendingIds.length > 0 && checkedIds.size === eligiblePendingIds.length}
                        onChange={toggleAll}
                        aria-label="Select all"
                        className="rounded border-[#384156] accent-[#22A6C9]"
                      />
                    </th>
                    <th className="py-3 px-3">{t(lang, 'user')}</th>
                    <th className="py-3 px-3">{lang === 'pt' ? 'Tarefa' : 'Task'}</th>
                    <th className="py-3 px-3 text-right">{lang === 'pt' ? 'Recompensa' : 'Reward'}</th>
                    <th className="py-3 px-3">{lang === 'pt' ? 'Avaliação' : 'Rating'}</th>
                    <th className="py-3 px-3">{t(lang, 'linkOpenedAt')}</th>
                    <th className="py-3 px-3">{lang === 'pt' ? 'Submetido' : 'Submitted'}</th>
                    <th className="py-3 px-3">{lang === 'pt' ? 'Tempo' : 'Elapsed'}</th>
                    <th className="py-3 px-3">{t(lang, 'status')}</th>
                    <th className="py-3 px-4 text-right">{t(lang, 'actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#242A38]">
                  {filteredSubs.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-10 text-center text-sm text-[#9AA3B5]">
                        {t(lang, 'noRecords')}
                      </td>
                    </tr>
                  ) : (
                    filteredSubs.map((s) => {
                      const canCheck = s.status === 'pending';
                      const suspicious = s.elapsedSeconds < 10;
                      return (
                        <tr key={s.id} className="hover:bg-[#181C27]">
                          <td className="py-3 px-4">
                            {canCheck && (
                              <input
                                type="checkbox"
                                checked={checkedIds.has(s.id)}
                                onChange={() => toggleOne(s.id)}
                                aria-label={`Select ${s.userCode}`}
                                className="rounded border-[#384156] accent-[#22A6C9]"
                              />
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <p className="font-semibold text-[#F2F4F8] text-xs">{s.userName}</p>
                            <p className="font-mono text-[11px] text-[#9AA3B5]">{s.userCode}</p>
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-2 max-w-[240px]">
                              <SocialIcon network={s.network} className="w-5 h-5" />
                              <span className="text-xs font-medium text-[#F2F4F8] truncate">{s.taskTitle}</span>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs font-bold text-[#2DD48F] tabular-nums whitespace-nowrap">
                            {formatUsdt(s.rewardCents)}
                            {s.isInternReward && (
                              <span className="block text-[10px] font-bold text-[#F0B44C]">Intern 90d</span>
                            )}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            {typeof s.rating === 'number' && s.rating >= 1 ? (
                              <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[#F0B44C] tabular-nums">
                                <Star className="w-3.5 h-3.5 text-[#F0B44C] fill-[#F0B44C]" />
                                {s.rating}/5
                              </span>
                            ) : (
                              <span className="text-xs text-[#7C869B]">—</span>
                            )}
                          </td>
                          <td className="py-3 px-3 font-mono text-[11px] text-[#9AA3B5] tabular-nums whitespace-nowrap">
                            {formatDateTime(s.linkOpenedAt, lang)}
                          </td>
                          <td className="py-3 px-3 font-mono text-[11px] text-[#9AA3B5] tabular-nums whitespace-nowrap">
                            {formatDateTime(s.createdAt, lang)}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span className={`font-mono text-xs font-semibold tabular-nums ${suspicious ? 'text-[#F87171]' : 'text-[#F2F4F8]'}`}>
                              {formatElapsed(s.elapsedSeconds)}
                            </span>
                            {suspicious && (
                              <span className="block text-[10px] font-bold text-[#F87171]">{t(lang, 'suspiciousSpeed')}</span>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <StatusLabel status={s.status} lang={lang} variant="task" />
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => setSelectedId(s.id)}
                              className="text-xs font-semibold text-[#4CC4E3] hover:text-[#7AD7EF] cursor-pointer"
                            >
                              {t(lang, 'view')}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <>
          <AdminFilterBar
            lang={lang}
            search={search}
            onSearch={setSearch}
            showDates={false}
            onExport={() =>
              exportRowsToCsv(
                `klientboost-tasks-${todayUtcKey()}.csv`,
                ['ID', 'Title', 'Title PT', 'Network', 'Action', 'Plan', 'Reward USDT', 'Active', 'Link'],
                filteredTasks.map((tk) => [
                  tk.id,
                  tk.title,
                  tk.titlePt,
                  tk.network,
                  tk.actionType,
                  tk.planRequired,
                  formatUsdt(tk.rewardCents, false),
                  tk.isActive ? 'Yes' : 'No',
                  tk.linkUrl,
                ])
              )
            }
            extra={
              <button
                type="button"
                onClick={() => setEditingTask('new')}
                className="h-10 px-4 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                {lang === 'pt' ? 'Nova Tarefa' : 'Create Task'}
              </button>
            }
          />
          <div className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#242A38] bg-[#151924] text-[11px] font-semibold uppercase tracking-wide text-[#9AA3B5]">
                    <th className="py-3 px-4">#</th>
                    <th className="py-3 px-3">{lang === 'pt' ? 'Tarefa' : 'Task'}</th>
                    <th className="py-3 px-3">{t(lang, 'network')}</th>
                    <th className="py-3 px-3">{lang === 'pt' ? 'Plano' : 'Plan'}</th>
                    <th className="py-3 px-3 text-right">{lang === 'pt' ? 'Recompensa' : 'Reward'}</th>
                    <th className="py-3 px-3">{t(lang, 'status')}</th>
                    <th className="py-3 px-4 text-right">{t(lang, 'actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#242A38]">
                  {filteredTasks.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-sm text-[#9AA3B5]">
                        {t(lang, 'noRecords')}
                      </td>
                    </tr>
                  ) : (
                    filteredTasks.map((tk) => (
                      <tr key={tk.id} className="hover:bg-[#181C27]">
                        <td className="py-3 px-4 font-mono text-xs text-[#9AA3B5]">{tk.sortOrder}</td>
                        <td className="py-3 px-3">
                          <p className="text-xs font-semibold text-[#F2F4F8]">{lang === 'pt' ? tk.titlePt : tk.title}</p>
                          <p className="text-[11px] text-[#9AA3B5]">{t(lang, tk.actionType)}</p>
                        </td>
                        <td className="py-3 px-3">
                          <SocialIcon network={tk.network} className="w-6 h-6" />
                        </td>
                        <td className="py-3 px-3 text-xs font-bold text-[#4CC4E3]">{formatPlanLabel(tk.planRequired, lang)}</td>
                        <td className="py-3 px-3 text-right font-mono text-xs font-bold text-[#2DD48F] tabular-nums">
                          {formatUsdt(tk.rewardCents)}
                        </td>
                        <td className="py-3 px-3">
                          <StatusLabel status={tk.isActive ? 'active' : 'blocked'} lang={lang} />
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setEditingTask(tk)}
                            className="text-xs font-semibold text-[#4CC4E3] hover:text-[#7AD7EF] cursor-pointer"
                          >
                            {lang === 'pt' ? 'Editar' : 'Edit'}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelectedId(null)}
        title={selected ? `${t(lang, 'tasksAudit')} · ${selected.userCode}` : ''}
        maxWidth="max-w-3xl"
      >
        {selected && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <ProofThumbnail src={selected.proofImageUrl} alt="Task proof" onZoom={onZoom} className="w-full h-72" />
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <StatusLabel status={selected.status} lang={lang} variant="task" />
                    {selected.isInternReward && (
                      <span className="px-2 py-0.5 rounded-md bg-[#E5A031]/12 text-[#F0B44C] text-[10px] font-bold">
                        Intern 90d
                      </span>
                    )}
                  </div>
                  <span className="font-mono font-bold text-sm text-[#2DD48F] tabular-nums">
                    {formatUsdt(selected.rewardCents)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <SocialIcon network={selected.network} className="w-6 h-6" />
                  <div>
                    <p className="text-sm font-bold text-[#F2F4F8]">{selected.taskTitle}</p>
                    <p className="text-[#9AA3B5]">{t(lang, selected.actionType)}</p>
                  </div>
                </div>
                {isSafeHttpsUrl(selected.taskLinkUrl) && (
                  <a
                    href={selected.taskLinkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] font-semibold hover:bg-[#22A6C9]/20"
                  >
                    {t(lang, 'openLink')} <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}

                <div
                  className={`p-3 rounded-xl border ${
                    selected.elapsedSeconds < 10 ? 'bg-[#DC3535]/12 border-[#DC3535]/40' : 'bg-[#151924] border-[#242A38]'
                  }`}
                >
                  <InfoRow label={t(lang, 'linkOpenedAt')} value={formatDateTime(selected.linkOpenedAt, lang)} mono />
                  <InfoRow label={lang === 'pt' ? 'Submetido em' : 'Submitted at'} value={formatDateTime(selected.createdAt, lang)} mono />
                  <InfoRow
                    label={lang === 'pt' ? 'Tempo decorrido' : 'Elapsed time'}
                    value={
                      <span className={`font-mono font-bold ${selected.elapsedSeconds < 10 ? 'text-[#F87171]' : 'text-[#2DD48F]'}`}>
                        {formatElapsed(selected.elapsedSeconds)}
                      </span>
                    }
                  />
                  <InfoRow
                    label={lang === 'pt' ? 'Avaliação' : 'Rating'}
                    value={
                      typeof selected.rating === 'number' && selected.rating >= 1 ? (
                        <span className="inline-flex items-center gap-1">
                          {[1, 2, 3, 4, 5].map((n) => (
                            <Star
                              key={n}
                              className={`w-3.5 h-3.5 ${
                                n <= selected.rating! ? 'text-[#F0B44C] fill-[#F0B44C]' : 'text-[#384156]'
                              }`}
                            />
                          ))}
                          <span className="font-mono font-bold text-[#F2F4F8] ml-1 tabular-nums">{selected.rating}/5</span>
                        </span>
                      ) : (
                        <span className="text-[#7C869B]">—</span>
                      )
                    }
                  />
                  {selected.elapsedSeconds < 10 && (
                    <p className="text-[11px] font-bold text-[#F87171] mt-1.5 flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      {t(lang, 'suspiciousSpeed')}
                    </p>
                  )}
                </div>

                <div className="bg-[#12151D] border border-[#242A38] rounded-xl p-3 space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#9AA3B5]">
                    {lang === 'pt' ? 'Histórico recente do utilizador' : 'User recent history'}
                  </p>
                  {userHistory.length === 0 ? (
                    <p className="text-[#9AA3B5]">{t(lang, 'noRecords')}</p>
                  ) : (
                    userHistory.map((h) => (
                      <div key={h.id} className="flex items-center justify-between gap-2">
                        <span className="truncate text-[#F2F4F8]">{h.taskTitle}</span>
                        <StatusLabel status={h.status} lang={lang} variant="task" />
                      </div>
                    ))
                  )}
                </div>

                {selected.adminNote && (
                  <div className="p-3 rounded-xl bg-[#151924] border border-[#242A38]">
                    <strong className="block text-[#9AA3B5] mb-0.5">{t(lang, 'reason')}</strong>
                    <p className="text-[#F2F4F8]">{selected.adminNote}</p>
                  </div>
                )}
              </div>
            </div>

            {selected.status === 'pending' && (
              <div className="pt-4 border-t border-[#242A38] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                {selected.userId === adminUid ? (
                  <p className="text-xs text-[#F0B44C] flex items-center gap-1.5 font-medium">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    {t(lang, 'selfApprovalBlocked')}
                  </p>
                ) : (
                  <span className="text-xs text-[#9AA3B5]">{selected.userName} ({selected.userCode})</span>
                )}
                <div className="flex items-center gap-2.5 justify-end">
                  <button
                    type="button"
                    onClick={() => setConfirmState({ ids: [selected.id], decision: 'reject' })}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                  >
                    {t(lang, 'reject')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmState({ ids: [selected.id], decision: 'approve' })}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#16C47F] hover:bg-[#12A86C] text-[#051610] text-xs font-bold disabled:opacity-40 cursor-pointer"
                  >
                    {t(lang, 'approvePayReward')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.decision === 'approve' ? t(lang, 'approvePayReward') : t(lang, 'reject')}
        message={
          confirmState
            ? confirmState.decision === 'approve'
              ? `${lang === 'pt' ? 'Aprovar e pagar recompensa de' : 'Approve and pay reward for'} ${confirmState.ids.length} ${lang === 'pt' ? 'tarefa(s)?' : 'task submission(s)?'}`
              : `${lang === 'pt' ? 'Rejeitar' : 'Reject'} ${confirmState.ids.length} ${lang === 'pt' ? 'tarefa(s)?' : 'task submission(s)?'}`
            : ''
        }
        confirmLabel={confirmState?.decision === 'approve' ? t(lang, 'approve') : t(lang, 'reject')}
        cancelLabel={t(lang, 'cancel')}
        tone={confirmState?.decision === 'approve' ? 'green' : 'red'}
        requireReason={confirmState?.decision === 'reject'}
        reasonLabel={t(lang, 'reason')}
        loading={busy}
        onCancel={() => setConfirmState(null)}
        onConfirm={(reason) => void handleReview(reason)}
      />

      {editingTask !== null && (
        <TaskEditorModal
          lang={lang}
          task={editingTask === 'new' ? null : editingTask}
          plans={plans}
          nextOrder={tasks.length + 1}
          onClose={() => setEditingTask(null)}
          onToast={onToast}
        />
      )}
    </div>
  );
}

function TaskEditorModal({
  lang,
  task,
  plans,
  nextOrder,
  onClose,
  onToast,
}: {
  lang: Lang;
  task: KbTask | null;
  plans: KbPlan[];
  nextOrder: number;
  onClose: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [titlePt, setTitlePt] = useState(task?.titlePt ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [descriptionPt, setDescriptionPt] = useState(task?.descriptionPt ?? '');
  const [network, setNetwork] = useState<SocialNetwork>(task?.network ?? 'tiktok');
  const [actionType, setActionType] = useState<TaskActionType>(task?.actionType ?? 'watch_video');
  const [linkUrl, setLinkUrl] = useState(task?.linkUrl ?? 'https://');
  const [reward, setReward] = useState(task ? formatUsdt(task.rewardCents, false).replace(/,/g, '') : '0.35');
  const [planRequired, setPlanRequired] = useState(task?.planRequired ?? 'VIP0');
  const [sortOrder, setSortOrder] = useState(String(task?.sortOrder ?? nextOrder));
  const [isActive, setIsActive] = useState(task?.isActive ?? true);
  const [busy, setBusy] = useState(false);

  const activePlans = plans.filter((p) => p.isActive && p.code !== 'INTERN').sort((a, b) => a.sortOrder - b.sortOrder);
  const basePlanOptions =
    activePlans.length > 0 ? activePlans.map((p) => p.code) : ['VIP0', 'VIP1', 'VIP2', 'VIP3', 'VIP4', 'VIP5'];
  const planOptions =
    task && !basePlanOptions.includes(task.planRequired) ? [task.planRequired, ...basePlanOptions] : basePlanOptions;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const rewardCents = parseUsdtInputToCents(reward);
    if (!rewardCents || rewardCents < 1) {
      onToast('error', lang === 'pt' ? 'Recompensa inválida (mínimo 0.01 USDT).' : 'Invalid reward (min 0.01 USDT).');
      return;
    }
    if (!isSafeHttpsUrl(linkUrl.trim())) {
      onToast('error', lang === 'pt' ? 'O link deve começar por https://.' : 'Link URL must start with https://.');
      return;
    }
    setBusy(true);
    try {
      const common = {
        title: title.trim(),
        titlePt: (titlePt.trim() || title.trim()),
        description: description.trim(),
        descriptionPt: (descriptionPt.trim() || description.trim()),
        network,
        actionType,
        linkUrl: linkUrl.trim(),
        rewardCents,
        planRequired,
        isActive,
        sortOrder: Math.max(0, Math.min(100000, Math.floor(Number(sortOrder) || 0))),
        updatedAt: serverTimestamp(),
      };
      if (task) {
        await updateDoc(doc(db, 'kb_tasks', task.id), common);
        await writeAdminLog({
          action: 'task_updated',
          oldValue: `${task.title} (${formatUsdt(task.rewardCents)})`,
          newValue: `${common.title} (${formatUsdt(common.rewardCents)})`,
          reason: `Updated task ${task.id}`,
        }).catch(() => {});
      } else {
        const id = `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        await setDoc(doc(db, 'kb_tasks', id), { ...common, createdAt: serverTimestamp() });
        await writeAdminLog({
          action: 'task_created',
          newValue: `${common.title} (${formatUsdt(common.rewardCents)})`,
          reason: `Created task ${id}`,
        }).catch(() => {});
      }
      onToast('success', lang === 'pt' ? 'Tarefa guardada.' : 'Task saved.');
      onClose();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not save task.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={task ? (lang === 'pt' ? 'Editar Tarefa' : 'Edit Task') : (lang === 'pt' ? 'Nova Tarefa' : 'Create Task')} maxWidth="max-w-2xl">
      <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Title (EN)">
            <input required minLength={3} maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} className={INPUT_CLS} />
          </Field>
          <Field label="Título (PT)">
            <input required minLength={3} maxLength={160} value={titlePt} onChange={(e) => setTitlePt(e.target.value)} className={INPUT_CLS} />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Description (EN)">
            <textarea required minLength={5} maxLength={1000} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className={TEXTAREA_CLS} />
          </Field>
          <Field label="Descrição (PT)">
            <textarea required minLength={5} maxLength={1000} rows={2} value={descriptionPt} onChange={(e) => setDescriptionPt(e.target.value)} className={TEXTAREA_CLS} />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label={t(lang, 'network')}>
            <select value={network} onChange={(e) => setNetwork(e.target.value as SocialNetwork)} className={INPUT_CLS}>
              <option value="tiktok">TikTok</option>
              <option value="facebook">Facebook</option>
              <option value="youtube">YouTube</option>
              <option value="instagram">Instagram</option>
            </select>
          </Field>
          <Field label={lang === 'pt' ? 'Ação real' : 'Real action'}>
            <select value={actionType} onChange={(e) => setActionType(e.target.value as TaskActionType)} className={INPUT_CLS}>
              <option value="watch_video">{t(lang, 'watch_video')}</option>
              <option value="visit_site">{t(lang, 'visit_site')}</option>
              <option value="follow_page">{t(lang, 'follow_page')}</option>
            </select>
          </Field>
          <Field label={lang === 'pt' ? 'Plano mínimo' : 'Required plan'}>
            <select value={planRequired} onChange={(e) => setPlanRequired(e.target.value)} className={INPUT_CLS}>
              {planOptions.map((c) => (
                <option key={c} value={c}>{formatPlanLabel(c)}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Link URL (https://)">
          <input type="url" required value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://www.youtube.com/..." className={INPUT_CLS} />
        </Field>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 items-end">
          <Field label={lang === 'pt' ? 'Recompensa (USDT)' : 'Reward (USDT)'}>
            <input required value={reward} onChange={(e) => setReward(e.target.value)} className={`${INPUT_CLS} font-mono`} />
          </Field>
          <Field label={lang === 'pt' ? 'Ordem' : 'Sort order'}>
            <input type="number" min={0} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} className={`${INPUT_CLS} font-mono`} />
          </Field>
          <label className="flex items-center gap-2 h-10 text-xs font-semibold text-[#F2F4F8] cursor-pointer">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="w-4 h-4 accent-[#22A6C9]" />
            {lang === 'pt' ? 'Ativa' : 'Active'}
          </label>
        </div>
        <div className="flex justify-end gap-2.5 pt-2">
          <button type="button" onClick={onClose} className="h-10 px-4 rounded-xl bg-[#181C27] text-xs font-semibold text-[#F2F4F8] cursor-pointer">
            {t(lang, 'cancel')}
          </button>
          <button type="submit" disabled={busy} className="h-10 px-5 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer">
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {t(lang, 'save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const INPUT_CLS =
  'w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm text-[#F2F4F8] border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D] outline-none';
const TEXTAREA_CLS =
  'w-full px-3 py-2 rounded-xl bg-[#181C27] text-sm text-[#F2F4F8] border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D] outline-none resize-none';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-semibold text-[#F2F4F8]">{label}</span>
      {children}
    </label>
  );
}

function InfoGrid({ items }: { items: [string, string][] }) {
  return (
    <div className="space-y-1.5 text-xs">
      {items.map(([k, v]) => (
        <InfoRow key={k} label={k} value={v} />
      ))}
    </div>
  );
}

function InfoRow({ label, value, mono = false }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <span className="text-[#9AA3B5]">{label}</span>
      <span className={`font-semibold text-[#F2F4F8] text-right ${mono ? 'font-mono tabular-nums' : ''}`}>{value}</span>
    </div>
  );
}
