import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  Award,
  Home,
  ListChecks,
  MessageCircle,
  User as UserIcon,
  Users,
} from 'lucide-react';
import {
  hasUserActiveTaskPlan,
  selectDailyTasksForUser,
} from '../lib/defaultCatalog';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  DEFAULT_CLIENT_SETTINGS,
  todayUtcKey,
  toMillis,
} from '../lib/format';
import { t } from '../lib/i18n';
import type {
  KbInvitation,
  KbNotification,
  KbPlan,
  KbRechargeRequest,
  KbSettings,
  KbTask,
  KbTaskOpen,
  KbTaskSubmission,
  KbTransaction,
  KbUser,
  KbWallet,
  KbWithdrawalRequest,
  Lang,
  UserRoute,
} from '../types/klientboost';
import { KbLogo, LangToggle } from './SharedUi';
import { DailyTasksView, UserHomeView } from './UserHomeAndTasks';
import {
  ChangeLoginPasswordModal,
  EditProfileModal,
  FundPasswordModal,
  SupportChatModal,
  UsdtAccountModal,
} from './UserModals';
import {
  AiRobotView,
  InfoTopicView,
  InvitationView,
  LuckyBoxView,
  PlanDetailView,
  PlansView,
  ProfileView,
  TeamReportsView,
  UserNotificationsView,
} from './UserPlansTeamProfile';
import { RechargeView, RecordsView, WalletView, WithdrawView } from './UserWalletViews';

const EMPTY_WALLET = (uid: string): KbWallet => ({
  userId: uid,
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
  updatedAt: null,
});

export function UserAppShell({
  uid,
  isAdmin,
  lang,
  userProfile,
  onChangeLang,
  onLogout,
  onGoAdmin,
  onToast,
}: {
  uid: string;
  isAdmin: boolean;
  lang: Lang;
  userProfile: KbUser;
  onChangeLang: (next: Lang) => void;
  onLogout: () => void;
  onGoAdmin: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [route, setRoute] = useState<UserRoute>({ page: 'home' });
  const [wallet, setWallet] = useState<KbWallet>(() => EMPTY_WALLET(uid));
  const [settings, setSettings] = useState<KbSettings>(DEFAULT_CLIENT_SETTINGS);
  const [plans, setPlans] = useState<KbPlan[]>([]);
  const [tasks, setTasks] = useState<KbTask[]>([]);
  const [submissions, setSubmissions] = useState<KbTaskSubmission[]>([]);
  const [opens, setOpens] = useState<KbTaskOpen[]>([]);
  const [transactions, setTransactions] = useState<KbTransaction[]>([]);
  const [recharges, setRecharges] = useState<KbRechargeRequest[]>([]);
  const [withdrawals, setWithdrawals] = useState<KbWithdrawalRequest[]>([]);
  const [invitations, setInvitations] = useState<KbInvitation[]>([]);
  const [notifications, setNotifications] = useState<KbNotification[]>([]);
  const [claimedToday, setClaimedToday] = useState<string | null>(null);
  const [activeModal, setActiveModal] = useState<null | 'profile' | 'login_pw' | 'fund_pw' | 'usdt' | 'chat'>(null);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [route.page]);

  // Live active plans + bounded one-time loads for settings & today's lucky claim
  useEffect(() => {
    let mounted = true;
    const unsubPlans = onSnapshot(
      query(collection(db, 'kb_plans'), where('isActive', '==', true), limit(30)),
      (snap) => {
        if (!mounted) return;
        setPlans(snap.docs.map((d) => ({ ...(d.data() as KbPlan), code: d.id })));
      },
      (err) => console.error('Plans listener error:', err)
    );

    const loadStatic = async () => {
      const [setSnap, luckySnap] = await Promise.all([
        getDoc(doc(db, 'kb_settings', 'global')).catch(() => null),
        getDoc(doc(db, 'kb_lucky_claims', `${uid}__${todayUtcKey()}`)).catch(() => null),
      ]);
      if (!mounted) return;
      if (setSnap?.exists()) {
        setSettings({ ...DEFAULT_CLIENT_SETTINGS, ...(setSnap.data() as Partial<KbSettings>) });
      }
      if (luckySnap?.exists()) {
        setClaimedToday(String((luckySnap.data() as { rewardLabel?: string }).rewardLabel || 'Claimed'));
      }
    };
    void loadStatic();
    return () => {
      mounted = false;
      unsubPlans();
    };
  }, [uid]);

  const activePlan = plans.find((p) => p.code === userProfile.currentPlan) ?? null;
  const hasActiveTaskPlan = hasUserActiveTaskPlan(userProfile, plans);

  // Strict plan gate: only stream tasks when user holds an active paid VIP or active Intern (90d)
  useEffect(() => {
    if (!hasActiveTaskPlan) {
      setTasks([]);
      return;
    }
    const unsubTasks = onSnapshot(
      query(collection(db, 'kb_tasks'), where('isActive', '==', true), limit(200)),
      (snap) => {
        setTasks(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KbTask, 'id'>) })));
      },
      () => setTasks([])
    );
    return () => unsubTasks();
  }, [hasActiveTaskPlan]);

  // Live bounded subscriptions for user's own wallet, notifications, submissions, requests
  useEffect(() => {
    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        doc(db, 'kb_wallets', uid),
        (snap) => {
          if (snap.exists()) setWallet(snap.data() as KbWallet);
        },
        (err) => handleFirestoreError(err, OperationType.GET, `kb_wallets/${uid}`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_notifications'), where('audience', '==', 'user'), where('targetUserId', '==', uid), limit(100)),
        (snap) => {
          setNotifications(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<KbNotification, 'id'>) }))
              .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
          );
        },
        (err) => console.error('Notifications listener error:', err)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_task_submissions'), where('userId', '==', uid), limit(150)),
        (snap) => {
          setSubmissions(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<KbTaskSubmission, 'id'>) }))
              .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
          );
        },
        (err) => console.error('Submissions listener error:', err)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_task_opens'), where('userId', '==', uid), limit(100)),
        (snap) => setOpens(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KbTaskOpen, 'id'>) }))),
        () => {}
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_transactions'), where('userId', '==', uid), limit(200)),
        (snap) =>
          setTransactions(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<KbTransaction, 'id'>) }))
              .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
          ),
        () => {}
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_recharge_requests'), where('userId', '==', uid), limit(100)),
        (snap) =>
          setRecharges(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<KbRechargeRequest, 'id'>) }))
              .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
          ),
        () => {}
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_withdrawal_requests'), where('userId', '==', uid), limit(100)),
        (snap) =>
          setWithdrawals(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<KbWithdrawalRequest, 'id'>) }))
              .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
          ),
        () => {}
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_invitations'), where('ancestorIds', 'array-contains', uid), limit(200)),
        (snap) =>
          setInvitations(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<KbInvitation, 'id'>) }))
              .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
          ),
        () => {}
      )
    );

    return () => unsubs.forEach((u) => u());
  }, [uid]);

  const dayKey = todayUtcKey();
  const todaySubs = submissions.filter((s) => s.dayKey === dayKey);
  const todayOpens = opens.filter((o) => o.dayKey === dayKey);
  const todayApproved = todaySubs.filter((s) => s.status === 'approved').length;
  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const limitCount = hasActiveTaskPlan && activePlan ? activePlan.dailyTasks : 0;
  const dailyTasks = hasActiveTaskPlan
    ? selectDailyTasksForUser(tasks, activePlan, plans, todaySubs, todayOpens)
    : [];

  const navTabs: Array<{ id: 'home' | 'tasks' | 'plans' | 'team' | 'profile'; label: string; icon: typeof Home }> = [
    { id: 'home', label: t(lang, 'navHome'), icon: Home },
    { id: 'tasks', label: t(lang, 'navTasks'), icon: ListChecks },
    { id: 'plans', label: t(lang, 'navPlans'), icon: Award },
    { id: 'team', label: t(lang, 'navTeam'), icon: Users },
    { id: 'profile', label: t(lang, 'navProfile'), icon: UserIcon },
  ];

  const activeTab =
    route.page === 'home' ||
    route.page === 'ai_robot' ||
    route.page === 'lucky_box' ||
    (route.page === 'info' && route.topic !== 'privacy' && route.topic !== 'terms')
      ? 'home'
      : route.page === 'tasks'
      ? 'tasks'
      : route.page === 'plans' || route.page === 'plan_detail'
      ? 'plans'
      : route.page === 'team' || route.page === 'invitation'
      ? 'team'
      : 'profile';

  const renderPage = () => {
    switch (route.page) {
      case 'home':
        return (
          <UserHomeView
            lang={lang}
            user={userProfile}
            wallet={wallet}
            settings={settings}
            activePlan={activePlan}
            hasActiveTaskPlan={hasActiveTaskPlan}
            dailyTasks={dailyTasks}
            todaySubs={todaySubs}
            todayCount={todaySubs.length}
            limitCount={limitCount}
            onNavigate={setRoute}
          />
        );
      case 'tasks':
        return (
          <DailyTasksView
            lang={lang}
            user={userProfile}
            activePlan={activePlan}
            hasActiveTaskPlan={hasActiveTaskPlan}
            dailyTasks={dailyTasks}
            submissions={submissions}
            opens={opens}
            initialNetwork={route.network ?? 'all'}
            onNavigate={setRoute}
            onToast={onToast}
          />
        );
      case 'plans':
        return (
          <PlansView
            lang={lang}
            user={userProfile}
            wallet={wallet}
            plans={plans}
            settings={settings}
            onNavigate={setRoute}
          />
        );
      case 'plan_detail':
        return (
          <PlanDetailView
            lang={lang}
            user={userProfile}
            wallet={wallet}
            plans={plans}
            plan={plans.find((p) => p.code === route.planCode)}
            onNavigate={setRoute}
            onToast={onToast}
          />
        );
      case 'team':
        return (
          <TeamReportsView
            lang={lang}
            user={userProfile}
            wallet={wallet}
            invitations={invitations}
            onNavigate={setRoute}
          />
        );
      case 'invitation':
        return <InvitationView lang={lang} user={userProfile} invitations={invitations} onNavigate={setRoute} />;
      case 'wallet':
        return (
          <WalletView
            lang={lang}
            user={userProfile}
            wallet={wallet}
            transactions={transactions}
            onNavigate={setRoute}
            onToast={onToast}
          />
        );
      case 'recharge':
        return (
          <RechargeView
            lang={lang}
            wallet={wallet}
            settings={settings}
            onNavigate={setRoute}
            onToast={onToast}
          />
        );
      case 'withdraw':
        return (
          <WithdrawView
            lang={lang}
            user={userProfile}
            wallet={wallet}
            settings={settings}
            onNavigate={setRoute}
            onOpenUsdtAccount={() => setActiveModal('usdt')}
            onOpenFundPassword={() => setActiveModal('fund_pw')}
            onToast={onToast}
          />
        );
      case 'records':
        return (
          <RecordsView
            lang={lang}
            initialTab={route.tab}
            transactions={transactions}
            recharges={recharges}
            withdrawals={withdrawals}
            onNavigate={setRoute}
          />
        );
      case 'notifications':
        return <UserNotificationsView lang={lang} notifications={notifications} onNavigate={setRoute} />;
      case 'ai_robot':
        return <AiRobotView lang={lang} plans={plans} currentPlan={userProfile.currentPlan} onNavigate={setRoute} />;
      case 'lucky_box':
        return (
          <LuckyBoxView
            lang={lang}
            user={userProfile}
            todayApprovedCount={todayApproved}
            claimedToday={claimedToday}
            onClaimed={setClaimedToday}
            onNavigate={setRoute}
            onToast={onToast}
          />
        );
      case 'info':
        return <InfoTopicView lang={lang} topic={route.topic} user={userProfile} onNavigate={setRoute} />;
      case 'profile':
        return (
          <ProfileView
            lang={lang}
            user={userProfile}
            wallet={wallet}
            isAdmin={isAdmin}
            unreadCount={unreadCount}
            onNavigate={setRoute}
            onOpenModal={(m) => setActiveModal(m)}
            onLogout={onLogout}
            onGoAdmin={onGoAdmin}
          />
        );
    }
  };

  return (
    <div className="min-h-screen bg-[#07090D] text-[#F2F4F8] flex justify-center">
      <div className="w-full max-w-[480px] min-h-screen bg-[#0B0D12] sm:border-x sm:border-[#1E2433] flex flex-col relative">
        {/* Compact Sticky Top Bar */}
        <header className="sticky top-0 z-30 h-[54px] px-4 flex items-center justify-between gap-3 bg-[#0B0D12]/95 backdrop-blur-md border-b border-[#242A38]">
          <button type="button" onClick={() => setRoute({ page: 'home' })} className="cursor-pointer">
            <KbLogo size="sm" />
          </button>

          {/* Right Controls: PT/EN + Chat */}
          <div className="flex items-center gap-2 shrink-0">
            <LangToggle lang={lang} onChange={onChangeLang} compact />
            <button
              type="button"
              onClick={() => setActiveModal('chat')}
              aria-label={t(lang, 'chatBtn')}
              className="min-w-[38px] min-h-[38px] rounded-lg hover:bg-[#181C27] text-[#4CC4E3] inline-flex items-center justify-center cursor-pointer transition-colors"
            >
              <MessageCircle className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Mobile Website Content */}
        <main className="flex-1 px-4 py-4 pb-[78px] space-y-4 min-w-0">
          {userProfile.status === 'blocked' && (
            <div className="p-4 rounded-2xl bg-[#12151D] border border-[#242A38] text-[#9AA3B5] text-sm font-medium">
              {t(lang, 'accountBlocked')}
            </div>
          )}
          {renderPage()}
        </main>

        {/* Fixed Bottom Icon-Only Tab Bar */}
        <nav
          className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] z-30 bg-[#0E1118]/96 backdrop-blur-md border-t border-[#242A38] sm:border-x sm:border-[#1E2433] pb-safe"
          aria-label="Main navigation"
        >
          <div className="grid grid-cols-5 h-[56px] items-center">
            {navTabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRoute({ page: tab.id })}
                  aria-label={tab.label}
                  title={tab.label}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex items-center justify-center min-h-[44px] h-full cursor-pointer transition-colors ${
                    active ? 'text-[#4CC4E3]' : 'text-[#7C869B] hover:text-[#B8C0D0]'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-[2.5px] rounded-full bg-[#22A6C9]"
                    />
                  )}
                  <span className="relative inline-flex items-center justify-center">
                    <Icon className="w-[22px] h-[22px]" strokeWidth={active ? 2.3 : 1.8} />
                    {tab.id === 'profile' && unreadCount > 0 && (
                      <span
                        aria-hidden="true"
                        className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[#DC3535]"
                      />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Modals */}
      <EditProfileModal
        open={activeModal === 'profile'}
        lang={lang}
        user={userProfile}
        onClose={() => setActiveModal(null)}
        onToast={onToast}
      />
      <ChangeLoginPasswordModal
        open={activeModal === 'login_pw'}
        lang={lang}
        onClose={() => setActiveModal(null)}
        onToast={onToast}
      />
      <FundPasswordModal
        open={activeModal === 'fund_pw'}
        lang={lang}
        hasExisting={userProfile.hasFundPassword}
        onClose={() => setActiveModal(null)}
        onToast={onToast}
      />
      <UsdtAccountModal
        open={activeModal === 'usdt'}
        lang={lang}
        user={userProfile}
        onClose={() => setActiveModal(null)}
        onToast={onToast}
      />
      <SupportChatModal
        open={activeModal === 'chat'}
        lang={lang}
        user={userProfile}
        onClose={() => setActiveModal(null)}
      />
    </div>
  );
}
