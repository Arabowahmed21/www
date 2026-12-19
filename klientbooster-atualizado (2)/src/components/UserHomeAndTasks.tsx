import { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Award,
  BarChart3,
  BookOpen,
  ChevronRight,
  ExternalLink,
  FileText,
  Gift,
  ListChecks,
  Loader2,
  Lock,
  Play,
  Star,
  Users,
  CheckCircle2,
} from 'lucide-react';
import type { UploadedProof } from '../lib/api';
import { ASSET_AI_ROBOT, ASSET_HOME_BANNER } from '../lib/assets';
import {
  formatPlanLabel,
  hasInternExpired,
  internDaysRemaining,
  isInternPlanActive,
} from '../lib/defaultCatalog';
import { openTaskLink, submitTaskProof } from '../lib/firestoreActions';
import {
  formatDateTime,
  formatUsdt,
  getInternLockedCents,
  getLockedVipBalanceCents,
  getRechargeCents,
  isSafeHttpsUrl,
  todayUtcKey,
} from '../lib/format';
import { t } from '../lib/i18n';
import type {
  KbPlan,
  KbSettings,
  KbTask,
  KbTaskOpen,
  KbTaskSubmission,
  KbUser,
  KbWallet,
  Lang,
  SocialNetwork,
  UserRoute,
} from '../types/klientboost';
import { ProofUploader, SocialIcon, StatusLabel } from './SharedUi';

function VipLockCard({
  lang,
  isInternExpired = false,
  onNavigate,
}: {
  lang: Lang;
  isInternExpired?: boolean;
  onNavigate: (route: UserRoute) => void;
}) {
  const steps = isInternExpired
    ? lang === 'pt'
      ? [
          'O seu período de 90 dias do VIP Interno terminou.',
          'Aceda à Carteira para liberar o saldo acumulado do VIP Interno para saque.',
          'Carregue a sua carteira e ative VIP0–VIP5 para continuar com tarefas diárias.',
        ]
      : [
          'Your 90-day Intern VIP period has ended.',
          'Open Wallet to release your accumulated Intern VIP earnings for withdrawal.',
          'Top up your wallet and activate VIP0–VIP5 to keep completing daily tasks.',
        ]
    : lang === 'pt'
    ? [
        'Ative gratuitamente o VIP Interno (90 dias · 1 tarefa/dia · USDT 0.10) OU carregue a sua carteira.',
        'Os pacotes VIP nunca são ativados automaticamente — escolha e ative manualmente em Planos.',
        'Abra os links diários, envie o comprovativo e avalie com 1–5 estrelas para auditoria.',
      ]
    : [
        'Activate the free Intern VIP (90 days · 1 task/day · USDT 0.10) OR top up your wallet.',
        'VIP packages never activate automatically — choose and activate manually in Plans.',
        'Open daily links, upload proof, and submit a 1–5 star rating for audit approval.',
      ];

  return (
    <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-5 sm:p-6 space-y-4">
      <div className="flex items-start gap-3.5">
        <span className="w-11 h-11 rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] flex items-center justify-center shrink-0">
          <Lock className="w-5 h-5" />
        </span>
        <div className="space-y-1">
          <h2 className="text-base font-bold text-[#F2F4F8]">
            {isInternExpired
              ? t(lang, 'internExpired')
              : lang === 'pt'
              ? 'Ative um plano para desbloquear as tarefas'
              : 'Activate a plan to unlock daily tasks'}
          </h2>
          <p className="text-xs sm:text-sm text-[#9AA3B5] leading-relaxed">
            {isInternExpired
              ? lang === 'pt'
                ? 'Libere os seus ganhos do VIP Interno na Carteira ou ative um pacote VIP0–VIP5 em Planos.'
                : 'Release your Intern VIP earnings in Wallet or activate a VIP0–VIP5 package in Plans.'
              : lang === 'pt'
              ? 'As tarefas diárias ficam disponíveis após ativar manualmente o VIP Interno (gratuito, 90 dias) ou um pacote VIP0–VIP5.'
              : 'Daily tasks unlock after manually activating Intern VIP (free, 90 days) or a VIP0–VIP5 package.'}
          </p>
        </div>
      </div>

      <ol className="space-y-2.5">
        {steps.map((text, idx) => (
          <li key={idx} className="flex items-start gap-3 text-xs sm:text-sm text-[#F2F4F8]">
            <span className="w-6 h-6 rounded-lg bg-[#181C27] text-[#4CC4E3] font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              {idx + 1}
            </span>
            <span className="leading-snug">{text}</span>
          </li>
        ))}
      </ol>

      <div className="grid grid-cols-2 gap-2.5 pt-1">
        <button
          type="button"
          onClick={() => onNavigate({ page: 'plans' })}
          className="min-h-[44px] px-4 rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-xs sm:text-sm font-bold cursor-pointer"
        >
          {lang === 'pt' ? 'Abrir Planos e Ativar' : 'Open Plans & Activate'}
        </button>
        <button
          type="button"
          onClick={() => onNavigate(isInternExpired ? { page: 'wallet' } : { page: 'recharge' })}
          className="min-h-[44px] px-4 rounded-xl bg-[#22A6C9]/12 hover:bg-[#22A6C9]/20 text-[#4CC4E3] text-xs sm:text-sm font-bold cursor-pointer"
        >
          {isInternExpired ? t(lang, 'wallet') : t(lang, 'topUp')}
        </button>
      </div>
    </section>
  );
}

export function UserHomeView({
  lang,
  user,
  wallet,
  settings: _settings,
  activePlan,
  hasActiveTaskPlan,
  dailyTasks,
  todaySubs,
  todayCount,
  limitCount,
  onNavigate,
}: {
  lang: Lang;
  user: KbUser;
  wallet: KbWallet;
  settings: KbSettings;
  activePlan: KbPlan | null;
  hasActiveTaskPlan: boolean;
  dailyTasks: KbTask[];
  todaySubs: KbTaskSubmission[];
  todayCount: number;
  limitCount: number;
  onNavigate: (route: UserRoute) => void;
}) {
  const [bannerErr, setBannerErr] = useState(false);
  const [robotErr, setRobotErr] = useState(false);
  const limit = limitCount;
  const pct = limit > 0 ? Math.min(100, Math.round((todayCount / limit) * 100)) : 0;
  const internActive = isInternPlanActive(user);
  const internExpired = user.currentPlan === 'INTERN' && hasInternExpired(user);
  const internReadyToUnlock = hasInternExpired(user);
  const rechargeCents = getRechargeCents(wallet);
  const lockedVipCents = getLockedVipBalanceCents(wallet);
  const lockedCents = getInternLockedCents(wallet);
  const capReached = limit > 0 && todayCount >= limit;

  const menu1 = [
    { key: 'topUp', label: t(lang, 'topUp'), icon: ArrowDownToLine, to: { page: 'recharge' } as UserRoute },
    { key: 'withdrawal', label: t(lang, 'withdrawal'), icon: ArrowUpFromLine, to: { page: 'withdraw' } as UserRoute },
    { key: 'invitation', label: t(lang, 'invitation'), icon: Users, to: { page: 'invitation' } as UserRoute },
    { key: 'tutorial', label: t(lang, 'tutorial'), icon: BookOpen, to: { page: 'info', topic: 'tutorial' } as UserRoute },
  ];

  const menu2 = [
    { key: 'community', label: t(lang, 'community'), icon: Users, to: { page: 'info', topic: 'community' } as UserRoute },
    { key: 'luckyBox', label: t(lang, 'luckyBox'), icon: Gift, to: { page: 'lucky_box' } as UserRoute },
    { key: 'cpv', label: t(lang, 'cpv'), icon: BarChart3, to: { page: 'info', topic: 'cpv' } as UserRoute },
    { key: 'whitePaper', label: t(lang, 'whitePaper'), icon: FileText, to: { page: 'info', topic: 'whitepaper' } as UserRoute },
  ];

  const networks: Array<{ id: SocialNetwork; name: string; count: number }> = [
    { id: 'tiktok', name: 'TikTok', count: dailyTasks.filter((tk) => tk.network === 'tiktok').length },
    { id: 'facebook', name: 'Facebook', count: dailyTasks.filter((tk) => tk.network === 'facebook').length },
    { id: 'youtube', name: 'YouTube', count: dailyTasks.filter((tk) => tk.network === 'youtube').length },
    { id: 'instagram', name: 'Instagram', count: dailyTasks.filter((tk) => tk.network === 'instagram').length },
  ];

  const rewardForTask = (task: KbTask) => activePlan?.rewardPerTaskCents ?? task.rewardCents;

  return (
    <div className="space-y-5">
      {/* Dark Editorial Welcome Banner */}
      <section className="relative rounded-2xl overflow-hidden bg-[#12151D] border border-[#242A38] text-[#F2F4F8] min-h-[144px] sm:min-h-[164px] p-5 sm:p-7 flex flex-col justify-between">
        {!bannerErr && (
          <img
            src={ASSET_HOME_BANNER}
            alt="KlientBoost banner"
            referrerPolicy="no-referrer"
            onError={() => setBannerErr(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-22 mix-blend-luminosity"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B0D12]/95 via-[#111622]/88 to-[#1A2135]/72" />
        <div className="relative z-10 max-w-md space-y-1.5">
          <p className="text-xs font-medium text-[#9AA3B5]">
            {user.name} · <span className="font-mono tabular-nums text-[#F2F4F8]">{user.userCode}</span> · {formatPlanLabel(user.currentPlan, lang)}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight leading-tight text-[#F2F4F8]">
            {t(lang, 'welcomeBanner')}
          </h1>
          <p className="text-xs sm:text-sm text-[#9AA3B5] leading-snug">
            {t(lang, 'dailyTasksDesc')}
          </p>
        </div>
      </section>

      {/* Prominent Dual Account Balance Card */}
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="grid grid-cols-2 divide-x divide-[#242A38]">
          <button
            type="button"
            onClick={() => onNavigate({ page: 'wallet' })}
            className="hover:bg-[#181C27] p-3.5 text-left transition-colors cursor-pointer min-w-0"
          >
            <p className="text-[11px] font-medium text-[#9AA3B5] leading-tight">
              {t(lang, 'withdrawableBalance')}
            </p>
            <p className="font-mono text-base sm:text-lg font-semibold text-[#2DD48F] tabular-nums mt-1.5 truncate">
              {formatUsdt(wallet.balanceCents)}
            </p>
            {wallet.frozenCents > 0 && (
              <p className="text-[10px] font-mono text-[#F0B44C] tabular-nums mt-0.5 truncate">
                {t(lang, 'frozenBalance')}: {formatUsdt(wallet.frozenCents)}
              </p>
            )}
          </button>

          <button
            type="button"
            onClick={() => onNavigate({ page: 'wallet' })}
            className="hover:bg-[#181C27] p-3.5 text-left transition-colors cursor-pointer min-w-0"
          >
            <p className="text-[11px] font-medium text-[#9AA3B5] leading-tight">
              {t(lang, 'rechargeBalanceShort')}
            </p>
            <p className="font-mono text-base sm:text-lg font-semibold text-[#4CC4E3] tabular-nums mt-1.5 truncate">
              {formatUsdt(lockedVipCents)}
            </p>
            <p className="text-[10px] font-mono text-[#7C869B] tabular-nums mt-0.5 truncate">
              {rechargeCents > 0
                ? `${lang === 'pt' ? 'Crédito legado' : 'Legacy credit'}: ${formatUsdt(rechargeCents)}`
                : t(lang, 'usedForVip')}
            </p>
          </button>
        </div>

        {lockedCents > 0 && (
          <button
            type="button"
            onClick={() => onNavigate({ page: 'wallet' })}
            className={`w-full border-t border-[#242A38] px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold cursor-pointer transition-colors ${
              internReadyToUnlock
                ? 'bg-[#16C47F]/10 hover:bg-[#16C47F]/16 text-[#2DD48F]'
                : 'bg-[#181C27]/80 hover:bg-[#1F2533] text-[#C5CDDC]'
            }`}
          >
            <span className="truncate">
              {t(lang, 'internLocked')}: <strong className="font-mono tabular-nums">{formatUsdt(lockedCents)}</strong>
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 font-bold">
              {internReadyToUnlock
                ? t(lang, 'unlockIntern')
                : `${internDaysRemaining(user)}${lang === 'pt' ? 'd restantes' : 'd left'}`}
              <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </button>
        )}
      </section>

      {/* Menu 1 & Menu 2 */}
      <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4 space-y-4">
        <div className="grid grid-cols-4 gap-2">
          {menu1.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.to)}
                className="flex flex-col items-center gap-1.5 py-2 px-1 rounded-xl hover:bg-[#1F2533] transition-colors cursor-pointer min-h-[68px]"
              >
                <span className="w-10 h-10 rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </span>
                <span className="text-xs font-semibold text-[#F2F4F8] text-center leading-tight">{item.label}</span>
              </button>
            );
          })}
        </div>
        <div className="h-px bg-[#242A38]" />
        <div className="grid grid-cols-4 gap-2">
          {menu2.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.to)}
                className="flex flex-col items-center gap-1.5 py-2 px-1 rounded-xl hover:bg-[#1F2533] transition-colors cursor-pointer min-h-[68px]"
              >
                <span className="w-10 h-10 rounded-xl bg-[#181C27] text-[#4CC4E3] flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </span>
                <span className="text-xs font-medium text-[#F2F4F8] text-center leading-tight">{item.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Feature Cards: AI Robot & Position */}
      <section className="grid grid-cols-2 gap-3.5">
        <button
          type="button"
          onClick={() => onNavigate({ page: 'ai_robot' })}
          className="bg-[#12151D] border border-[#242A38] hover:border-[#22A6C9] rounded-2xl p-4 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer"
        >
          <div className="min-w-0 space-y-1">
            <h2 className="text-sm sm:text-base font-bold text-[#F2F4F8] leading-tight">{t(lang, 'aiRobot')}</h2>
            <p className="text-xs text-[#9AA3B5] line-clamp-2">{t(lang, 'aiRobotSub')}</p>
          </div>
          {!robotErr ? (
            <img
              src={ASSET_AI_ROBOT}
              alt="Intelligent planner module"
              referrerPolicy="no-referrer"
              onError={() => setRobotErr(true)}
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl object-cover shrink-0 bg-[#181C27]"
            />
          ) : (
            <span className="w-12 h-12 rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] flex items-center justify-center shrink-0">
              <BarChart3 className="w-6 h-6" />
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onNavigate({ page: 'plans' })}
          className="bg-[#12151D] border border-[#242A38] hover:border-[#22A6C9] rounded-2xl p-4 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer"
        >
          <div className="min-w-0 space-y-1">
            <h2 className="text-sm sm:text-base font-bold text-[#F2F4F8] leading-tight">{t(lang, 'position')}</h2>
            <p className="text-xs text-[#9AA3B5] line-clamp-2">
              {formatPlanLabel(user.currentPlan, lang)} · {t(lang, 'positionSub')}
            </p>
          </div>
          <span className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-[#181C27] border border-[#242A38] text-[#4CC4E3] flex items-center justify-center shrink-0">
            <Award className="w-6 h-6" />
          </span>
        </button>
      </section>

      {/* Daily Tasks Progress Card */}
      <button
        type="button"
        onClick={() => onNavigate(hasActiveTaskPlan ? { page: 'tasks', network: 'all' } : { page: 'plans' })}
        className="w-full bg-[#12151D] border border-[#242A38] hover:border-[#22A6C9] rounded-2xl p-4 sm:p-5 text-left transition-colors cursor-pointer space-y-3"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] flex items-center justify-center shrink-0">
              {hasActiveTaskPlan ? <ListChecks className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </span>
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 flex-wrap">
                <h2 className="text-base font-bold text-[#F2F4F8]">{t(lang, 'dailyTasks')}</h2>
                {internActive && (
                  <span className="text-xs font-mono text-[#4CC4E3] tabular-nums">
                    · {formatPlanLabel('INTERN', lang)} {internDaysRemaining(user)}d
                  </span>
                )}
              </div>
              <p className="text-xs text-[#9AA3B5]">
                {hasActiveTaskPlan
                  ? t(lang, 'dailyTasksDesc')
                  : lang === 'pt'
                  ? 'Ative VIP Interno (90d) ou VIP0–VIP5 para liberar os links diários.'
                  : 'Activate Intern VIP (90d) or VIP0–VIP5 to unlock daily links.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {hasActiveTaskPlan ? (
              <span className="font-mono text-sm font-bold text-[#4CC4E3] tabular-nums">
                {todayCount}/{limit}
              </span>
            ) : (
              <span className="text-xs font-mono font-semibold text-[#4CC4E3]">VIP</span>
            )}
            <ChevronRight className="w-4 h-4 text-[#7C869B]" />
          </div>
        </div>
        <div className="h-2 w-full rounded-full bg-[#181C27] overflow-hidden">
          <div className="h-full bg-[#22A6C9] rounded-full transition-all duration-200" style={{ width: `${pct}%` }} />
        </div>
      </button>

      {/* Social Media Network Cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[#F2F4F8]">{t(lang, 'socialMedia')}</h2>
          <button
            type="button"
            onClick={() => onNavigate(hasActiveTaskPlan ? { page: 'tasks', network: 'all' } : { page: 'plans' })}
            className="text-xs font-semibold text-[#4CC4E3] hover:underline cursor-pointer"
          >
            {hasActiveTaskPlan ? `${t(lang, 'all')} (${dailyTasks.length})` : t(lang, 'activateVip')}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {networks.map((net) => (
            <button
              key={net.id}
              type="button"
              onClick={() => onNavigate(hasActiveTaskPlan ? { page: 'tasks', network: net.id } : { page: 'plans' })}
              className="bg-[#12151D] border border-[#242A38] hover:border-[#22A6C9] rounded-2xl p-3.5 flex flex-col items-start gap-3 transition-colors cursor-pointer text-left"
            >
              <SocialIcon network={net.id} className="w-9 h-9" />
              <div className="w-full flex items-center justify-between gap-1">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#F2F4F8] truncate">{net.name}</p>
                  <p className="text-[11px] text-[#9AA3B5] tabular-nums truncate">
                    {hasActiveTaskPlan ? `${net.count} ${lang === 'pt' ? 'tarefas' : 'tasks'}` : t(lang, 'vipRequired')}
                  </p>
                </div>
                <span className="w-7 h-7 rounded-full bg-[#22A6C9]/12 text-[#4CC4E3] flex items-center justify-center shrink-0">
                  {hasActiveTaskPlan ? (
                    <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                  ) : (
                    <Lock className="w-3.5 h-3.5" />
                  )}
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Featured Task Rows or Strict Plan Lock */}
      {!hasActiveTaskPlan ? (
        <VipLockCard lang={lang} isInternExpired={internExpired} onNavigate={onNavigate} />
      ) : (
        <section className="bg-[#12151D] border border-[#242A38] rounded-2xl divide-y divide-[#242A38]">
          {dailyTasks.length === 0 ? (
            <div className="p-6 text-center text-sm text-[#9AA3B5]">
              {lang === 'pt'
                ? 'Nenhum link de vídeo disponível no momento. O administrador pode publicar novos links no Painel Admin.'
                : 'No video links available yet. An administrator can publish new links from the Admin Panel.'}
            </div>
          ) : (
            <>
              {dailyTasks.slice(0, 5).map((task) => {
                const isDone = todaySubs.some((s) => s.taskId === task.id);
                const disabled = isDone || capReached;
                return (
                  <div key={task.id} className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <SocialIcon network={task.network} className="w-9 h-9" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#F2F4F8] truncate">
                          {lang === 'pt' ? task.titlePt : task.title}
                        </p>
                        <p className="text-xs text-[#9AA3B5]">
                          {t(lang, task.actionType)} ·{' '}
                          <span className="font-mono font-semibold text-[#2DD48F] tabular-nums">
                            {formatUsdt(rewardForTask(task))}
                          </span>
                        </p>
                      </div>
                    </div>
                    {disabled ? (
                      <button
                        type="button"
                        disabled
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#242A38] text-[#9AA3B5] text-xs font-semibold whitespace-nowrap shrink-0 cursor-not-allowed inline-flex items-center gap-1"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        {isDone ? (lang === 'pt' ? 'Concluída' : 'Done') : t(lang, 'openLinkDisabled')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onNavigate({ page: 'tasks', network: task.network })}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {t(lang, 'openLink')}
                      </button>
                    )}
                  </div>
                );
              })}
              {dailyTasks.length > 5 && (
                <button
                  type="button"
                  onClick={() => onNavigate({ page: 'tasks', network: 'all' })}
                  className="w-full py-3 text-xs font-bold text-[#4CC4E3] hover:bg-[#181C27] cursor-pointer"
                >
                  {lang === 'pt'
                    ? `Ver todas as ${dailyTasks.length} tarefas de hoje`
                    : `View all ${dailyTasks.length} tasks for today`}
                </button>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}

export function DailyTasksView({
  lang,
  user,
  activePlan,
  hasActiveTaskPlan,
  dailyTasks,
  submissions,
  opens,
  initialNetwork = 'all',
  onNavigate,
  onToast,
}: {
  lang: Lang;
  user: KbUser;
  activePlan: KbPlan | null;
  hasActiveTaskPlan: boolean;
  dailyTasks: KbTask[];
  submissions: KbTaskSubmission[];
  opens: KbTaskOpen[];
  initialNetwork?: SocialNetwork | 'all';
  onNavigate: (route: UserRoute) => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [filter, setFilter] = useState<SocialNetwork | 'all'>(initialNetwork);
  const [proofs, setProofs] = useState<Record<string, UploadedProof | null>>({});
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [localOpened, setLocalOpened] = useState<Record<string, string>>({});
  const [busyTask, setBusyTask] = useState<string | null>(null);

  useEffect(() => {
    setFilter(initialNetwork);
  }, [initialNetwork]);

  if (!hasActiveTaskPlan || !activePlan) {
    return (
      <div className="space-y-4">
        <div className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4 sm:p-5">
          <h1 className="text-lg font-bold text-[#F2F4F8]">{t(lang, 'dailyTasks')}</h1>
          <p className="text-xs text-[#9AA3B5] mt-0.5">{t(lang, 'noFakeLikes')}</p>
        </div>
        <VipLockCard
          lang={lang}
          isInternExpired={user.currentPlan === 'INTERN' && hasInternExpired(user)}
          onNavigate={onNavigate}
        />
      </div>
    );
  }

  const dayKey = todayUtcKey();
  const todaySubs = submissions.filter((s) => s.dayKey === dayKey);
  const limit = activePlan.dailyTasks;
  const capReached = todaySubs.length >= limit;
  const visibleTasks = dailyTasks.filter((tk) => filter === 'all' || tk.network === filter);

  const handleOpenLink = async (task: KbTask) => {
    if (capReached) return;
    try {
      const res = await openTaskLink(task.id);
      setLocalOpened((prev) => ({ ...prev, [task.id]: res.openedAt }));
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not record link open.');
    }
  };

  const handleSubmit = async (task: KbTask) => {
    const proof = proofs[task.id];
    const rating = ratings[task.id] ?? 0;
    if (!proof) {
      onToast('error', t(lang, 'uploadProof'));
      return;
    }
    if (rating < 1 || rating > 5) {
      onToast('error', t(lang, 'rateTaskHint'));
      return;
    }
    setBusyTask(task.id);
    try {
      await submitTaskProof({
        taskId: task.id,
        proofImageUrl: proof.url,
        proofSha256: proof.sha256,
        rating,
      });
      setProofs((prev) => ({ ...prev, [task.id]: null }));
      setRatings((prev) => ({ ...prev, [task.id]: 0 }));
      onToast(
        'success',
        activePlan.code === 'INTERN'
          ? lang === 'pt'
            ? 'Tarefa submetida! Após aprovação, USDT 0.10 entra no saldo VIP Interno (bloqueado por 90 dias).'
            : 'Task submitted! Once approved, USDT 0.10 is added to your Intern VIP balance (locked for 90 days).'
          : lang === 'pt'
          ? 'Tarefa submetida para auditoria! O valor será creditado após aprovação.'
          : 'Task submitted for audit! Reward will be credited upon approval.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setBusyTask(null);
    }
  };

  const tabs: Array<{ id: SocialNetwork | 'all'; label: string }> = [
    { id: 'all', label: t(lang, 'allNetworks') },
    { id: 'tiktok', label: 'TikTok' },
    { id: 'facebook', label: 'Facebook' },
    { id: 'youtube', label: 'YouTube' },
    { id: 'instagram', label: 'Instagram' },
  ];

  return (
    <div className="space-y-4">
      <div className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-[#F2F4F8]">{t(lang, 'dailyTasks')}</h1>
            <p className="text-xs text-[#9AA3B5] mt-0.5">{t(lang, 'noFakeLikes')}</p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-[11px] text-[#9AA3B5]">{t(lang, 'todayProgress')}</p>
            <p className="font-mono text-lg font-bold text-[#4CC4E3] tabular-nums">
              {todaySubs.length}/{limit}
            </p>
          </div>
        </div>
        <div className="h-2 rounded-full bg-[#181C27] overflow-hidden">
          <div
            className="h-full bg-[#22A6C9] rounded-full transition-all"
            style={{ width: `${Math.min(100, Math.round((todaySubs.length / Math.max(1, limit)) * 100))}%` }}
          />
        </div>
      </div>

      {/* Filter Segmented Bar */}
      <div className="flex items-center gap-1 p-1 bg-[#12151D] border border-[#242A38] rounded-xl overflow-x-auto">
        {tabs.map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`flex-1 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                active ? 'bg-[#22A6C9] text-[#071017]' : 'text-[#9AA3B5] hover:text-[#F2F4F8]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Task Cards */}
      <div className="space-y-3.5">
        {visibleTasks.length === 0 && (
          <div className="bg-[#12151D] border border-[#242A38] rounded-2xl p-8 text-center text-sm text-[#9AA3B5] space-y-3">
            <p>
              {filter !== 'all' && dailyTasks.length > 0
                ? lang === 'pt'
                  ? `As suas ${dailyTasks.length} tarefa(s) atribuída(s) hoje estão noutras redes.`
                  : `Your ${dailyTasks.length} assigned task(s) for today are on other networks.`
                : t(lang, 'noRecords')}
            </p>
            {filter !== 'all' && dailyTasks.length > 0 && (
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="min-h-[36px] px-4 rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] text-xs font-bold cursor-pointer"
              >
                {t(lang, 'allNetworks')}
              </button>
            )}
          </div>
        )}
        {visibleTasks.map((task) => {
          const sub = todaySubs.find((s) => s.taskId === task.id);
          const openRec = opens.find((o) => o.taskId === task.id && o.dayKey === dayKey);
          const openedAt = openRec?.openedAt ?? localOpened[task.id] ?? null;
          const rewardCents = activePlan?.rewardPerTaskCents ?? task.rewardCents;
          const proof = Object.prototype.hasOwnProperty.call(proofs, task.id) ? proofs[task.id] ?? null : null;
          const rating = ratings[task.id] ?? 0;
          const canSubmit =
            !sub &&
            Boolean(openedAt) &&
            Boolean(proof) &&
            rating >= 1 &&
            rating <= 5 &&
            !capReached &&
            busyTask !== task.id;
          const safeHref = isSafeHttpsUrl(task.linkUrl) ? task.linkUrl : '#';

          return (
            <article key={task.id} className="bg-[#12151D] border border-[#242A38] rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <SocialIcon network={task.network} className="w-10 h-10 mt-0.5" />
                  <div className="min-w-0">
                    <h2 className="text-sm sm:text-base font-bold text-[#F2F4F8] leading-snug">
                      {lang === 'pt' ? task.titlePt : task.title}
                    </h2>
                    <p className="text-xs text-[#9AA3B5] mt-0.5 capitalize">
                      {task.network} · {t(lang, task.actionType)}
                    </p>
                  </div>
                </div>
                <span className="font-mono text-base font-bold text-[#2DD48F] whitespace-nowrap tabular-nums shrink-0">
                  {formatUsdt(rewardCents)}
                </span>
              </div>

              <p className="text-sm text-[#9AA3B5] leading-relaxed">
                {lang === 'pt' ? task.descriptionPt : task.description}
              </p>

              {sub ? (
                <div className="p-3.5 rounded-xl bg-[#181C27] space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <StatusLabel status={sub.status} lang={lang} variant="task" />
                      {sub.isInternReward && (
                        <span className="px-2 py-0.5 rounded-md bg-[#E5A031]/12 text-[#F0B44C] text-[10px] font-bold">
                          VIP Interno · 90d
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-[#9AA3B5] tabular-nums">
                      {formatDateTime(sub.createdAt, lang)}
                    </span>
                  </div>
                  {typeof sub.rating === 'number' && sub.rating >= 1 && (
                    <div className="flex items-center gap-1" aria-label={`${sub.rating}/5`}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Star
                          key={n}
                          className={`w-4 h-4 ${
                            n <= sub.rating! ? 'text-[#F0B44C] fill-[#F0B44C]' : 'text-[#384156]'
                          }`}
                        />
                      ))}
                      <span className="text-xs font-mono font-semibold text-[#9AA3B5] ml-1 tabular-nums">
                        {sub.rating}/5
                      </span>
                    </div>
                  )}
                  {sub.status === 'rejected' && sub.adminNote && (
                    <p className="text-xs text-[#F87171] font-medium">
                      {t(lang, 'reason')}: {sub.adminNote}
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3">
                    {capReached ? (
                      <button
                        type="button"
                        disabled
                        className="min-h-[42px] px-4 py-2 rounded-xl bg-[#242A38] text-[#9AA3B5] text-xs font-bold inline-flex items-center gap-2 whitespace-nowrap cursor-not-allowed"
                      >
                        <Lock className="w-4 h-4" />
                        {t(lang, 'openLinkDisabled')}
                      </button>
                    ) : (
                      <a
                        href={safeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => void handleOpenLink(task)}
                        className="min-h-[42px] px-4 py-2 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs font-bold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <ExternalLink className="w-4 h-4" />
                        {t(lang, 'openLink')}
                      </a>
                    )}
                    {openedAt ? (
                      <span className="text-xs text-[#2DD48F] font-medium inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {t(lang, 'linkOpenedAt')}: <span className="font-mono tabular-nums">{formatDateTime(openedAt, lang)}</span>
                      </span>
                    ) : (
                      <span className="text-xs text-[#9AA3B5]">{t(lang, 'openLinkFirst')}</span>
                    )}
                  </div>

                  <ProofUploader
                    lang={lang}
                    value={proof}
                    onChange={(next) => setProofs((prev) => ({ ...prev, [task.id]: next }))}
                    disabled={!openedAt || capReached}
                    onError={(m) => onToast('error', m)}
                  />

                  {/* Required 1–5 Star Rating */}
                  <div
                    className={`rounded-xl border border-[#242A38] bg-[#181C27] px-3.5 py-3 space-y-1.5 ${
                      !openedAt || capReached ? 'opacity-55' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#F2F4F8]">
                        {t(lang, 'rateTask')} <span className="text-[#F87171]">*</span>
                      </span>
                      {rating > 0 && (
                        <span className="font-mono text-xs font-bold text-[#F0B44C] tabular-nums">{rating}/5</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5" role="group" aria-label={t(lang, 'rateTask')}>
                      {[1, 2, 3, 4, 5].map((n) => {
                        const active = n <= rating;
                        return (
                          <button
                            key={n}
                            type="button"
                            disabled={!openedAt || capReached}
                            aria-label={`${n} ${lang === 'pt' ? 'estrelas' : 'stars'}`}
                            aria-pressed={rating === n}
                            onClick={() => setRatings((prev) => ({ ...prev, [task.id]: n }))}
                            className="p-1 rounded-lg hover:bg-[#242A38] disabled:cursor-not-allowed cursor-pointer transition-transform active:scale-95"
                          >
                            <Star
                              className={`w-6 h-6 ${
                                active ? 'text-[#F0B44C] fill-[#F0B44C]' : 'text-[#384156]'
                              }`}
                            />
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-[#9AA3B5]">{t(lang, 'rateTaskHint')}</p>
                  </div>

                  <button
                    type="button"
                    disabled={!canSubmit}
                    onClick={() => void handleSubmit(task)}
                    className="w-full min-h-[46px] rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-sm font-bold transition-colors disabled:opacity-45 inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {busyTask === task.id && <Loader2 className="w-4 h-4 animate-spin" />}
                    {busyTask === task.id ? t(lang, 'submitting') : t(lang, 'submit')}
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
