import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  addDoc,
  collection,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Award,
  Clock,
  Database,
  Download,
  ListChecks,
  Loader2,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ApiError } from '../lib/api';
import { exportRowsToCsv } from '../lib/csv';
import { formatPlanLabel } from '../lib/defaultCatalog';
import { db } from '../lib/firebase';
import { adjustUserBalance, promoteUserPlan, seedPlatformData, toggleUserStatus } from '../lib/firestoreActions';
import {
  formatDateShort,
  formatDateTime,
  formatSignedUsdt,
  formatUsdt,
  getInternLockedCents,
  getLockedVipBalanceCents,
  getRechargeCents,
  getVipDepositCents,
  isSameUtcDay,
  isValidUsdtAddress,
  LEGACY_BEP20_ADDRESS,
  maskAddress,
  OFFICIAL_WITHDRAWAL_FEE_BPS,
  toDate,
  todayUtcKey,
  toMillis,
  truncateMiddle,
} from '../lib/format';
import { t } from '../lib/i18n';
import type {
  AdminSection,
  KbInvitation,
  KbPlan,
  KbPlanRequest,
  KbRechargeRequest,
  KbSettings,
  KbSupportMessage,
  KbTask,
  KbTaskSubmission,
  KbTransaction,
  KbUser,
  KbWallet,
  KbWithdrawalRequest,
  Lang,
  TimestampLike,
} from '../types/klientboost';
import { ConfirmModal, Modal, StatusLabel, UserAvatar } from './SharedUi';

const PLAN_CHART_COLORS = ['#22A6C9', '#6C7AA1', '#16C47F', '#D99B38', '#8B95B0', '#4CC4E3', '#3D7A8A'];
const DARK_TOOLTIP_STYLE = {
  backgroundColor: '#181C27',
  borderRadius: 12,
  border: '1px solid #323A4D',
  fontSize: 12,
  color: '#F2F4F8',
};

export function inDateRange(value: TimestampLike, from: string, to: string): boolean {
  if (!from && !to) return true;
  const d = toDate(value);
  if (!d) return false;
  const key = d.toISOString().slice(0, 10);
  if (from && key < from) return false;
  if (to && key > to) return false;
  return true;
}

export function AdminFilterBar({
  lang,
  search,
  onSearch,
  fromDate,
  onFromDate,
  toDateValue,
  onToDate,
  onExport,
  placeholder,
  showDates = true,
  extra,
}: {
  lang: Lang;
  search: string;
  onSearch: (v: string) => void;
  fromDate?: string;
  onFromDate?: (v: string) => void;
  toDateValue?: string;
  onToDate?: (v: string) => void;
  onExport?: () => void;
  placeholder?: string;
  showDates?: boolean;
  extra?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="relative flex-1 min-w-[200px] max-w-sm">
        <Search className="w-4 h-4 text-[#9AA3B5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder={placeholder ?? `${t(lang, 'search')}...`}
          className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#12151D] border border-[#242A38] text-sm text-[#F2F4F8] focus:border-[#22A6C9] outline-none"
        />
      </div>
      {showDates && onFromDate && onToDate && (
        <div className="flex items-center gap-2 flex-wrap">
          <label className="inline-flex items-center gap-1.5 text-xs text-[#9AA3B5]">
            <span className="font-medium">{t(lang, 'from')}</span>
            <input
              type="date"
              value={fromDate ?? ''}
              onChange={(e) => onFromDate(e.target.value)}
              className="h-10 px-2.5 rounded-xl bg-[#12151D] border border-[#242A38] text-xs text-[#F2F4F8] focus:border-[#22A6C9] outline-none"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs text-[#9AA3B5]">
            <span className="font-medium">{t(lang, 'to')}</span>
            <input
              type="date"
              value={toDateValue ?? ''}
              onChange={(e) => onToDate(e.target.value)}
              className="h-10 px-2.5 rounded-xl bg-[#12151D] border border-[#242A38] text-xs text-[#F2F4F8] focus:border-[#22A6C9] outline-none"
            />
          </label>
        </div>
      )}
      {extra}
      {onExport && (
        <button
          type="button"
          onClick={onExport}
          className="h-10 px-3.5 rounded-xl bg-[#12151D] border border-[#242A38] hover:bg-[#1F2533] text-xs font-semibold text-[#F2F4F8] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ml-auto"
        >
          <Download className="w-3.5 h-3.5 text-[#4CC4E3]" />
          {t(lang, 'exportCsv')}
        </button>
      )}
    </div>
  );
}

function buildPastDays(count: number): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  const now = new Date();
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const key = d.toISOString().slice(0, 10);
    out.push({ key, label: `${key.slice(5, 7)}/${key.slice(8, 10)}` });
  }
  return out;
}

export function AdminDashboardView({
  lang,
  settings,
  users,
  plans,
  tasks,
  recharges,
  withdrawals,
  submissions,
  planRequests,
  onNavigate,
  onToast,
}: {
  lang: Lang;
  settings: KbSettings;
  users: KbUser[];
  plans: KbPlan[];
  tasks: KbTask[];
  recharges: KbRechargeRequest[];
  withdrawals: KbWithdrawalRequest[];
  submissions: KbTaskSubmission[];
  planRequests: KbPlanRequest[];
  onNavigate: (section: AdminSection, focusId?: string) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [seeding, setSeeding] = useState(false);
  const today = todayUtcKey();

  const needsSeed = !settings.seeded || plans.length === 0 || tasks.length === 0;
  const internPlan = plans.find((p) => p.code === 'INTERN');
  const needsVipSync =
    !needsSeed &&
    (!plans.some((p) => p.code === 'VIP1' && p.isActive) ||
      (internPlan && (internPlan.rewardPerTaskCents !== 10 || (internPlan.durationDays ?? 0) !== 90)) ||
      settings.withdrawalFeeBps !== OFFICIAL_WITHDRAWAL_FEE_BPS ||
      settings.bep20Address.trim().toLowerCase() === LEGACY_BEP20_ADDRESS.toLowerCase() ||
      !settings.polAddress ||
      !isValidUsdtAddress('POL', settings.polAddress));

  const handleSeed = async () => {
    setSeeding(true);
    try {
      const res = await seedPlatformData({ resetPlans: true });
      onToast(
        'success',
        lang === 'pt'
          ? `Planos VIP e dados sincronizados (${res.createdCount} atualizações).`
          : `VIP plans and default data synced (${res.createdCount} updates).`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Seed failed.');
    } finally {
      setSeeding(false);
    }
  };

  const kpis = useMemo(() => {
    const pendingRecharges = recharges.filter((r) => r.status === 'pending').length;
    const pendingWithdrawals = withdrawals.filter((w) => w.status === 'pending').length;
    const pendingTasks = submissions.filter((s) => s.status === 'pending').length;
    const rechargedTodayCents = recharges
      .filter((r) => r.status === 'approved' && isSameUtcDay(r.reviewedAt ?? r.updatedAt, today))
      .reduce((acc, r) => acc + r.amountCents, 0);
    const withdrawnTodayCents = withdrawals
      .filter((w) => w.status === 'sent' && isSameUtcDay(w.reviewedAt ?? w.updatedAt, today))
      .reduce((acc, w) => acc + w.amountCents, 0);
    const rewardsTodayCents = submissions
      .filter((s) => s.status === 'approved' && isSameUtcDay(s.reviewedAt ?? s.updatedAt, today))
      .reduce((acc, s) => acc + s.rewardCents, 0);
    return {
      totalUsers: users.length,
      pendingRecharges,
      pendingWithdrawals,
      pendingTasks,
      rechargedTodayCents,
      withdrawnTodayCents,
      rewardsTodayCents,
    };
  }, [users, recharges, withdrawals, submissions, today]);

  const cashflow30 = useMemo(() => {
    const days = buildPastDays(30);
    const map = new Map(days.map((d) => [d.key, { label: d.label, recharges: 0, withdrawals: 0 }]));
    recharges.forEach((r) => {
      if (r.status !== 'approved') return;
      const d = toDate(r.reviewedAt ?? r.createdAt)?.toISOString().slice(0, 10);
      const row = d ? map.get(d) : undefined;
      if (row) row.recharges += r.amountCents / 100;
    });
    withdrawals.forEach((w) => {
      if (w.status !== 'sent') return;
      const d = toDate(w.reviewedAt ?? w.createdAt)?.toISOString().slice(0, 10);
      const row = d ? map.get(d) : undefined;
      if (row) row.withdrawals += w.amountCents / 100;
    });
    return Array.from(map.values()).map((r) => ({
      ...r,
      recharges: Number(r.recharges.toFixed(2)),
      withdrawals: Number(r.withdrawals.toFixed(2)),
    }));
  }, [recharges, withdrawals]);

  const newUsers7 = useMemo(() => {
    const days = buildPastDays(7);
    const map = new Map(days.map((d) => [d.key, { label: d.label, count: 0 }]));
    users.forEach((u) => {
      const d = toDate(u.createdAt)?.toISOString().slice(0, 10);
      const row = d ? map.get(d) : undefined;
      if (row) row.count += 1;
    });
    return Array.from(map.values());
  }, [users]);

  const usersByPlan = useMemo(() => {
    const counts = new Map<string, number>();
    users.forEach((u) => {
      const code = formatPlanLabel(u.currentPlan || 'NONE', lang);
      counts.set(code, (counts.get(code) ?? 0) + 1);
    });
    return Array.from(counts.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, value]) => ({ name, value }));
  }, [users, lang]);

  const recentFeed = useMemo(() => {
    type FeedItem = {
      id: string;
      kind: 'recharge' | 'withdrawal' | 'task' | 'plan';
      section: AdminSection;
      targetId: string;
      title: string;
      subtitle: string;
      amountCents?: number;
      status: string;
      ts: TimestampLike;
    };
    const items: FeedItem[] = [
      ...recharges.slice(0, 15).map((r) => ({
        id: `r_${r.id}`,
        kind: 'recharge' as const,
        section: 'recharges' as AdminSection,
        targetId: r.id,
        title: `${r.userName} (${r.userCode})`,
        subtitle: `${lang === 'pt' ? 'Carregamento' : 'Recharge'} · ${r.method}`,
        amountCents: r.amountCents,
        status: r.status,
        ts: r.createdAt,
      })),
      ...withdrawals.slice(0, 15).map((w) => ({
        id: `w_${w.id}`,
        kind: 'withdrawal' as const,
        section: 'withdrawals' as AdminSection,
        targetId: w.id,
        title: `${w.userName} (${w.userCode})`,
        subtitle: `${lang === 'pt' ? 'Levantamento' : 'Withdrawal'} · ${w.method}`,
        amountCents: -w.amountCents,
        status: w.status,
        ts: w.createdAt,
      })),
      ...submissions.slice(0, 15).map((s) => ({
        id: `s_${s.id}`,
        kind: 'task' as const,
        section: 'tasks' as AdminSection,
        targetId: s.id,
        title: `${s.userName} (${s.userCode})`,
        subtitle: `${lang === 'pt' ? 'Tarefa' : 'Task'} · ${s.taskTitle}`,
        amountCents: s.rewardCents,
        status: s.status,
        ts: s.createdAt,
      })),
      ...planRequests.slice(0, 10).map((p) => ({
        id: `p_${p.id}`,
        kind: 'plan' as const,
        section: 'plans' as AdminSection,
        targetId: p.id,
        title: `${p.userName} (${p.userCode})`,
        subtitle: `${lang === 'pt' ? 'Promoção de plano' : 'Plan request'} · ${formatPlanLabel(p.fromPlan, lang)} → ${formatPlanLabel(p.toPlan, lang)}`,
        status: p.status,
        ts: p.createdAt,
      })),
    ];
    return items.sort((a, b) => toMillis(b.ts) - toMillis(a.ts)).slice(0, 12);
  }, [recharges, withdrawals, submissions, planRequests, lang]);

  return (
    <div className="space-y-6">
      {needsSeed && (
        <div className="bg-[#12151D] border border-[#22A6C9]/40 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#F2F4F8]">{t(lang, 'seedBannerTitle')}</h2>
              <p className="text-xs text-[#9AA3B5] mt-0.5 leading-relaxed">{t(lang, 'seedBannerDesc')}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={seeding}
            onClick={() => void handleSeed()}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
          >
            {seeding && <Loader2 className="w-4 h-4 animate-spin" />}
            {t(lang, 'seedBtn')}
          </button>
        </div>
      )}

      {needsVipSync && (
        <div className="bg-[#12151D] border border-[#22A6C9]/40 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] flex items-center justify-center shrink-0">
              <RefreshCw className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#F2F4F8]">
                {lang === 'pt' ? 'Sincronizar Planos VIP (Intern–VIP5)' : 'Sync VIP Plans (Intern–VIP5)'}
              </h2>
              <p className="text-xs text-[#9AA3B5] mt-0.5 leading-relaxed">
                {lang === 'pt'
                  ? 'Aplica a tabela oficial VIP Interno (USDT 0.10 · 90 dias) e VIP0–VIP5, atualiza a taxa de levantamento para 5% e os endereços oficiais USDT-BEP20 e USDT-POL (Polygon) sem apagar o histórico.'
                  : 'Applies the official Intern VIP (USDT 0.10 · 90 days) and VIP0–VIP5 packages, updates the withdrawal fee to 5%, and syncs the official USDT-BEP20 and USDT-POL (Polygon) addresses without deleting history.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={seeding}
            onClick={() => void handleSeed()}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
          >
            {seeding ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            {t(lang, 'syncVipPlans')}
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label={lang === 'pt' ? 'Total Utilizadores' : 'Total Users'}
          value={String(kpis.totalUsers)}
          icon={<Users className="w-4 h-4 text-[#4CC4E3]" />}
          onClick={() => onNavigate('users')}
        />
        <KpiCard
          label={lang === 'pt' ? 'Carregamentos Pendentes' : 'Pending Recharges'}
          value={String(kpis.pendingRecharges)}
          accent={kpis.pendingRecharges > 0 ? 'amber' : 'default'}
          icon={<ArrowDownCircle className="w-4 h-4 text-[#4CC4E3]" />}
          onClick={() => onNavigate('recharges')}
        />
        <KpiCard
          label={lang === 'pt' ? 'Levantamentos Pendentes' : 'Pending Withdrawals'}
          value={String(kpis.pendingWithdrawals)}
          accent={kpis.pendingWithdrawals > 0 ? 'amber' : 'default'}
          icon={<ArrowUpCircle className="w-4 h-4 text-[#4CC4E3]" />}
          onClick={() => onNavigate('withdrawals')}
        />
        <KpiCard
          label={lang === 'pt' ? 'Tarefas Pendentes' : 'Pending Tasks'}
          value={String(kpis.pendingTasks)}
          accent={kpis.pendingTasks > 0 ? 'amber' : 'default'}
          icon={<ListChecks className="w-4 h-4 text-[#4CC4E3]" />}
          onClick={() => onNavigate('tasks')}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <KpiCard
          label={lang === 'pt' ? 'Carregado Hoje' : 'Total Recharged Today'}
          value={formatUsdt(kpis.rechargedTodayCents)}
          accent="green"
          icon={<TrendingUp className="w-4 h-4 text-[#2DD48F]" />}
        />
        <KpiCard
          label={lang === 'pt' ? 'Levantado Hoje' : 'Total Withdrawn Today'}
          value={formatUsdt(kpis.withdrawnTodayCents)}
          icon={<Wallet className="w-4 h-4 text-[#4CC4E3]" />}
        />
        <KpiCard
          label={lang === 'pt' ? 'Recompensas Pagas Hoje' : 'Rewards Paid Today'}
          value={formatUsdt(kpis.rewardsTodayCents)}
          accent="green"
          icon={<Award className="w-4 h-4 text-[#2DD48F]" />}
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <section className="xl:col-span-6 bg-[#12151D] border border-[#242A38] rounded-2xl p-5 min-w-0">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm font-bold text-[#F2F4F8]">
                {lang === 'pt' ? 'Carregamentos vs Levantamentos (30 dias)' : 'Recharges vs Withdrawals (30 days)'}
              </h3>
              <p className="text-xs text-[#9AA3B5]">USDT</p>
            </div>
            <div className="flex items-center gap-4 text-xs font-medium text-[#9AA3B5]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#16C47F]" />
                {t(lang, 'recharges')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#22A6C9]" />
                {t(lang, 'withdrawals')}
              </span>
            </div>
          </div>
          <div className="h-64 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={cashflow30} margin={{ top: 6, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#242A38" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#7C869B' }} tickLine={false} axisLine={false} minTickGap={24} />
                <YAxis tick={{ fontSize: 11, fill: '#7C869B' }} tickLine={false} axisLine={false} />
                <Tooltip
                  formatter={(value) => [`USDT ${Number(value ?? 0).toFixed(2)}`, '']}
                  contentStyle={DARK_TOOLTIP_STYLE}
                  itemStyle={{ color: '#F2F4F8' }}
                  labelStyle={{ color: '#9AA3B5', marginBottom: 4 }}
                />
                <Line type="monotone" dataKey="recharges" name={t(lang, 'recharges')} stroke="#16C47F" strokeWidth={2.2} dot={false} />
                <Line type="monotone" dataKey="withdrawals" name={t(lang, 'withdrawals')} stroke="#22A6C9" strokeWidth={2.2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="xl:col-span-3 bg-[#12151D] border border-[#242A38] rounded-2xl p-5 min-w-0">
          <h3 className="text-sm font-bold text-[#F2F4F8]">
            {lang === 'pt' ? 'Novos utilizadores (7 dias)' : 'New users (7 days)'}
          </h3>
          <p className="text-xs text-[#9AA3B5] mb-4">{lang === 'pt' ? 'Registos diários' : 'Daily registrations'}</p>
          <div className="h-64 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={newUsers7} margin={{ top: 6, right: 6, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#242A38" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#7C869B' }} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#7C869B' }} tickLine={false} axisLine={false} />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                  contentStyle={DARK_TOOLTIP_STYLE}
                  itemStyle={{ color: '#F2F4F8' }}
                  labelStyle={{ color: '#9AA3B5', marginBottom: 4 }}
                />
                <Bar dataKey="count" name={t(lang, 'users')} fill="#22A6C9" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="xl:col-span-3 bg-[#12151D] border border-[#242A38] rounded-2xl p-5 min-w-0 flex flex-col">
          <h3 className="text-sm font-bold text-[#F2F4F8]">
            {lang === 'pt' ? 'Utilizadores por Plano' : 'Users by Plan'}
          </h3>
          <p className="text-xs text-[#9AA3B5] mb-2">{lang === 'pt' ? 'Distribuição atual' : 'Current tier split'}</p>
          {usersByPlan.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-xs text-[#9AA3B5] h-64">
              {t(lang, 'noRecords')}
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-between">
              <div className="h-44 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={usersByPlan} dataKey="value" nameKey="name" innerRadius={42} outerRadius={68} paddingAngle={2} stroke="#12151D" strokeWidth={2}>
                      {usersByPlan.map((entry, idx) => (
                        <Cell key={entry.name} fill={PLAN_CHART_COLORS[idx % PLAN_CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={DARK_TOOLTIP_STYLE}
                      itemStyle={{ color: '#F2F4F8' }}
                      labelStyle={{ color: '#9AA3B5' }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs pt-2 border-t border-[#242A38]">
                {usersByPlan.map((entry, idx) => (
                  <div key={entry.name} className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[#F2F4F8] font-semibold">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: PLAN_CHART_COLORS[idx % PLAN_CHART_COLORS.length] }}
                      />
                      {entry.name}
                    </span>
                    <span className="font-mono text-[#9AA3B5] tabular-nums">{entry.value}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#242A38] flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#F2F4F8]">
            {lang === 'pt' ? 'Atividade Recente' : 'Recent Activity Feed'}
          </h3>
          <span className="text-xs text-[#9AA3B5] inline-flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" />
            {recentFeed.length}
          </span>
        </div>
        {recentFeed.length === 0 ? (
          <p className="p-6 text-sm text-[#9AA3B5] text-center">{t(lang, 'noRecords')}</p>
        ) : (
          <div className="divide-y divide-[#242A38]">
            {recentFeed.map((item) => (
              <div key={item.id} className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[#181C27]">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#F2F4F8] truncate">{item.title}</p>
                  <p className="text-xs text-[#9AA3B5] truncate">{item.subtitle}</p>
                </div>
                <div className="flex items-center gap-5 shrink-0">
                  {typeof item.amountCents === 'number' && (
                    <span
                      className={`text-xs font-mono font-bold tabular-nums hidden sm:inline ${
                        item.amountCents > 0 ? 'text-[#2DD48F]' : 'text-[#F2F4F8]'
                      }`}
                    >
                      {formatSignedUsdt(item.amountCents)}
                    </span>
                  )}
                  <StatusLabel status={item.status} lang={lang} variant={item.kind === 'task' ? 'task' : 'default'} />
                  <span className="text-[11px] text-[#9AA3B5] font-mono tabular-nums hidden md:inline">
                    {formatDateTime(item.ts, lang)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.section, item.targetId)}
                    className="text-xs font-semibold text-[#4CC4E3] hover:text-[#7AD7EF] cursor-pointer whitespace-nowrap"
                  >
                    {t(lang, 'view')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function KpiCard({
  label,
  value,
  icon,
  accent = 'default',
  onClick,
}: {
  label: string;
  value: string;
  icon: ReactNode;
  accent?: 'default' | 'green' | 'amber';
  onClick?: () => void;
}) {
  const valCls =
    accent === 'green' ? 'text-[#2DD48F]' : accent === 'amber' ? 'text-[#F0B44C]' : 'text-[#F2F4F8]';
  const inner = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#9AA3B5]">{label}</span>
        {icon}
      </div>
      <p className={`mt-2.5 text-2xl font-display font-bold tracking-tight tabular-nums ${valCls}`}>{value}</p>
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left bg-[#12151D] border border-[#242A38] hover:border-[#22A6C9] rounded-2xl p-4.5 transition-colors cursor-pointer"
      >
        {inner}
      </button>
    );
  }
  return <div className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4.5">{inner}</div>;
}

export function AdminUsersView({
  lang,
  adminUid,
  globalSearch,
  users,
  wallets,
  plans,
  transactions,
  recharges,
  withdrawals,
  submissions,
  invitations,
  focusUserId,
  onClearFocus,
  onOpenSettings,
  onToast,
}: {
  lang: Lang;
  adminUid: string;
  globalSearch: string;
  users: KbUser[];
  wallets: Map<string, KbWallet>;
  plans: KbPlan[];
  transactions: KbTransaction[];
  recharges: KbRechargeRequest[];
  withdrawals: KbWithdrawalRequest[];
  submissions: KbTaskSubmission[];
  invitations: KbInvitation[];
  focusUserId?: string;
  onClearFocus: () => void;
  onOpenSettings: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDateValue, setToDateValue] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'tx' | 'recharges' | 'withdrawals' | 'tasks' | 'invitations' | 'chat'>('tx');

  // Action panels inside modal
  const [actionMode, setActionMode] = useState<null | 'adjust' | 'promote'>(null);
  const [adjustAccount, setAdjustAccount] = useState<'recharge' | 'withdrawable'>('withdrawable');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustPassword, setAdjustPassword] = useState('');
  const [passcodeMissing, setPasscodeMissing] = useState(false);
  const [promotePlan, setPromotePlan] = useState('NONE');
  const [promoteReason, setPromoteReason] = useState('');
  const [confirmBlock, setConfirmBlock] = useState<boolean>(false);
  const [busy, setBusy] = useState(false);

  // Support chat inside detail modal
  const [chatMessages, setChatMessages] = useState<KbSupportMessage[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  const [sendingChat, setSendingChat] = useState(false);

  useEffect(() => {
    if (focusUserId) {
      setSelectedId(focusUserId);
      setDetailTab('tx');
      setActionMode(null);
      onClearFocus();
    }
  }, [focusUserId, onClearFocus]);

  const selectedUser = useMemo(() => users.find((u) => u.uid === selectedId) ?? null, [users, selectedId]);
  const selectedWallet = selectedUser ? wallets.get(selectedUser.uid) : undefined;

  useEffect(() => {
    if (!selectedUser || detailTab !== 'chat') return;
    const q = query(collection(db, 'kb_support_messages'), where('userId', '==', selectedUser.uid), limit(100));
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<KbSupportMessage, 'id'>) }))
          .sort((a, b) => toMillis(a.createdAt) - toMillis(b.createdAt));
        setChatMessages(list);
      },
      () => setChatMessages([])
    );
  }, [selectedUser, detailTab]);

  const filtered = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return users.filter((u) => {
      if (!inDateRange(u.createdAt, fromDate, toDateValue)) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.userCode.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.phone.toLowerCase().includes(q) ||
        u.currentPlan.toLowerCase().includes(q) ||
        u.invitationCode.toLowerCase().includes(q)
      );
    });
  }, [users, search, globalSearch, fromDate, toDateValue]);

  const handleExport = () => {
    exportRowsToCsv(
      `klientboost-users-${todayUtcKey()}.csv`,
      ['ID', 'Name', 'Email', 'Phone', 'Plan', 'Withdrawable USDT', 'Recharge USDT', 'Used VIP USDT', 'Intern 90d USDT', 'Frozen USDT', 'Total Recharge', 'Total Withdrawal', 'Status', 'Created'],
      filtered.map((u) => {
        const w = wallets.get(u.uid);
        return [
          u.userCode,
          u.name,
          u.email,
          u.phone,
          u.currentPlan,
          formatUsdt(w?.balanceCents ?? 0, false),
          formatUsdt(getRechargeCents(w), false),
          formatUsdt(getVipDepositCents(w), false),
          formatUsdt(getInternLockedCents(w), false),
          formatUsdt(w?.frozenCents ?? 0, false),
          formatUsdt(w?.totalRechargeCents ?? 0, false),
          formatUsdt(w?.totalWithdrawalCents ?? 0, false),
          u.status,
          formatDateTime(u.createdAt, lang),
        ];
      })
    );
  };

  const handleToggleStatus = async (reason: string) => {
    if (!selectedUser) return;
    setBusy(true);
    try {
      const next = selectedUser.status === 'active' ? 'blocked' : 'active';
      await toggleUserStatus({
        targetUserId: selectedUser.uid,
        status: next,
        reason,
      });
      setConfirmBlock(false);
      onToast(
        'success',
        next === 'blocked'
          ? lang === 'pt' ? 'Utilizador bloqueado.' : 'User blocked.'
          : lang === 'pt' ? 'Utilizador desbloqueado.' : 'User unblocked.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdjustBalance = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setBusy(true);
    setPasscodeMissing(false);
    try {
      const res = await adjustUserBalance({
        targetUserId: selectedUser.uid,
        amount: adjustAmount.trim(),
        reason: adjustReason.trim(),
        adminPassword: adjustPassword,
        account: adjustAccount,
      });
      const acctLabel =
        adjustAccount === 'recharge'
          ? t(lang, 'rechargeBalanceShort')
          : t(lang, 'withdrawableBalance');
      setAdjustAmount('');
      setAdjustReason('');
      setAdjustPassword('');
      setAdjustAccount('withdrawable');
      setActionMode(null);
      onToast(
        'success',
        lang === 'pt'
          ? `${acctLabel} atualizado para ${formatUsdt(res.balanceCents)}.`
          : `${acctLabel} updated to ${formatUsdt(res.balanceCents)}.`
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PASSCODE_NOT_SET') {
        setPasscodeMissing(true);
      }
      onToast('error', err instanceof Error ? err.message : 'Balance adjustment failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePromotePlan = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setBusy(true);
    try {
      await promoteUserPlan({
        targetUserId: selectedUser.uid,
        toPlan: promotePlan,
        reason: promoteReason.trim() || 'Admin plan promotion',
      });
      setPromoteReason('');
      setActionMode(null);
      onToast(
        'success',
        lang === 'pt'
          ? `Plano atualizado para ${formatPlanLabel(promotePlan, lang)}.`
          : `Plan updated to ${formatPlanLabel(promotePlan, lang)}.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Promotion failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedUser || !chatDraft.trim()) return;
    setSendingChat(true);
    try {
      await addDoc(collection(db, 'kb_support_messages'), {
        userId: selectedUser.uid,
        userCode: selectedUser.userCode,
        userName: selectedUser.name,
        senderRole: 'admin',
        body: chatDraft.trim().slice(0, 1000),
        createdAt: serverTimestamp(),
      });
      setChatDraft('');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not send reply.');
    } finally {
      setSendingChat(false);
    }
  };

  const userTx = useMemo(
    () => (selectedUser ? transactions.filter((x) => x.userId === selectedUser.uid) : []),
    [transactions, selectedUser]
  );
  const userRec = useMemo(
    () => (selectedUser ? recharges.filter((x) => x.userId === selectedUser.uid) : []),
    [recharges, selectedUser]
  );
  const userWdr = useMemo(
    () => (selectedUser ? withdrawals.filter((x) => x.userId === selectedUser.uid) : []),
    [withdrawals, selectedUser]
  );
  const userSub = useMemo(
    () => (selectedUser ? submissions.filter((x) => x.userId === selectedUser.uid) : []),
    [submissions, selectedUser]
  );
  const userInv = useMemo(
    () => (selectedUser ? invitations.filter((x) => x.inviterId === selectedUser.uid) : []),
    [invitations, selectedUser]
  );

  const activePlans = plans.filter((p) => p.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
  const planOptions = Array.from(
    new Set([
      'NONE',
      ...(activePlans.length > 0 ? activePlans.map((p) => p.code) : ['INTERN', 'VIP0', 'VIP1', 'VIP2', 'VIP3', 'VIP4', 'VIP5']),
    ])
  );
  const isSelf = selectedUser?.uid === adminUid;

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
        onExport={handleExport}
        placeholder={lang === 'pt' ? 'Pesquisar nome, ID, telefone, e-mail...' : 'Search name, ID, phone, email...'}
      />

      <div className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#242A38] bg-[#151924] text-[11px] font-semibold uppercase tracking-wide text-[#9AA3B5]">
                <th className="py-3 px-4">{t(lang, 'user')}</th>
                <th className="py-3 px-3">ID</th>
                <th className="py-3 px-3">{t(lang, 'phone')}</th>
                <th className="py-3 px-3">{lang === 'pt' ? 'Plano' : 'Plan'}</th>
                <th className="py-3 px-3 text-right">{lang === 'pt' ? 'Saldo' : 'Balance'}</th>
                <th className="py-3 px-3 text-right">{lang === 'pt' ? 'Carreg. / Lev.' : 'Recharge / Withdraw'}</th>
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
                filtered.map((u) => {
                  const w = wallets.get(u.uid);
                  return (
                    <tr key={u.uid} className="hover:bg-[#181C27]">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5 min-w-[180px]">
                          <UserAvatar avatarKey={u.avatarKey} name={u.name} size="sm" />
                          <div className="min-w-0">
                            <p className="font-semibold text-[#F2F4F8] truncate">{u.name}</p>
                            <p className="text-xs text-[#9AA3B5] truncate">{u.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-[#F2F4F8] whitespace-nowrap">{u.userCode}</td>
                      <td className="py-3 px-3 font-mono text-xs text-[#9AA3B5] whitespace-nowrap">{u.phone}</td>
                      <td className="py-3 px-3 text-xs font-bold text-[#4CC4E3] whitespace-nowrap">{formatPlanLabel(u.currentPlan, lang)}</td>
                      <td className="py-3 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap space-y-0.5">
                        <span className="block font-bold text-[#2DD48F]">
                          {lang === 'pt' ? 'Saque' : 'Withd.'}: {formatUsdt(w?.balanceCents ?? 0, false)}
                        </span>
                        <span className="block font-bold text-[#4CC4E3]">
                          {lang === 'pt' ? 'VIP retido' : 'VIP locked'}: {formatUsdt(getLockedVipBalanceCents(w), false)}
                        </span>
                        {getRechargeCents(w) > 0 && (
                          <span className="block text-[10px] font-medium text-[#9AA3B5]">
                            {lang === 'pt' ? 'Legado' : 'Legacy'}: {formatUsdt(getRechargeCents(w), false)}
                          </span>
                        )}
                        {getInternLockedCents(w) > 0 && (
                          <span className="block text-[10px] font-medium text-[#F0B44C]">
                            Intern 90d: {formatUsdt(getInternLockedCents(w), false)}
                          </span>
                        )}
                        {(w?.frozenCents ?? 0) > 0 && (
                          <span className="block text-[10px] font-medium text-[#F0B44C]">
                            {t(lang, 'frozenBalance')}: {formatUsdt(w?.frozenCents ?? 0, false)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-[#9AA3B5] tabular-nums whitespace-nowrap">
                        {formatUsdt(w?.totalRechargeCents ?? 0, false)} / {formatUsdt(w?.totalWithdrawalCents ?? 0, false)}
                      </td>
                      <td className="py-3 px-3">
                        <StatusLabel status={u.status} lang={lang} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedId(u.uid);
                            setDetailTab('tx');
                            setActionMode(null);
                            setPromotePlan(planOptions.includes(u.currentPlan) ? u.currentPlan : planOptions[0]);
                          }}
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

      <Modal
        open={Boolean(selectedUser)}
        onClose={() => {
          setSelectedId(null);
          setActionMode(null);
          setPasscodeMissing(false);
        }}
        title={selectedUser ? `${selectedUser.name} · ${selectedUser.userCode}` : ''}
        maxWidth="max-w-4xl"
      >
        {selectedUser && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#242A38]">
              <div className="flex items-center gap-3.5">
                <UserAvatar avatarKey={selectedUser.avatarKey} name={selectedUser.name} size="lg" />
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h3 className="text-base font-bold text-[#F2F4F8]">{selectedUser.name}</h3>
                    <span className="font-mono text-xs font-semibold text-[#4CC4E3]">{selectedUser.userCode}</span>
                    <StatusLabel status={selectedUser.status} lang={lang} />
                  </div>
                  <p className="text-xs text-[#9AA3B5] mt-0.5">
                    {selectedUser.email} · {selectedUser.phone}
                  </p>
                  <p className="text-[11px] text-[#9AA3B5] mt-0.5">
                    {lang === 'pt' ? 'Plano' : 'Plan'}: <strong className="text-[#F2F4F8]">{formatPlanLabel(selectedUser.currentPlan, lang)}</strong> ·{' '}
                    {lang === 'pt' ? 'Convite' : 'Invite'}: <span className="font-mono">{selectedUser.invitationCode}</span> ·{' '}
                    {lang === 'pt' ? 'Tarefas aprovadas' : 'Approved tasks'}: <strong className="tabular-nums">{selectedUser.completedTasksCount}</strong> ·{' '}
                    {formatDateShort(selectedUser.createdAt, lang)}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActionMode(actionMode === 'adjust' ? null : 'adjust');
                    setPasscodeMissing(false);
                  }}
                  className="h-9 px-3 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  {lang === 'pt' ? 'Ajustar Saldo' : 'Adjust Balance'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPromotePlan(planOptions.includes(selectedUser.currentPlan) ? selectedUser.currentPlan : planOptions[0]);
                    setActionMode(actionMode === 'promote' ? null : 'promote');
                  }}
                  className="h-9 px-3 rounded-xl bg-[#181C27] hover:bg-[#242A38] text-[#F2F4F8] text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  {lang === 'pt' ? 'Promover Plano' : 'Promote Plan'}
                </button>
                <button
                  type="button"
                  disabled={isSelf}
                  onClick={() => setConfirmBlock(true)}
                  className={`h-9 px-3 rounded-xl text-xs font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap ${
                    selectedUser.status === 'active'
                      ? 'bg-[#DC3535] hover:bg-[#B92828] text-white'
                      : 'bg-[#16C47F] hover:bg-[#12A86C] text-[#051610]'
                  }`}
                >
                  {selectedUser.status === 'active'
                    ? lang === 'pt' ? 'Bloquear' : 'Block'
                    : lang === 'pt' ? 'Desbloquear' : 'Unblock'}
                </button>
              </div>
            </div>

            {isSelf && (
              <p className="text-xs text-[#F0B44C] bg-[#E5A031]/12 px-3.5 py-2.5 rounded-xl flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                {lang === 'pt'
                  ? 'Esta é a sua própria conta. Não pode bloquear a própria conta; ajustes de saldo requerem senha/código e ficam registados nos logs.'
                  : 'This is your own account. You cannot block yourself; balance adjustments require your password/passcode and are logged.'}
              </p>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#151924] border border-[#242A38] rounded-xl p-3.5">
              <div>
                <p className="text-[11px] text-[#9AA3B5]">{t(lang, 'withdrawableBalance')}</p>
                <p className="font-mono text-sm font-bold text-[#2DD48F] tabular-nums">{formatUsdt(selectedWallet?.balanceCents ?? 0)}</p>
              </div>
              <div>
                <p className="text-[11px] text-[#9AA3B5]">{t(lang, 'rechargeBalanceShort')}</p>
                <p className="font-mono text-sm font-bold text-[#4CC4E3] tabular-nums">{formatUsdt(getLockedVipBalanceCents(selectedWallet))}</p>
                {getRechargeCents(selectedWallet) > 0 && (
                  <p className="text-[10px] font-mono text-[#9AA3B5] tabular-nums">
                    {lang === 'pt' ? 'Legado' : 'Legacy'}: {formatUsdt(getRechargeCents(selectedWallet))}
                  </p>
                )}
              </div>
              <div>
                <p className="text-[11px] text-[#9AA3B5]">{lang === 'pt' ? 'Depósito VIP ativo' : 'Active VIP deposit'}</p>
                <p className="font-mono text-sm font-bold text-[#F2F4F8] tabular-nums">{formatUsdt(getVipDepositCents(selectedWallet))}</p>
              </div>
              <div>
                <p className="text-[11px] text-[#9AA3B5]">{t(lang, 'internLocked')}</p>
                <p className="font-mono text-sm font-bold text-[#F0B44C] tabular-nums">{formatUsdt(getInternLockedCents(selectedWallet))}</p>
              </div>
              <div>
                <p className="text-[11px] text-[#9AA3B5]">{t(lang, 'frozenBalance')}</p>
                <p className="font-mono text-sm font-bold text-[#F0B44C] tabular-nums">{formatUsdt(selectedWallet?.frozenCents ?? 0)}</p>
              </div>
              <div>
                <p className="text-[11px] text-[#9AA3B5]">{t(lang, 'totalIncome')}</p>
                <p className="font-mono text-sm font-bold text-[#F2F4F8] tabular-nums">{formatUsdt(selectedWallet?.totalIncomeCents ?? 0)}</p>
              </div>
              <div>
                <p className="text-[11px] text-[#9AA3B5]">{t(lang, 'totalRecharge')}</p>
                <p className="font-mono text-sm font-bold text-[#F2F4F8] tabular-nums">{formatUsdt(selectedWallet?.totalRechargeCents ?? 0)}</p>
              </div>
              <div>
                <p className="text-[11px] text-[#9AA3B5]">{t(lang, 'totalWithdrawal')}</p>
                <p className="font-mono text-sm font-bold text-[#F2F4F8] tabular-nums">{formatUsdt(selectedWallet?.totalWithdrawalCents ?? 0)}</p>
              </div>
            </div>

            {actionMode === 'adjust' && (
              <form onSubmit={(e) => void handleAdjustBalance(e)} className="bg-[#151924] border border-[#22A6C9]/40 rounded-xl p-4 space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wide text-[#F2F4F8]">
                  {lang === 'pt' ? 'Ajustar Saldo (USDT +/-)' : 'Adjust Balance (USDT +/-)'}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="space-y-1">
                    <span className="text-xs font-semibold text-[#F2F4F8]">{lang === 'pt' ? 'Conta' : 'Account'}</span>
                    <select
                      value={adjustAccount}
                      onChange={(e) => setAdjustAccount(e.target.value === 'recharge' ? 'recharge' : 'withdrawable')}
                      className="w-full h-10 px-3 rounded-xl bg-[#12151D] border border-[#242A38] text-xs font-semibold text-[#F2F4F8] outline-none focus:border-[#22A6C9]"
                    >
                      <option value="withdrawable">{t(lang, 'withdrawableBalance')}</option>
                      <option value="recharge">
                        {lang === 'pt' ? 'Crédito Recarga VIP (legado)' : 'VIP Recharge Credit (legacy)'}
                      </option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-semibold text-[#F2F4F8]">{t(lang, 'amount')} (+/-)</span>
                    <input
                      type="text"
                      required
                      value={adjustAmount}
                      onChange={(e) => setAdjustAmount(e.target.value)}
                      placeholder="10.00 or -5.50"
                      className="w-full h-10 px-3 rounded-xl bg-[#12151D] border border-[#242A38] text-sm font-mono outline-none focus:border-[#22A6C9]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-semibold text-[#F2F4F8]">{t(lang, 'reason')} *</span>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={adjustReason}
                      onChange={(e) => setAdjustReason(e.target.value)}
                      placeholder={lang === 'pt' ? 'Motivo obrigatório' : 'Mandatory reason'}
                      className="w-full h-10 px-3 rounded-xl bg-[#12151D] border border-[#242A38] text-sm outline-none focus:border-[#22A6C9]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-semibold text-[#F2F4F8]">
                      {lang === 'pt' ? 'Senha / Código Admin' : 'Admin Password / Passcode'} *
                    </span>
                    <input
                      type="password"
                      required
                      value={adjustPassword}
                      onChange={(e) => setAdjustPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full h-10 px-3 rounded-xl bg-[#12151D] border border-[#242A38] text-sm outline-none focus:border-[#22A6C9]"
                    />
                  </label>
                </div>
                {passcodeMissing && (
                  <div className="flex items-center justify-between gap-3 bg-[#E5A031]/12 text-[#F0B44C] px-3 py-2 rounded-lg text-xs">
                    <span>
                      {lang === 'pt'
                        ? 'Defina o seu Código de Ação Admin nas Definições para confirmar ajustes.'
                        : 'Set your Admin Action Passcode in Settings to confirm balance adjustments.'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(null);
                        onOpenSettings();
                      }}
                      className="font-bold underline whitespace-nowrap cursor-pointer"
                    >
                      {t(lang, 'settings')}
                    </button>
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setActionMode(null)} className="h-9 px-3.5 rounded-lg bg-[#12151D] border border-[#242A38] text-xs font-semibold cursor-pointer">
                    {t(lang, 'cancel')}
                  </button>
                  <button type="submit" disabled={busy} className="h-9 px-4 rounded-lg bg-[#DC3535] hover:bg-[#B92828] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                    {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {t(lang, 'confirm')}
                  </button>
                </div>
              </form>
            )}

            {actionMode === 'promote' && (
              <form onSubmit={(e) => void handlePromotePlan(e)} className="bg-[#151924] border border-[#22A6C9]/40 rounded-xl p-4 space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wide text-[#F2F4F8]">
                  {lang === 'pt' ? 'Promover Plano' : 'Promote Plan'}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-xs font-semibold text-[#F2F4F8]">{lang === 'pt' ? 'Novo Plano' : 'Target Plan'}</span>
                    <select
                      value={promotePlan}
                      onChange={(e) => setPromotePlan(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl bg-[#12151D] border border-[#242A38] text-sm font-semibold outline-none focus:border-[#22A6C9]"
                    >
                      {planOptions.map((code) => (
                        <option key={code} value={code}>
                          {formatPlanLabel(code, lang)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-semibold text-[#F2F4F8]">{t(lang, 'reason')}</span>
                    <input
                      type="text"
                      value={promoteReason}
                      onChange={(e) => setPromoteReason(e.target.value)}
                      placeholder={lang === 'pt' ? 'Motivo da promoção' : 'Promotion reason'}
                      className="w-full h-10 px-3 rounded-xl bg-[#12151D] border border-[#242A38] text-sm outline-none focus:border-[#22A6C9]"
                    />
                  </label>
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setActionMode(null)} className="h-9 px-3.5 rounded-lg bg-[#12151D] border border-[#242A38] text-xs font-semibold cursor-pointer">
                    {t(lang, 'cancel')}
                  </button>
                  <button type="submit" disabled={busy} className="h-9 px-4 rounded-lg bg-[#16C47F] hover:bg-[#12A86C] text-[#051610] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                    {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {t(lang, 'save')}
                  </button>
                </div>
              </form>
            )}

            <div className="flex items-center gap-1 border-b border-[#242A38] overflow-x-auto">
              {(
                [
                  ['tx', lang === 'pt' ? 'Transações' : 'Transactions', userTx.length],
                  ['recharges', t(lang, 'recharges'), userRec.length],
                  ['withdrawals', t(lang, 'withdrawals'), userWdr.length],
                  ['tasks', t(lang, 'navTasks'), userSub.length],
                  ['invitations', t(lang, 'invitations'), userInv.length],
                  ['chat', lang === 'pt' ? 'Suporte' : 'Support Chat', null],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDetailTab(key)}
                  className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                    detailTab === key
                      ? 'border-[#22A6C9] text-[#4CC4E3]'
                      : 'border-transparent text-[#9AA3B5] hover:text-[#F2F4F8]'
                  }`}
                >
                  {label}
                  {count !== null ? ` (${count})` : ''}
                </button>
              ))}
            </div>

            {detailTab === 'tx' && (
              <MiniList
                empty={t(lang, 'noRecords')}
                rows={userTx.slice(0, 30).map((tx) => {
                  const base =
                    tx.type === 'vip_activation'
                      ? lang === 'pt' ? 'Ativação VIP' : 'VIP Activation'
                      : tx.type === 'balance_transfer'
                      ? lang === 'pt' ? 'Transferência para VIP' : 'VIP Balance Transfer'
                      : tx.type === 'intern_unlock'
                      ? lang === 'pt' ? 'Liberação VIP Interno' : 'Intern VIP Release'
                      : tx.type.replace(/_/g, ' ');
                  const acct =
                    tx.account === 'recharge'
                      ? lang === 'pt' ? ' · Recarga' : ' · Recharge'
                      : tx.account === 'withdrawable'
                      ? lang === 'pt' ? ' · Saque' : ' · Withdrawable'
                      : tx.account === 'intern_locked'
                      ? ' · Intern 90d'
                      : '';
                  return {
                    id: tx.id,
                    left: `${base}${acct}`,
                    sub: tx.reason,
                    right: formatSignedUsdt(tx.amountCents),
                    rightCls: tx.amountCents > 0 ? 'text-[#2DD48F]' : 'text-[#F2F4F8]',
                    meta: `${formatDateTime(tx.createdAt, lang)} · ${formatUsdt(tx.balanceBeforeCents, false)} → ${formatUsdt(tx.balanceAfterCents, false)}`,
                  };
                })}
              />
            )}
            {detailTab === 'recharges' && (
              <MiniList
                empty={t(lang, 'noRecords')}
                rows={userRec.map((r) => ({
                  id: r.id,
                  left: `${formatUsdt(r.amountCents)} · ${r.method}`,
                  sub: `ID: ${truncateMiddle(r.txHash, 12, 8)}`,
                  right: <StatusLabel status={r.status} lang={lang} />,
                  meta: formatDateTime(r.createdAt, lang),
                }))}
              />
            )}
            {detailTab === 'withdrawals' && (
              <MiniList
                empty={t(lang, 'noRecords')}
                rows={userWdr.map((w) => ({
                  id: w.id,
                  left: `${formatUsdt(w.amountCents)} (${t(lang, 'finalAmount')}: ${formatUsdt(w.finalAmountCents, false)})`,
                  sub: `${w.method} · ${maskAddress(w.withdrawalAddress)}`,
                  right: <StatusLabel status={w.status} lang={lang} />,
                  meta: formatDateTime(w.createdAt, lang),
                }))}
              />
            )}
            {detailTab === 'tasks' && (
              <MiniList
                empty={t(lang, 'noRecords')}
                rows={userSub.map((s) => ({
                  id: s.id,
                  left: s.taskTitle,
                  sub: `${s.network} · ${formatUsdt(s.rewardCents)}${typeof s.rating === 'number' && s.rating >= 1 ? ` · ${s.rating}★` : ''}${s.isInternReward ? ' · Intern 90d' : ''} · ${s.elapsedSeconds}s`,
                  right: <StatusLabel status={s.status} lang={lang} variant="task" />,
                  meta: formatDateTime(s.createdAt, lang),
                }))}
              />
            )}
            {detailTab === 'invitations' && (
              <MiniList
                empty={t(lang, 'noRecords')}
                rows={userInv.map((inv) => ({
                  id: inv.id,
                  left: `${inv.invitedDisplayName} (${inv.invitedUserCode})`,
                  sub: `${formatPlanLabel(inv.invitedPlan, lang)} · ${t(lang, 'rechargeAmount')}: ${formatUsdt(inv.totalRechargeCents)}`,
                  right: <StatusLabel status={inv.rewardStatus} lang={lang} />,
                  meta: formatDateTime(inv.createdAt, lang),
                }))}
              />
            )}
            {detailTab === 'chat' && (
              <div className="space-y-3">
                <div className="h-56 overflow-y-auto bg-[#151924] border border-[#242A38] rounded-xl p-3 space-y-2.5">
                  {chatMessages.length === 0 ? (
                    <p className="text-xs text-[#9AA3B5] text-center py-8">{t(lang, 'noRecords')}</p>
                  ) : (
                    chatMessages.map((m) => (
                      <div key={m.id} className={`flex flex-col ${m.senderRole === 'admin' ? 'items-end' : 'items-start'}`}>
                        <div
                          className={`max-w-[80%] px-3.5 py-2 rounded-xl text-xs leading-relaxed ${
                            m.senderRole === 'admin'
                              ? 'bg-[#23293A] border border-[#323A4D] text-[#F2F4F8]'
                              : 'bg-[#12151D] border border-[#242A38] text-[#F2F4F8]'
                          }`}
                        >
                          {m.body}
                        </div>
                        <span className="text-[10px] text-[#9AA3B5] mt-0.5">{formatDateTime(m.createdAt, lang)}</span>
                      </div>
                    ))
                  )}
                </div>
                <form onSubmit={(e) => void handleSendChat(e)} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={chatDraft}
                    onChange={(e) => setChatDraft(e.target.value)}
                    maxLength={1000}
                    placeholder={lang === 'pt' ? 'Responder ao utilizador...' : 'Reply to user...'}
                    className="flex-1 h-10 px-3.5 rounded-xl bg-[#181C27] text-sm outline-none focus:bg-[#12151D] border border-[#242A38] focus:border-[#22A6C9]"
                  />
                  <button
                    type="submit"
                    disabled={sendingChat || !chatDraft.trim()}
                    className="h-10 px-4 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {lang === 'pt' ? 'Enviar' : 'Send'}
                  </button>
                </form>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={confirmBlock && Boolean(selectedUser)}
        title={
          selectedUser?.status === 'active'
            ? lang === 'pt' ? 'Bloquear utilizador?' : 'Block user account?'
            : lang === 'pt' ? 'Desbloquear utilizador?' : 'Unblock user account?'
        }
        message={
          selectedUser
            ? `${selectedUser.name} (${selectedUser.userCode}) — ${
                selectedUser.status === 'active'
                  ? lang === 'pt'
                    ? 'O utilizador ficará impedido de submeter tarefas, carregamentos ou levantamentos.'
                    : 'The user will be prevented from submitting tasks, recharges, or withdrawals.'
                  : lang === 'pt'
                  ? 'A conta voltará a ficar ativa.'
                  : 'The account will be restored to active status.'
              }`
            : ''
        }
        confirmLabel={
          selectedUser?.status === 'active'
            ? lang === 'pt' ? 'Bloquear' : 'Block'
            : lang === 'pt' ? 'Desbloquear' : 'Unblock'
        }
        cancelLabel={t(lang, 'cancel')}
        tone={selectedUser?.status === 'active' ? 'red' : 'green'}
        requireReason
        reasonLabel={t(lang, 'reason')}
        loading={busy}
        onCancel={() => setConfirmBlock(false)}
        onConfirm={(reason) => void handleToggleStatus(reason)}
      />
    </div>
  );
}

function MiniList({
  rows,
  empty,
}: {
  rows: { id: string; left: string; sub: string; right: ReactNode; rightCls?: string; meta: string }[];
  empty: string;
}) {
  if (rows.length === 0) return <p className="text-xs text-[#9AA3B5] text-center py-8">{empty}</p>;
  return (
    <div className="max-h-64 overflow-y-auto divide-y divide-[#242A38] border border-[#242A38] rounded-xl">
      {rows.map((r) => (
        <div key={r.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#F2F4F8] capitalize truncate">{r.left}</p>
            <p className="text-[11px] text-[#9AA3B5] truncate">{r.sub}</p>
          </div>
          <div className="text-right shrink-0">
            <div className={`text-xs font-mono font-bold tabular-nums ${r.rightCls ?? ''}`}>{r.right}</div>
            <p className="text-[10px] text-[#9AA3B5] font-mono tabular-nums">{r.meta}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
