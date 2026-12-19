import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { doc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Award,
  Bell,
  CheckCheck,
  Database,
  Gem,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Trophy,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { exportRowsToCsv } from '../lib/csv';
import { computePlanEarnings, formatPlanLabel } from '../lib/defaultCatalog';
import { db } from '../lib/firebase';
import {
  getAdminPasscodeStatus,
  promoteUserPlan,
  rejectPlanRequest,
  seedPlatformData,
  setAdminPasscode,
  updatePlatformSettings,
  writeAdminLog,
} from '../lib/firestoreActions';
import {
  formatBpsPercent,
  formatDateTime,
  formatNetworkLabel,
  formatUsdt,
  getMaxRechargePolCents,
  getMinRechargePolCents,
  getPolAddress,
  isValidUsdtAddress,
  OFFICIAL_BEP20_ADDRESS,
  OFFICIAL_BEP20_QR_URL,
  OFFICIAL_POL_ADDRESS,
  OFFICIAL_POL_QR_URL,
  parseUsdtInputToCents,
  todayUtcKey,
  truncateMiddle,
} from '../lib/format';
import { t } from '../lib/i18n';
import type {
  KbAddressLog,
  KbAdminLog,
  KbInvitation,
  KbNotification,
  KbPlan,
  KbPlanRequest,
  KbSettings,
  Lang,
} from '../types/klientboost';
import { AdminFilterBar, inDateRange } from './AdminDashboardAndUsers';
import { ConfirmModal, Modal, StatusLabel } from './SharedUi';

const INPUT_CLS =
  'w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm text-[#F2F4F8] border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D] outline-none';

function LabelBox({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-semibold text-[#F2F4F8]">{label}</span>
      {children}
    </label>
  );
}

export function AdminPlansView({
  lang,
  adminUid: _adminUid,
  globalSearch,
  plans,
  planRequests,
  onToast,
}: {
  lang: Lang;
  adminUid: string;
  globalSearch: string;
  plans: KbPlan[];
  planRequests: KbPlanRequest[];
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<KbPlan | null | 'new'>(null);
  const [confirmReq, setConfirmReq] = useState<null | { req: KbPlanRequest; mode: 'approve' | 'reject' }>(null);
  const [confirmSync, setConfirmSync] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [busy, setBusy] = useState(false);

  const filteredPlans = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return plans.filter(
      (p) => !q || p.code.toLowerCase().includes(q) || p.name.toLowerCase().includes(q) || p.namePt.toLowerCase().includes(q)
    );
  }, [plans, search, globalSearch]);

  const pendingReqs = useMemo(() => planRequests.filter((r) => r.status === 'pending'), [planRequests]);

  const handleSyncVip = async () => {
    setSyncing(true);
    try {
      const res = await seedPlatformData({ resetPlans: true });
      setConfirmSync(false);
      onToast(
        'success',
        lang === 'pt'
          ? `Planos VIP sincronizados (${res.createdCount} atualizações).`
          : `VIP plans synchronized (${res.createdCount} updates).`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleReqDecision = async (reason: string) => {
    if (!confirmReq) return;
    setBusy(true);
    try {
      if (confirmReq.mode === 'approve') {
        await promoteUserPlan({
          targetUserId: confirmReq.req.userId,
          toPlan: confirmReq.req.toPlan,
          reason: reason || `Approved plan request to ${confirmReq.req.toPlan}`,
          planRequestId: confirmReq.req.id,
        });
        onToast('success', lang === 'pt' ? 'Promoção aprovada.' : 'Plan promotion approved.');
      } else {
        await rejectPlanRequest({
          planRequestId: confirmReq.req.id,
          reason,
        });
        onToast('success', lang === 'pt' ? 'Pedido rejeitado.' : 'Plan request rejected.');
      }
      setConfirmReq(null);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <AdminFilterBar
        lang={lang}
        search={search}
        onSearch={setSearch}
        showDates={false}
        onExport={() =>
          exportRowsToCsv(
            `klientboost-plans-${todayUtcKey()}.csv`,
            ['Code', 'Name', 'Deposit USDT', 'Daily Tasks', 'Reward/Task USDT', 'Daily USDT', 'Monthly USDT', 'Yearly USDT', 'Active'],
            filteredPlans.map((p) => {
              const e = computePlanEarnings(p);
              return [
                p.code,
                p.name,
                formatUsdt(p.depositCents ?? 0, false),
                p.dailyTasks,
                formatUsdt(p.rewardPerTaskCents, false),
                formatUsdt(e.dailyCents, false),
                formatUsdt(e.monthlyCents, false),
                formatUsdt(e.annualCents, false),
                p.isActive ? 'Yes' : 'No',
              ];
            })
          )
        }
        extra={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmSync(true)}
              className="h-10 px-3.5 rounded-xl bg-[#12151D] border border-[#22A6C9]/50 hover:bg-[#22A6C9]/20 text-[#4CC4E3] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t(lang, 'syncVipPlans')}
            </button>
            <button
              type="button"
              onClick={() => setEditing('new')}
              className="h-10 px-4 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              {lang === 'pt' ? 'Criar Novo Plano' : 'Create New Plan'}
            </button>
          </div>
        }
      />

      <div className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#242A38] bg-[#151924] text-[11px] font-semibold uppercase tracking-wide text-[#9AA3B5]">
                <th className="py-3 px-4">{lang === 'pt' ? 'Plano' : 'Plan'}</th>
                <th className="py-3 px-3 text-right">{lang === 'pt' ? 'Depósito' : 'Deposit'}</th>
                <th className="py-3 px-3 text-right">{lang === 'pt' ? 'Tarefas/dia' : 'Tasks/day'}</th>
                <th className="py-3 px-3 text-right">{lang === 'pt' ? 'Por tarefa' : 'Per task'}</th>
                <th className="py-3 px-3 text-right">{t(lang, 'daily')}</th>
                <th className="py-3 px-3 text-right">{t(lang, 'monthly')}</th>
                <th className="py-3 px-3 text-right">{t(lang, 'yearly')}</th>
                <th className="py-3 px-3">{lang === 'pt' ? 'Convite L1/L2/L3' : 'Invite L1/L2/L3'}</th>
                <th className="py-3 px-3">{t(lang, 'status')}</th>
                <th className="py-3 px-4 text-right">{t(lang, 'actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242A38]">
              {filteredPlans.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-sm text-[#9AA3B5]">
                    {t(lang, 'noRecords')}
                  </td>
                </tr>
              ) : (
                filteredPlans.map((p) => {
                  const e = computePlanEarnings(p);
                  return (
                    <tr key={p.code} className="hover:bg-[#181C27]">
                      <td className="py-3 px-4 text-xs font-bold text-[#F2F4F8] whitespace-nowrap">
                        <span className="text-[#4CC4E3] mr-1.5">{p.code}</span>
                        {formatPlanLabel(p.code, lang)}
                        {p.code === 'INTERN' && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#22A6C9] text-[#071017] text-[9px] font-extrabold uppercase">
                            90d
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs font-bold text-[#F2F4F8] tabular-nums">
                        {formatUsdt(p.depositCents ?? 0, false)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs tabular-nums">{p.dailyTasks}</td>
                      <td className="py-3 px-3 text-right font-mono text-xs tabular-nums">{formatUsdt(p.rewardPerTaskCents, false)}</td>
                      <td className="py-3 px-3 text-right font-mono text-xs font-semibold text-[#2DD48F] tabular-nums">{formatUsdt(e.dailyCents, false)}</td>
                      <td className="py-3 px-3 text-right font-mono text-xs font-semibold text-[#2DD48F] tabular-nums">{formatUsdt(e.monthlyCents, false)}</td>
                      <td className="py-3 px-3 text-right font-mono text-xs font-semibold text-[#2DD48F] tabular-nums whitespace-nowrap">
                        {p.code === 'INTERN' ? `${formatUsdt(e.totalTermCents, false)} (90d)` : formatUsdt(e.annualCents, false)}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-[#9AA3B5] tabular-nums whitespace-nowrap">
                        {formatBpsPercent(p.inviteRatioL1Bps)} / {formatBpsPercent(p.inviteRatioL2Bps)} / {formatBpsPercent(p.inviteRatioL3Bps)}
                      </td>
                      <td className="py-3 px-3"><StatusLabel status={p.isActive ? 'active' : 'blocked'} lang={lang} /></td>
                      <td className="py-3 px-4 text-right">
                        <button type="button" onClick={() => setEditing(p)} className="text-xs font-semibold text-[#4CC4E3] hover:text-[#7AD7EF] cursor-pointer">
                          {lang === 'pt' ? 'Editar' : 'Edit'}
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

      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#242A38]">
          <h3 className="text-sm font-bold text-[#F2F4F8]">
            {lang === 'pt' ? 'Pedidos de Promoção de Plano' : 'Plan Promotion Requests'} ({pendingReqs.length} {t(lang, 'pending').toLowerCase()})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#242A38] bg-[#151924] text-[11px] font-semibold uppercase tracking-wide text-[#9AA3B5]">
                <th className="py-2.5 px-4">{t(lang, 'user')}</th>
                <th className="py-2.5 px-3">{lang === 'pt' ? 'Alteração' : 'Upgrade'}</th>
                <th className="py-2.5 px-3 text-right">{lang === 'pt' ? 'Tarefas' : 'Completed'}</th>
                <th className="py-2.5 px-3">{t(lang, 'date')}</th>
                <th className="py-2.5 px-3">{t(lang, 'status')}</th>
                <th className="py-2.5 px-4 text-right">{t(lang, 'actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242A38]">
              {planRequests.length === 0 ? (
                <tr><td colSpan={6} className="py-8 text-center text-xs text-[#9AA3B5]">{t(lang, 'noRecords')}</td></tr>
              ) : (
                planRequests.slice(0, 40).map((req) => (
                  <tr key={req.id} className="hover:bg-[#181C27]">
                    <td className="py-3 px-4">
                      <p className="text-xs font-semibold text-[#F2F4F8]">{req.userName}</p>
                      <p className="font-mono text-[11px] text-[#9AA3B5]">{req.userCode}</p>
                    </td>
                    <td className="py-3 px-3 text-xs font-bold text-[#4CC4E3]">{formatPlanLabel(req.fromPlan, lang)} → {formatPlanLabel(req.toPlan, lang)}</td>
                    <td className="py-3 px-3 text-right font-mono text-xs tabular-nums">{req.completedTasksCount}</td>
                    <td className="py-3 px-3 font-mono text-xs text-[#9AA3B5] whitespace-nowrap">{formatDateTime(req.createdAt, lang)}</td>
                    <td className="py-3 px-3"><StatusLabel status={req.status} lang={lang} /></td>
                    <td className="py-3 px-4 text-right">
                      {req.status === 'pending' ? (
                        <div className="inline-flex items-center gap-2">
                          <button type="button" onClick={() => setConfirmReq({ req, mode: 'approve' })} className="h-8 px-3 rounded-lg bg-[#16C47F] hover:bg-[#12A86C] text-[#051610] text-xs font-bold cursor-pointer">
                            {t(lang, 'approve')}
                          </button>
                          <button type="button" onClick={() => setConfirmReq({ req, mode: 'reject' })} className="h-8 px-3 rounded-lg bg-[#DC3535] hover:bg-[#B92828] text-white text-xs font-bold cursor-pointer">
                            {t(lang, 'reject')}
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-[#9AA3B5]">{req.adminNote ?? '—'}</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {editing !== null && (
        <PlanEditorModal
          lang={lang}
          plan={editing === 'new' ? null : editing}
          nextOrder={plans.length}
          onClose={() => setEditing(null)}
          onToast={onToast}
        />
      )}

      <ConfirmModal
        open={Boolean(confirmReq)}
        title={confirmReq?.mode === 'approve' ? t(lang, 'approve') : t(lang, 'reject')}
        message={confirmReq ? `${confirmReq.req.userName} (${confirmReq.req.userCode}): ${confirmReq.req.fromPlan} → ${confirmReq.req.toPlan}` : ''}
        confirmLabel={confirmReq?.mode === 'approve' ? t(lang, 'approve') : t(lang, 'reject')}
        cancelLabel={t(lang, 'cancel')}
        tone={confirmReq?.mode === 'approve' ? 'green' : 'red'}
        requireReason={confirmReq?.mode === 'reject'}
        reasonLabel={t(lang, 'reason')}
        loading={busy}
        onCancel={() => setConfirmReq(null)}
        onConfirm={(reason) => void handleReqDecision(reason)}
      />
      <ConfirmModal
        open={confirmSync}
        title={t(lang, 'syncVipPlans')}
        message={
          lang === 'pt'
            ? 'Aplicar os 7 pacotes oficiais (Intern, VIP0, VIP1, VIP2, VIP3, VIP4 e VIP5) e desativar os planos antigos F0–F5 (sem apagar utilizadores existentes)?'
            : 'Apply the 7 official packages (Intern, VIP0, VIP1, VIP2, VIP3, VIP4, VIP5) and deactivate legacy F0–F5 plans (without deleting existing users)?'
        }
        confirmLabel={t(lang, 'syncVipPlans')}
        cancelLabel={t(lang, 'cancel')}
        tone="cyan"
        loading={syncing}
        onCancel={() => setConfirmSync(false)}
        onConfirm={() => void handleSyncVip()}
      />
    </div>
  );
}

function PlanEditorModal({
  lang,
  plan,
  nextOrder,
  onClose,
  onToast,
}: {
  lang: Lang;
  plan: KbPlan | null;
  nextOrder: number;
  onClose: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [code, setCode] = useState(plan?.code ?? `VIP${nextOrder}`);
  const [name, setName] = useState(plan?.name ?? '');
  const [namePt, setNamePt] = useState(plan?.namePt ?? '');
  const [description, setDescription] = useState(plan?.description ?? '');
  const [descriptionPt, setDescriptionPt] = useState(plan?.descriptionPt ?? '');
  const [deposit, setDeposit] = useState(plan ? formatUsdt(plan.depositCents ?? 0, false).replace(/,/g, '') : '0.00');
  const [dailyTasks, setDailyTasks] = useState(String(plan?.dailyTasks ?? 5));
  const [reward, setReward] = useState(plan ? formatUsdt(plan.rewardPerTaskCents, false).replace(/,/g, '') : '0.35');
  const [reqTasks, setReqTasks] = useState(String(plan?.requiredCompletedTasks ?? 0));
  const [invL1, setInvL1] = useState(String((plan?.inviteRatioL1Bps ?? 1000) / 100));
  const [invL2, setInvL2] = useState(String((plan?.inviteRatioL2Bps ?? 500) / 100));
  const [invL3, setInvL3] = useState(String((plan?.inviteRatioL3Bps ?? 200) / 100));
  const [rebL1, setRebL1] = useState(String((plan?.rebateRatioL1Bps ?? 500) / 100));
  const [rebL2, setRebL2] = useState(String((plan?.rebateRatioL2Bps ?? 300) / 100));
  const [rebL3, setRebL3] = useState(String((plan?.rebateRatioL3Bps ?? 100) / 100));
  const [sortOrder, setSortOrder] = useState(String(plan?.sortOrder ?? nextOrder));
  const [isActive, setIsActive] = useState(plan?.isActive ?? true);
  const [busy, setBusy] = useState(false);

  const toBps = (v: string) => Math.max(0, Math.min(5000, Math.round((Number(v.replace(',', '.')) || 0) * 100)));

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const cleanCode = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{2,8}$/.test(cleanCode)) {
      onToast('error', lang === 'pt' ? 'Código inválido (ex: F6).' : 'Invalid plan code (e.g. F6).');
      return;
    }
    const depositCents = parseUsdtInputToCents(deposit);
    if (depositCents === null || depositCents < 0 || depositCents > 500_000_000) {
      onToast('error', lang === 'pt' ? 'Depósito de garantia inválido.' : 'Invalid security deposit.');
      return;
    }
    const rewardPerTaskCents = parseUsdtInputToCents(reward);
    if (!rewardPerTaskCents || rewardPerTaskCents < 1) {
      onToast('error', lang === 'pt' ? 'Comissão inválida.' : 'Invalid task reward.');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        code: cleanCode,
        name: name.trim(),
        namePt: namePt.trim() || name.trim(),
        description: description.trim(),
        descriptionPt: descriptionPt.trim() || description.trim(),
        depositCents,
        dailyTasks: Math.max(1, Math.min(100, Math.floor(Number(dailyTasks) || 5))),
        rewardPerTaskCents,
        requiredCompletedTasks: Math.max(0, Math.floor(Number(reqTasks) || 0)),
        inviteRatioL1Bps: toBps(invL1),
        inviteRatioL2Bps: toBps(invL2),
        inviteRatioL3Bps: toBps(invL3),
        rebateRatioL1Bps: toBps(rebL1),
        rebateRatioL2Bps: toBps(rebL2),
        rebateRatioL3Bps: toBps(rebL3),
        sortOrder: Math.max(0, Math.min(1000, Math.floor(Number(sortOrder) || 0))),
        isActive,
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'kb_plans', cleanCode), payload);
      await writeAdminLog({
        action: plan ? 'plan_updated' : 'plan_created',
        oldValue: plan ? `${plan.code}: ${plan.dailyTasks}x ${formatUsdt(plan.rewardPerTaskCents, false)}` : null,
        newValue: `${cleanCode}: dep ${formatUsdt(depositCents, false)}, ${payload.dailyTasks}x ${formatUsdt(payload.rewardPerTaskCents, false)}`,
        reason: plan ? `Updated plan ${cleanCode}` : `Created plan ${cleanCode}`,
      }).catch(() => {});
      onToast('success', lang === 'pt' ? 'Plano guardado.' : 'Plan saved.');
      onClose();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not save plan.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={plan ? `${lang === 'pt' ? 'Editar Plano' : 'Edit Plan'} ${plan.code}` : (lang === 'pt' ? 'Criar Novo Plano' : 'Create New Plan')} maxWidth="max-w-2xl">
      <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <LabelBox label="Code">
            <input required disabled={Boolean(plan)} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} className={`${INPUT_CLS} font-mono uppercase disabled:opacity-60`} />
          </LabelBox>
          <LabelBox label="Name (EN)"><input required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={INPUT_CLS} /></LabelBox>
          <LabelBox label="Nome (PT)"><input required minLength={2} maxLength={80} value={namePt} onChange={(e) => setNamePt(e.target.value)} className={INPUT_CLS} /></LabelBox>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <LabelBox label="Description (EN)"><input required minLength={5} maxLength={600} value={description} onChange={(e) => setDescription(e.target.value)} className={INPUT_CLS} /></LabelBox>
          <LabelBox label="Descrição (PT)"><input required minLength={5} maxLength={600} value={descriptionPt} onChange={(e) => setDescriptionPt(e.target.value)} className={INPUT_CLS} /></LabelBox>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <LabelBox label={lang === 'pt' ? 'Depósito (USDT)' : 'Deposit (USDT)'}><input required value={deposit} onChange={(e) => setDeposit(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
          <LabelBox label={lang === 'pt' ? 'Tarefas/dia' : 'Daily tasks'}><input type="number" min={1} max={100} required value={dailyTasks} onChange={(e) => setDailyTasks(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
          <LabelBox label="USDT/task"><input required value={reward} onChange={(e) => setReward(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
          <LabelBox label={t(lang, 'tasksRequired')}><input type="number" min={0} required value={reqTasks} onChange={(e) => setReqTasks(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
          <LabelBox label={lang === 'pt' ? 'Ordem' : 'Order'}><input type="number" min={0} required value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <LabelBox label="Invite L1 (%)"><input value={invL1} onChange={(e) => setInvL1(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
          <LabelBox label="Invite L2 (%)"><input value={invL2} onChange={(e) => setInvL2(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
          <LabelBox label="Invite L3 (%)"><input value={invL3} onChange={(e) => setInvL3(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <LabelBox label="Rebate L1 (%)"><input value={rebL1} onChange={(e) => setRebL1(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
          <LabelBox label="Rebate L2 (%)"><input value={rebL2} onChange={(e) => setRebL2(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
          <LabelBox label="Rebate L3 (%)"><input value={rebL3} onChange={(e) => setRebL3(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#F2F4F8] cursor-pointer">
          <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="w-4 h-4 accent-[#22A6C9]" />
          {lang === 'pt' ? 'Plano ativo' : 'Active plan'}
        </label>
        <div className="flex justify-end gap-2.5 pt-2">
          <button type="button" onClick={onClose} className="h-10 px-4 rounded-xl bg-[#181C27] text-xs font-semibold cursor-pointer">{t(lang, 'cancel')}</button>
          <button type="submit" disabled={busy} className="h-10 px-5 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer">
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {t(lang, 'save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function AdminInvitationsView({
  lang,
  globalSearch,
  invitations,
}: {
  lang: Lang;
  globalSearch: string;
  invitations: KbInvitation[];
}) {
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDateValue, setToDateValue] = useState('');

  const filtered = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return invitations.filter((inv) => {
      if (!inDateRange(inv.createdAt, fromDate, toDateValue)) return false;
      if (!q) return true;
      return (
        inv.inviterName.toLowerCase().includes(q) ||
        inv.inviterCode.toLowerCase().includes(q) ||
        inv.invitedDisplayName.toLowerCase().includes(q) ||
        inv.invitedUserCode.toLowerCase().includes(q)
      );
    });
  }, [invitations, search, globalSearch, fromDate, toDateValue]);

  const leaderboard = useMemo(() => {
    const map = new Map<string, { code: string; name: string; count: number; rechargeCents: number }>();
    invitations.forEach((inv) => {
      const prev = map.get(inv.inviterId) ?? { code: inv.inviterCode, name: inv.inviterName, count: 0, rechargeCents: 0 };
      prev.count += 1;
      prev.rechargeCents += inv.totalRechargeCents;
      map.set(inv.inviterId, prev);
    });
    return Array.from(map.values()).sort((a, b) => b.count - a.count || b.rechargeCents - a.rechargeCents).slice(0, 6);
  }, [invitations]);

  return (
    <div className="space-y-5">
      {leaderboard.length > 0 && (
        <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#F2F4F8] inline-flex items-center gap-2">
            <Trophy className="w-4 h-4 text-[#4CC4E3]" />
            {lang === 'pt' ? 'Classificação — Melhores Convites' : 'Top Inviters Leaderboard'}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {leaderboard.map((row, idx) => (
              <div key={row.code} className="bg-[#151924] border border-[#242A38] rounded-xl p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#F2F4F8] truncate">#{idx + 1} · {row.name}</p>
                  <p className="font-mono text-[11px] text-[#9AA3B5]">{row.code}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono text-sm font-extrabold text-[#4CC4E3] tabular-nums">{row.count}</p>
                  <p className="font-mono text-[10px] text-[#2DD48F] tabular-nums">{formatUsdt(row.rechargeCents)}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <AdminFilterBar
        lang={lang}
        search={search}
        onSearch={setSearch}
        fromDate={fromDate}
        onFromDate={setFromDate}
        toDateValue={toDateValue}
        onToDate={setToDateValue}
        onExport={() =>
          exportRowsToCsv(
            `klientboost-invitations-${todayUtcKey()}.csv`,
            ['Inviter ID', 'Inviter', 'Invited ID', 'Invited', 'Plan', 'Recharges', 'Total Recharge USDT', 'Reward USDT', 'Status', 'Date'],
            filtered.map((i) => [
              i.inviterCode, i.inviterName, i.invitedUserCode, i.invitedDisplayName, i.invitedPlan,
              i.rechargeCount, formatUsdt(i.totalRechargeCents, false), formatUsdt(i.rewardCents, false),
              i.rewardStatus, formatDateTime(i.createdAt, lang),
            ])
          )
        }
      />

      <div className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#242A38] bg-[#151924] text-[11px] font-semibold uppercase tracking-wide text-[#9AA3B5]">
                <th className="py-3 px-4">{lang === 'pt' ? 'Quem convidou' : 'Inviter'}</th>
                <th className="py-3 px-3">{lang === 'pt' ? 'Convidado' : 'Invited'}</th>
                <th className="py-3 px-3">{lang === 'pt' ? 'Plano' : 'Plan'}</th>
                <th className="py-3 px-3 text-right">{t(lang, 'recharges')}</th>
                <th className="py-3 px-3 text-right">{lang === 'pt' ? 'Recompensa' : 'Reward'}</th>
                <th className="py-3 px-3">{t(lang, 'date')}</th>
                <th className="py-3 px-4">{t(lang, 'status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242A38]">
              {filtered.length === 0 ? (
                <tr><td colSpan={7} className="py-10 text-center text-sm text-[#9AA3B5]">{t(lang, 'noRecords')}</td></tr>
              ) : (
                filtered.map((inv) => (
                  <tr key={inv.id} className="hover:bg-[#181C27]">
                    <td className="py-3 px-4">
                      <p className="text-xs font-semibold text-[#F2F4F8]">{inv.inviterName}</p>
                      <p className="font-mono text-[11px] text-[#9AA3B5]">{inv.inviterCode}</p>
                    </td>
                    <td className="py-3 px-3">
                      <p className="text-xs font-semibold text-[#F2F4F8]">{inv.invitedDisplayName}</p>
                      <p className="font-mono text-[11px] text-[#9AA3B5]">{inv.invitedUserCode}</p>
                    </td>
                    <td className="py-3 px-3 text-xs font-bold text-[#4CC4E3]">{inv.invitedPlan}</td>
                    <td className="py-3 px-3 text-right font-mono text-xs tabular-nums">
                      {formatUsdt(inv.totalRechargeCents)} <span className="text-[#9AA3B5]">({inv.rechargeCount})</span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs font-bold text-[#2DD48F] tabular-nums">{formatUsdt(inv.rewardCents)}</td>
                    <td className="py-3 px-3 font-mono text-xs text-[#9AA3B5] whitespace-nowrap">{formatDateTime(inv.createdAt, lang)}</td>
                    <td className="py-3 px-4"><StatusLabel status={inv.rewardStatus} lang={lang} /></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function AdminNotificationsView({
  lang,
  globalSearch,
  notifications,
  onOpenNotification,
  onToast,
}: {
  lang: Lang;
  globalSearch: string;
  notifications: KbNotification[];
  onOpenNotification: (n: KbNotification) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDateValue, setToDateValue] = useState('');
  const [marking, setMarking] = useState(false);

  const unread = notifications.filter((n) => !n.isRead);
  const filtered = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return notifications.filter((n) => {
      if (filter === 'unread' && n.isRead) return false;
      if (!inDateRange(n.createdAt, fromDate, toDateValue)) return false;
      if (!q) return true;
      return `${n.title} ${n.titlePt} ${n.message} ${n.messagePt}`.toLowerCase().includes(q);
    });
  }, [notifications, filter, search, globalSearch, fromDate, toDateValue]);

  const handleMarkAll = async () => {
    if (unread.length === 0) return;
    setMarking(true);
    try {
      for (let i = 0; i < unread.length; i += 400) {
        const batch = writeBatch(db);
        unread.slice(i, i + 400).forEach((n) => batch.update(doc(db, 'kb_notifications', n.id), { isRead: true }));
        await batch.commit();
      }
      onToast('success', lang === 'pt' ? 'Notificações marcadas como lidas.' : 'All notifications marked as read.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setMarking(false);
    }
  };

  return (
    <div className="space-y-4">
      <AdminFilterBar
        lang={lang}
        search={search}
        onSearch={setSearch}
        fromDate={fromDate}
        onFromDate={setFromDate}
        toDateValue={toDateValue}
        onToDate={setToDateValue}
        onExport={() =>
          exportRowsToCsv(
            `klientboost-notifications-${todayUtcKey()}.csv`,
            ['ID', 'Type', 'Title', 'Message', 'Read', 'Date'],
            filtered.map((n) => [n.id, n.type, n.title, n.message, n.isRead ? 'Yes' : 'No', formatDateTime(n.createdAt, lang)])
          )
        }
        extra={
          <div className="flex items-center gap-2">
            <div className="inline-flex p-0.5 bg-[#12151D] border border-[#242A38] rounded-xl">
              {(['all', 'unread'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFilter(k)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                    filter === k ? 'bg-[#22A6C9] text-[#071017]' : 'text-[#9AA3B5]'
                  }`}
                >
                  {k === 'all' ? t(lang, 'all') : lang === 'pt' ? `Não lidas (${unread.length})` : `Unread (${unread.length})`}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={marking || unread.length === 0}
              onClick={() => void handleMarkAll()}
              className="h-10 px-3.5 rounded-xl bg-[#12151D] border border-[#242A38] hover:bg-[#1F2533] text-xs font-semibold text-[#F2F4F8] inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <CheckCheck className="w-3.5 h-3.5 text-[#4CC4E3]" />
              {t(lang, 'markAllRead')}
            </button>
          </div>
        }
      />

      <div className="bg-[#12151D] border border-[#242A38] rounded-2xl divide-y divide-[#242A38] overflow-hidden">
        {filtered.length === 0 ? (
          <p className="py-10 text-center text-sm text-[#9AA3B5]">{t(lang, 'noRecords')}</p>
        ) : (
          filtered.map((n) => {
            const icon =
              n.type === 'withdrawal_request' ? <ArrowUpCircle className="w-5 h-5 text-[#F87171]" />
              : n.type === 'recharge_request' ? <ArrowDownCircle className="w-5 h-5 text-[#2DD48F]" />
              : n.type === 'vip_activated' ? <Gem className="w-5 h-5 text-[#4CC4E3]" />
              : n.type === 'plan_request' ? <Award className="w-5 h-5 text-[#4CC4E3]" />
              : <Bell className="w-5 h-5 text-[#9AA3B5]" />;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => onOpenNotification(n)}
                className={`w-full text-left px-5 py-4 flex items-start gap-3.5 hover:bg-[#181C27] transition-colors cursor-pointer ${
                  n.isRead ? 'bg-[#12151D]' : 'bg-[#22A6C9]/12'
                }`}
              >
                <span className="mt-0.5 shrink-0">{icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {!n.isRead && <span className="w-2 h-2 rounded-full bg-[#22A6C9] shrink-0" />}
                    <p className="text-sm font-bold text-[#F2F4F8] truncate">{lang === 'pt' ? n.titlePt : n.title}</p>
                  </div>
                  <p className="text-xs text-[#9AA3B5] mt-0.5 leading-relaxed">{lang === 'pt' ? n.messagePt : n.message}</p>
                </div>
                <span className="font-mono text-[11px] text-[#9AA3B5] whitespace-nowrap shrink-0">
                  {formatDateTime(n.createdAt, lang)}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

export function AdminSettingsView({
  lang,
  settings,
  addressLogs,
  onToast,
}: {
  lang: Lang;
  settings: KbSettings;
  addressLogs: KbAddressLog[];
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const plain = (cents: number) => formatUsdt(cents, false).replace(/,/g, '');
  const [appName, setAppName] = useState(settings.appName);
  const [announcement, setAnnouncement] = useState(settings.announcement);
  const [announcementPt, setAnnouncementPt] = useState(settings.announcementPt);
  const [minBep, setMinBep] = useState(plain(settings.minRechargeBep20Cents));
  const [maxBep, setMaxBep] = useState(plain(settings.maxRechargeBep20Cents));
  const [minPol, setMinPol] = useState(plain(getMinRechargePolCents(settings)));
  const [maxPol, setMaxPol] = useState(plain(getMaxRechargePolCents(settings)));
  const [minWdr, setMinWdr] = useState(plain(settings.minWithdrawalCents));
  const [maxWdr, setMaxWdr] = useState(plain(settings.maxWithdrawalCents));
  const [feePct, setFeePct] = useState(String(settings.withdrawalFeeBps / 100));
  const [dailyLimit, setDailyLimit] = useState(String(settings.dailyTaskLimit));
  const [bep20, setBep20] = useState(settings.bep20Address);
  const [pol, setPol] = useState(getPolAddress(settings));
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [pcStatus, setPcStatus] = useState<{ configured: boolean; envConfigured: boolean } | null>(null);
  const [currentPc, setCurrentPc] = useState('');
  const [newPc, setNewPc] = useState('');
  const [savingPc, setSavingPc] = useState(false);

  useEffect(() => {
    setAppName(settings.appName);
    setAnnouncement(settings.announcement);
    setAnnouncementPt(settings.announcementPt);
    setMinBep(plain(settings.minRechargeBep20Cents));
    setMaxBep(plain(settings.maxRechargeBep20Cents));
    setMinPol(plain(getMinRechargePolCents(settings)));
    setMaxPol(plain(getMaxRechargePolCents(settings)));
    setMinWdr(plain(settings.minWithdrawalCents));
    setMaxWdr(plain(settings.maxWithdrawalCents));
    setFeePct(String(settings.withdrawalFeeBps / 100));
    setDailyLimit(String(settings.dailyTaskLimit));
    setBep20(settings.bep20Address);
    setPol(getPolAddress(settings));
  }, [settings]);

  useEffect(() => {
    getAdminPasscodeStatus()
      .then(setPcStatus)
      .catch(() => setPcStatus(null));
  }, []);

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    const minB = parseUsdtInputToCents(minBep);
    const maxB = parseUsdtInputToCents(maxBep);
    const minP = parseUsdtInputToCents(minPol);
    const maxP = parseUsdtInputToCents(maxPol);
    const minW = parseUsdtInputToCents(minWdr);
    const maxW = parseUsdtInputToCents(maxWdr);
    if (!minB || !maxB || !minP || !maxP || !minW || !maxW || minB > maxB || minP > maxP || minW > maxW) {
      onToast('error', lang === 'pt' ? 'Verifique os limites mínimos e máximos.' : 'Check min and max limits.');
      return;
    }
    if (!isValidUsdtAddress('BEP20', bep20) || !isValidUsdtAddress('POL', pol)) {
      onToast('error', lang === 'pt' ? 'Endereço BEP20 ou POL (Polygon) inválido.' : 'Invalid BEP20 or POL (Polygon) address.');
      return;
    }
    setSaving(true);
    try {
      await updatePlatformSettings({
        appName: appName.trim(),
        announcement: announcement.trim(),
        announcementPt: announcementPt.trim(),
        minRechargeBep20Cents: minB,
        maxRechargeBep20Cents: maxB,
        minRechargePolCents: minP,
        maxRechargePolCents: maxP,
        minWithdrawalCents: minW,
        maxWithdrawalCents: maxW,
        withdrawalFeeBps: Math.max(0, Math.min(5000, Math.round((Number(feePct.replace(',', '.')) || 0) * 100))),
        dailyTaskLimit: Math.max(1, Math.min(100, Math.floor(Number(dailyLimit) || 58))),
        bep20Address: bep20.trim(),
        polAddress: pol.trim(),
        reason: reason.trim() || 'Updated platform settings',
      });
      setReason('');
      onToast('success', lang === 'pt' ? 'Definições guardadas.' : 'Settings saved.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePasscode = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPc(true);
    try {
      await setAdminPasscode({ currentPasscode: currentPc, newPasscode: newPc });
      setCurrentPc('');
      setNewPc('');
      setPcStatus({ configured: true, envConfigured: false });
      onToast('success', lang === 'pt' ? 'Código de ação admin guardado.' : 'Admin action passcode saved.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save passcode.');
    } finally {
      setSavingPc(false);
    }
  };

  const handleSeed = async () => {
    setSeeding(true);
    try {
      const res = await seedPlatformData({ resetPlans: true });
      onToast(
        'success',
        lang === 'pt'
          ? `Concluído (${res.createdCount} atualizações).`
          : `Done (${res.createdCount} updates).`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Seed failed.');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <form onSubmit={(e) => void handleSaveSettings(e)} className="xl:col-span-8 bg-[#12151D] border border-[#242A38] rounded-2xl p-5 space-y-5">
          <h3 className="text-sm font-bold text-[#F2F4F8]">{t(lang, 'settings')}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <LabelBox label={lang === 'pt' ? 'Nome da App' : 'App Name'}><input required minLength={2} maxLength={60} value={appName} onChange={(e) => setAppName(e.target.value)} className={INPUT_CLS} /></LabelBox>
            <LabelBox label={lang === 'pt' ? 'Limite diário de tarefas' : 'Daily task limit'}><input type="number" min={1} max={100} required value={dailyLimit} onChange={(e) => setDailyLimit(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <LabelBox label="Announcement (EN)"><input required maxLength={400} value={announcement} onChange={(e) => setAnnouncement(e.target.value)} className={INPUT_CLS} /></LabelBox>
            <LabelBox label="Anúncio (PT)"><input required maxLength={400} value={announcementPt} onChange={(e) => setAnnouncementPt(e.target.value)} className={INPUT_CLS} /></LabelBox>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <LabelBox label="Min BEP20"><input value={minBep} onChange={(e) => setMinBep(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
            <LabelBox label="Max BEP20"><input value={maxBep} onChange={(e) => setMaxBep(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
            <LabelBox label="Min POL (Polygon)"><input value={minPol} onChange={(e) => setMinPol(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
            <LabelBox label="Max POL (Polygon)"><input value={maxPol} onChange={(e) => setMaxPol(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
            <LabelBox label="Min Withdraw"><input value={minWdr} onChange={(e) => setMinWdr(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
            <LabelBox label="Max Withdraw"><input value={maxWdr} onChange={(e) => setMaxWdr(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
            <LabelBox label={lang === 'pt' ? 'Taxa (%)' : 'Fee (%)'}><input value={feePct} onChange={(e) => setFeePct(e.target.value)} className={`${INPUT_CLS} font-mono`} /></LabelBox>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#242A38]">
            <div className="space-y-2.5 bg-[#151924] border border-[#242A38] rounded-xl p-3.5">
              <LabelBox label="USDT-BEP20 Address"><input required value={bep20} onChange={(e) => setBep20(e.target.value)} className={`${INPUT_CLS} bg-[#12151D] border-[#242A38] font-mono text-xs`} /></LabelBox>
              {isValidUsdtAddress('BEP20', bep20) &&
                (bep20.trim().toLowerCase() === OFFICIAL_BEP20_ADDRESS.toLowerCase() ? (
                  <div className="w-[96px] h-[96px] rounded-lg overflow-hidden bg-[#050609] p-0.5 border border-[#242A38] inline-block">
                    <img src={OFFICIAL_BEP20_QR_URL} alt="USDT-BEP20 QR" className="w-full h-full object-contain" />
                  </div>
                ) : (
                  <div className="bg-white p-2 rounded-lg border border-[#242A38] inline-block"><QRCodeSVG value={bep20.trim()} size={88} /></div>
                ))}
            </div>
            <div className="space-y-2.5 bg-[#151924] border border-[#242A38] rounded-xl p-3.5">
              <LabelBox label="USDT-POL (Polygon) Address"><input required value={pol} onChange={(e) => setPol(e.target.value)} className={`${INPUT_CLS} bg-[#12151D] border-[#242A38] font-mono text-xs`} /></LabelBox>
              {isValidUsdtAddress('POL', pol) &&
                (pol.trim().toLowerCase() === OFFICIAL_POL_ADDRESS.toLowerCase() ? (
                  <div className="w-[96px] h-[96px] rounded-lg overflow-hidden bg-black border border-[#242A38] inline-block relative">
                    <img
                      src={OFFICIAL_POL_QR_URL}
                      alt="USDT-POL (Polygon) QR"
                      className="absolute left-[-0.4%] top-[-4.8%] w-[111.2%] h-auto max-w-none"
                    />
                  </div>
                ) : (
                  <div className="bg-white p-2 rounded-lg border border-[#242A38] inline-block"><QRCodeSVG value={pol.trim()} size={88} /></div>
                ))}
            </div>
          </div>
          <LabelBox label={lang === 'pt' ? 'Motivo da alteração' : 'Change reason'}>
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder={lang === 'pt' ? 'Ex: Rotação de endereço BEP20' : 'e.g. Routine address rotation'} className={INPUT_CLS} />
          </LabelBox>
          <div className="flex justify-end">
            <button type="submit" disabled={saving} className="min-h-[42px] px-5 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {t(lang, 'save')}
            </button>
          </div>
        </form>

        <div className="xl:col-span-4 space-y-5">
          <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-5 space-y-3.5">
            <h3 className="text-sm font-bold text-[#F2F4F8] inline-flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#4CC4E3]" />
              {lang === 'pt' ? 'Código de Ação Admin' : 'Admin Action Passcode'}
            </h3>
            <p className="text-xs text-[#9AA3B5] leading-relaxed">
              {lang === 'pt'
                ? 'Necessário para confirmar ajustes manuais de saldo ao entrar com Google.'
                : 'Used to confirm manual balance adjustments (especially when signed in with Google).'}
            </p>
            {pcStatus?.envConfigured ? (
              <p className="text-xs font-semibold text-[#2DD48F] bg-[#16C47F]/12 px-3 py-2.5 rounded-xl">
                {lang === 'pt' ? 'Configurado via ADMIN_ACTION_PASSCODE.' : 'Managed via ADMIN_ACTION_PASSCODE env var.'}
              </p>
            ) : (
              <form onSubmit={(e) => void handleSavePasscode(e)} className="space-y-3">
                {pcStatus?.configured && (
                  <LabelBox label={lang === 'pt' ? 'Código atual' : 'Current passcode'}>
                    <input type="password" required value={currentPc} onChange={(e) => setCurrentPc(e.target.value)} className={INPUT_CLS} />
                  </LabelBox>
                )}
                <LabelBox label={lang === 'pt' ? 'Novo código (mín. 6 caracteres)' : 'New passcode (min 6 chars)'}>
                  <input type="password" required minLength={6} value={newPc} onChange={(e) => setNewPc(e.target.value)} className={INPUT_CLS} />
                </LabelBox>
                <button type="submit" disabled={savingPc} className="w-full min-h-[40px] rounded-xl bg-[#23293A] hover:bg-[#2B3348] border border-[#323A4D] text-[#F2F4F8] text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer">
                  {savingPc && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {pcStatus?.configured ? (lang === 'pt' ? 'Atualizar código' : 'Update passcode') : (lang === 'pt' ? 'Definir código' : 'Set passcode')}
                </button>
              </form>
            )}
          </section>

          <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#F2F4F8] inline-flex items-center gap-2">
              <Database className="w-4 h-4 text-[#4CC4E3]" />
              {t(lang, 'seedBannerTitle')}
            </h3>
            <p className="text-xs text-[#9AA3B5] leading-relaxed">{t(lang, 'seedBannerDesc')}</p>
            <button type="button" disabled={seeding} onClick={() => void handleSeed()} className="w-full min-h-[40px] rounded-xl bg-[#181C27] hover:bg-[#242A38] text-[#F2F4F8] text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer">
              {seeding && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {t(lang, 'seedBtn')}
            </button>
          </section>
        </div>
      </div>

      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#242A38] flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#F2F4F8]">{lang === 'pt' ? 'Histórico de Endereços' : 'Change Address Log'}</h3>
          <button
            type="button"
            onClick={() =>
              exportRowsToCsv(
                `klientboost-address-logs-${todayUtcKey()}.csv`,
                ['Network', 'Old Address', 'New Address', 'Admin', 'Reason', 'Date'],
                addressLogs.map((l) => [l.network, l.oldAddress, l.newAddress, l.adminEmail, l.reason, formatDateTime(l.createdAt, lang)])
              )
            }
            className="text-xs font-semibold text-[#4CC4E3] hover:underline cursor-pointer"
          >
            {t(lang, 'exportCsv')}
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#242A38] bg-[#151924] text-[11px] font-semibold uppercase tracking-wide text-[#9AA3B5]">
                <th className="py-2.5 px-4">{t(lang, 'network')}</th>
                <th className="py-2.5 px-3">{lang === 'pt' ? 'Anterior' : 'Old'}</th>
                <th className="py-2.5 px-3">{lang === 'pt' ? 'Novo' : 'New'}</th>
                <th className="py-2.5 px-3">Admin</th>
                <th className="py-2.5 px-3">{t(lang, 'reason')}</th>
                <th className="py-2.5 px-4">{t(lang, 'date')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242A38]">
              {addressLogs.length === 0 ? (
                <tr><td colSpan={6} className="py-8 text-center text-[#9AA3B5]">{t(lang, 'noRecords')}</td></tr>
              ) : (
                addressLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 px-4 font-bold text-[#4CC4E3] whitespace-nowrap">{formatNetworkLabel(l.network, lang)}</td>
                    <td className="py-2.5 px-3 font-mono text-[#9AA3B5]">{l.oldAddress ? truncateMiddle(l.oldAddress, 10, 8) : '—'}</td>
                    <td className="py-2.5 px-3 font-mono text-[#F2F4F8]">{truncateMiddle(l.newAddress, 10, 8)}</td>
                    <td className="py-2.5 px-3 text-[#9AA3B5]">{l.adminEmail}</td>
                    <td className="py-2.5 px-3 text-[#F2F4F8]">{l.reason}</td>
                    <td className="py-2.5 px-4 font-mono text-[#9AA3B5] whitespace-nowrap">{formatDateTime(l.createdAt, lang)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function AdminLogsView({
  lang,
  globalSearch,
  logs,
}: {
  lang: Lang;
  globalSearch: string;
  logs: KbAdminLog[];
}) {
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDateValue, setToDateValue] = useState('');

  const filtered = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return logs.filter((l) => {
      if (!inDateRange(l.createdAt, fromDate, toDateValue)) return false;
      if (!q) return true;
      return `${l.adminEmail} ${l.action} ${l.targetUserCode ?? ''} ${l.reason} ${l.ip}`.toLowerCase().includes(q);
    });
  }, [logs, search, globalSearch, fromDate, toDateValue]);

  return (
    <div className="space-y-4">
      <AdminFilterBar
        lang={lang}
        search={search}
        onSearch={setSearch}
        fromDate={fromDate}
        onFromDate={setFromDate}
        toDateValue={toDateValue}
        onToDate={setToDateValue}
        onExport={() =>
          exportRowsToCsv(
            `klientboost-admin-logs-${todayUtcKey()}.csv`,
            ['Admin', 'Action', 'Target User', 'Old Value', 'New Value', 'Reason', 'IP', 'Date'],
            filtered.map((l) => [
              l.adminEmail, l.action, l.targetUserCode ?? '', l.oldValue ?? '', l.newValue ?? '', l.reason, l.ip, formatDateTime(l.createdAt, lang),
            ])
          )
        }
        placeholder={lang === 'pt' ? 'Pesquisar admin, ação, alvo, IP...' : 'Search admin, action, target, IP...'}
      />
      <div className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#242A38] bg-[#151924] text-[11px] font-semibold uppercase tracking-wide text-[#9AA3B5]">
                <th className="py-3 px-4">Admin</th>
                <th className="py-3 px-3">{lang === 'pt' ? 'Ação' : 'Action'}</th>
                <th className="py-3 px-3">{lang === 'pt' ? 'Alvo' : 'Target'}</th>
                <th className="py-3 px-3">{lang === 'pt' ? 'Antes → Depois' : 'Old → New'}</th>
                <th className="py-3 px-3">{t(lang, 'reason')}</th>
                <th className="py-3 px-3">IP</th>
                <th className="py-3 px-4">{t(lang, 'date')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242A38]">
              {filtered.length === 0 ? (
                <tr><td colSpan={7} className="py-10 text-center text-sm text-[#9AA3B5]">{t(lang, 'noRecords')}</td></tr>
              ) : (
                filtered.map((l) => (
                  <tr key={l.id} className="hover:bg-[#181C27]">
                    <td className="py-3 px-4 text-[#F2F4F8] font-medium whitespace-nowrap">{l.adminEmail}</td>
                    <td className="py-3 px-3 font-mono text-[#4CC4E3] font-semibold whitespace-nowrap">{l.action}</td>
                    <td className="py-3 px-3 font-mono text-[#9AA3B5] whitespace-nowrap">{l.targetUserCode ?? '—'}</td>
                    <td className="py-3 px-3 font-mono text-[11px] text-[#F2F4F8] max-w-[240px] truncate">
                      {l.oldValue || l.newValue ? `${l.oldValue ?? '—'} → ${l.newValue ?? '—'}` : '—'}
                    </td>
                    <td className="py-3 px-3 text-[#F2F4F8] max-w-[240px] truncate">{l.reason}</td>
                    <td className="py-3 px-3 font-mono text-[#9AA3B5] whitespace-nowrap">{l.ip}</td>
                    <td className="py-3 px-4 font-mono text-[#9AA3B5] whitespace-nowrap">{formatDateTime(l.createdAt, lang)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
