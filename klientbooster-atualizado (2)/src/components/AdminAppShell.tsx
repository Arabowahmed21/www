import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Award,
  Bell,
  FileText,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Search,
  Settings,
  Smartphone,
  Users,
  UserPlus,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { DEFAULT_CLIENT_SETTINGS, formatDateTime, toMillis } from '../lib/format';
import { t, type DictKey } from '../lib/i18n';
import { playAdminAlertSound } from '../lib/sound';
import type {
  AdminSection,
  KbAddressLog,
  KbAdminLog,
  KbInvitation,
  KbNotification,
  KbPlan,
  KbPlanRequest,
  KbRechargeRequest,
  KbSettings,
  KbTask,
  KbTaskSubmission,
  KbTransaction,
  KbUser,
  KbWallet,
  KbWithdrawalRequest,
  Lang,
} from '../types/klientboost';
import {
  AdminInvitationsView,
  AdminLogsView,
  AdminNotificationsView,
  AdminPlansView,
  AdminSettingsView,
} from './AdminConfigAndLogs';
import { AdminDashboardView, AdminUsersView } from './AdminDashboardAndUsers';
import { AdminRechargesView, AdminTasksAuditView, AdminWithdrawalsView } from './AdminReviews';
import { AdminVideoLinksView } from './AdminVideoLinksView';
import { ImageLightbox, KbLogo, LangToggle, UserAvatar } from './SharedUi';

const NAV_ITEMS: { key: AdminSection; labelKey: DictKey; icon: typeof LayoutDashboard }[] = [
  { key: 'dashboard', labelKey: 'dashboard', icon: LayoutDashboard },
  { key: 'users', labelKey: 'users', icon: Users },
  { key: 'recharges', labelKey: 'recharges', icon: ArrowDownCircle },
  { key: 'withdrawals', labelKey: 'withdrawals', icon: ArrowUpCircle },
  { key: 'tasks', labelKey: 'tasksAudit', icon: ListChecks },
  { key: 'videos', labelKey: 'videoLinks', icon: Video },
  { key: 'plans', labelKey: 'plans', icon: Award },
  { key: 'invitations', labelKey: 'invitations', icon: UserPlus },
  { key: 'notifications', labelKey: 'notifications', icon: Bell },
  { key: 'settings', labelKey: 'settings', icon: Settings },
  { key: 'logs', labelKey: 'adminLogs', icon: FileText },
];

export function AdminAppShell({
  adminUid,
  adminEmail,
  lang,
  onChangeLang,
  onBackToApp,
  onLogout,
  onToast,
}: {
  adminUid: string;
  adminEmail: string;
  lang: Lang;
  onChangeLang: (next: Lang) => void;
  onBackToApp: () => void;
  onLogout: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [section, setSection] = useState<AdminSection>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [bellOpen, setBellOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ section: AdminSection; id: string } | null>(null);

  const [settings, setSettings] = useState<KbSettings>(DEFAULT_CLIENT_SETTINGS);
  const [users, setUsers] = useState<KbUser[]>([]);
  const [walletsList, setWalletsList] = useState<KbWallet[]>([]);
  const [transactions, setTransactions] = useState<KbTransaction[]>([]);
  const [recharges, setRecharges] = useState<KbRechargeRequest[]>([]);
  const [withdrawals, setWithdrawals] = useState<KbWithdrawalRequest[]>([]);
  const [submissions, setSubmissions] = useState<KbTaskSubmission[]>([]);
  const [plans, setPlans] = useState<KbPlan[]>([]);
  const [tasks, setTasks] = useState<KbTask[]>([]);
  const [invitations, setInvitations] = useState<KbInvitation[]>([]);
  const [planRequests, setPlanRequests] = useState<KbPlanRequest[]>([]);
  const [notifications, setNotifications] = useState<KbNotification[]>([]);
  const [adminLogs, setAdminLogs] = useState<KbAdminLog[]>([]);
  const [addressLogs, setAddressLogs] = useState<KbAddressLog[]>([]);

  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const notifsInitRef = useRef(false);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const langRef = useRef(lang);
  langRef.current = lang;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;

  useEffect(() => {
    const unsubs: (() => void)[] = [];
    const onErr = (path: string) => (err: Error) => {
      console.error(`Admin snapshot error (${path}):`, err.message);
    };

    unsubs.push(
      onSnapshot(
        doc(db, 'kb_settings', 'global'),
        (snap) => {
          if (snap.exists()) setSettings({ ...DEFAULT_CLIENT_SETTINGS, ...(snap.data() as Partial<KbSettings>) });
        },
        onErr('kb_settings/global')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_users'), limit(300)),
        (snap) => setUsers(snap.docs.map((d) => ({ uid: d.id, ...(d.data() as Omit<KbUser, 'uid'>) })).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))),
        onErr('kb_users')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_wallets'), limit(300)),
        (snap) => setWalletsList(snap.docs.map((d) => ({ userId: d.id, ...(d.data() as Omit<KbWallet, 'userId'>) }))),
        onErr('kb_wallets')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_transactions'), limit(400)),
        (snap) => setTransactions(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KbTransaction, 'id'>) })).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))),
        onErr('kb_transactions')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_recharge_requests'), limit(300)),
        (snap) => setRecharges(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KbRechargeRequest, 'id'>) })).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))),
        onErr('kb_recharge_requests')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_withdrawal_requests'), limit(300)),
        (snap) => setWithdrawals(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KbWithdrawalRequest, 'id'>) })).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))),
        onErr('kb_withdrawal_requests')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_task_submissions'), limit(400)),
        (snap) => setSubmissions(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KbTaskSubmission, 'id'>) })).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))),
        onErr('kb_task_submissions')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_plans'), limit(50)),
        (snap) => setPlans(snap.docs.map((d) => ({ code: d.id, ...(d.data() as Omit<KbPlan, 'code'>) })).sort((a, b) => a.sortOrder - b.sortOrder)),
        onErr('kb_plans')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_tasks'), limit(200)),
        (snap) => setTasks(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KbTask, 'id'>) })).sort((a, b) => a.sortOrder - b.sortOrder)),
        onErr('kb_tasks')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_invitations'), limit(300)),
        (snap) => setInvitations(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KbInvitation, 'id'>) })).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))),
        onErr('kb_invitations')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_plan_requests'), limit(200)),
        (snap) => setPlanRequests(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KbPlanRequest, 'id'>) })).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))),
        onErr('kb_plan_requests')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_notifications'), where('audience', '==', 'admins'), limit(150)),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<KbNotification, 'id'>) }))
            .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
          if (!notifsInitRef.current) {
            list.forEach((n) => seenNotifIdsRef.current.add(n.id));
            notifsInitRef.current = true;
          } else {
            let alertWithdrawal = false;
            list.forEach((n) => {
              if (!seenNotifIdsRef.current.has(n.id)) {
                seenNotifIdsRef.current.add(n.id);
                if (!n.isRead && n.type === 'withdrawal_request') {
                  alertWithdrawal = true;
                }
              }
            });
            if (alertWithdrawal) {
              if (!mutedRef.current) playAdminAlertSound();
              onToastRef.current(
                'info',
                langRef.current === 'pt'
                  ? 'Novo pedido de levantamento recebido!'
                  : 'New withdrawal request received!'
              );
            }
          }
          setNotifications(list);
        },
        onErr('kb_notifications')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_admin_logs'), limit(300)),
        (snap) => setAdminLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KbAdminLog, 'id'>) })).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))),
        onErr('kb_admin_logs')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'kb_address_logs'), limit(200)),
        (snap) => setAddressLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<KbAddressLog, 'id'>) })).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))),
        onErr('kb_address_logs')
      )
    );

    return () => unsubs.forEach((fn) => fn());
  }, []);

  const walletsMap = useMemo(() => new Map(walletsList.map((w) => [w.userId, w])), [walletsList]);

  const badges = useMemo(
    () => ({
      recharges: recharges.filter((r) => r.status === 'pending').length,
      withdrawals: withdrawals.filter((w) => w.status === 'pending').length,
      tasks: submissions.filter((s) => s.status === 'pending').length,
      plans: planRequests.filter((p) => p.status === 'pending').length,
      notifications: notifications.filter((n) => !n.isRead).length,
    }),
    [recharges, withdrawals, submissions, planRequests, notifications]
  );

  const navigate = useCallback((next: AdminSection, focusId?: string) => {
    setSection(next);
    setMobileNavOpen(false);
    setBellOpen(false);
    if (focusId) setFocus({ section: next, id: focusId });
  }, []);

  const clearFocus = useCallback(() => setFocus(null), []);

  const handleOpenNotification = useCallback(
    (n: KbNotification) => {
      setBellOpen(false);
      if (!n.isRead) {
        updateDoc(doc(db, 'kb_notifications', n.id), { isRead: true }).catch(() => {});
      }
      const reqId = typeof n.data?.requestId === 'string' ? n.data.requestId : undefined;
      const userId = typeof n.data?.userId === 'string' ? n.data.userId : undefined;
      if (n.type === 'withdrawal_request') navigate('withdrawals', reqId);
      else if (n.type === 'recharge_request') navigate('recharges', reqId);
      else if (n.type === 'plan_request') navigate('plans', reqId);
      else if (n.type === 'vip_activated') navigate('users', userId);
      else navigate('notifications');
    },
    [navigate]
  );

  const handleMarkAllBell = async () => {
    const unread = notifications.filter((n) => !n.isRead);
    if (unread.length === 0) return;
    try {
      const batch = writeBatch(db);
      unread.slice(0, 400).forEach((n) => batch.update(doc(db, 'kb_notifications', n.id), { isRead: true }));
      await batch.commit();
    } catch {
      // ignore transient error
    }
  };

  const currentNav = NAV_ITEMS.find((n) => n.key === section) ?? NAV_ITEMS[0];

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#242A38] shrink-0">
        <KbLogo inverted size="sm" />
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden text-[#9AA3B5] hover:text-[#F2F4F8] cursor-pointer"
          aria-label="Close menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.key;
          const badge =
            item.key === 'recharges'
              ? badges.recharges
              : item.key === 'withdrawals'
              ? badges.withdrawals
              : item.key === 'tasks'
              ? badges.tasks
              : item.key === 'plans'
              ? badges.plans
              : item.key === 'notifications'
              ? badges.notifications
              : 0;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => navigate(item.key)}
              className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-[#22A6C9]/14 text-[#4CC4E3] border-[#22A6C9]/30'
                  : 'text-[#9AA3B5] border-transparent hover:bg-[#181C27] hover:text-[#F2F4F8]'
              }`}
            >
              <span className="inline-flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{t(lang, item.labelKey)}</span>
              </span>
              {badge > 0 && (
                <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#DC3535] text-white text-[11px] font-mono font-bold inline-flex items-center justify-center tabular-nums shrink-0">
                  {badge > 99 ? '99+' : badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      <div className="p-3 border-t border-[#242A38] space-y-1 shrink-0">
        <button
          type="button"
          onClick={onBackToApp}
          className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-[#9AA3B5] hover:bg-[#181C27] hover:text-[#F2F4F8] cursor-pointer"
        >
          <Smartphone className="w-4 h-4 text-[#4CC4E3]" />
          {t(lang, 'backToApp')}
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-[#9AA3B5] hover:bg-[#181C27] hover:text-[#F2F4F8] cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          {t(lang, 'logout')}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0B0D12] text-[#F2F4F8] flex">
      <aside className="hidden lg:flex lg:flex-col lg:w-[256px] lg:fixed lg:inset-y-0 lg:left-0 bg-[#0E1118] border-r border-[#242A38] text-[#F2F4F8] z-30">
        {renderSidebarContent()}
      </aside>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="fixed inset-0 bg-[#050609]/75" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative w-[256px] max-w-[82vw] bg-[#0E1118] border-r border-[#242A38] text-[#F2F4F8] h-full z-10">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      <div className="flex-1 lg:pl-[256px] min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-16 bg-[#0E1118]/92 backdrop-blur-md border-b border-[#242A38] px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden min-w-[40px] min-h-[40px] rounded-xl inline-flex items-center justify-center text-[#F2F4F8] hover:bg-[#1F2533] cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="relative hidden sm:block w-full max-w-sm">
              <Search className="w-4 h-4 text-[#9AA3B5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder={`${t(lang, 'search')}...`}
                className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#181C27] text-sm text-[#F2F4F8] border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D] outline-none"
              />
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              title={muted ? 'Unmute alert sound' : 'Mute alert sound'}
              aria-label={muted ? 'Unmute alert sound' : 'Mute alert sound'}
              className="w-9 h-9 rounded-xl inline-flex items-center justify-center text-[#9AA3B5] hover:bg-[#1F2533] cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-[#4CC4E3]" />}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setBellOpen((o) => !o)}
                aria-label={t(lang, 'notifications')}
                className="relative w-9 h-9 rounded-xl inline-flex items-center justify-center text-[#F2F4F8] hover:bg-[#1F2533] cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {badges.notifications > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#DC3535] text-white text-[10px] font-mono font-bold inline-flex items-center justify-center tabular-nums">
                    {badges.notifications > 99 ? '99+' : badges.notifications}
                  </span>
                )}
              </button>
              {bellOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setBellOpen(false)} />
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-[#12151D] border border-[#323A4D] rounded-2xl shadow-xl shadow-black/50 z-20 overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#242A38] flex items-center justify-between">
                      <span className="text-xs font-bold text-[#F2F4F8]">{t(lang, 'notifications')}</span>
                      {badges.notifications > 0 && (
                        <button type="button" onClick={() => void handleMarkAllBell()} className="text-[11px] font-semibold text-[#4CC4E3] hover:underline cursor-pointer">
                          {t(lang, 'markAllRead')}
                        </button>
                      )}
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-[#242A38]">
                      {notifications.length === 0 ? (
                        <p className="py-8 text-center text-xs text-[#9AA3B5]">{t(lang, 'noRecords')}</p>
                      ) : (
                        notifications.slice(0, 6).map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => handleOpenNotification(n)}
                            className={`w-full text-left px-4 py-3 hover:bg-[#181C27] cursor-pointer ${n.isRead ? '' : 'bg-[#22A6C9]/12'}`}
                          >
                            <p className="text-xs font-bold text-[#F2F4F8] truncate">{lang === 'pt' ? n.titlePt : n.title}</p>
                            <p className="text-[11px] text-[#9AA3B5] line-clamp-2 mt-0.5">{lang === 'pt' ? n.messagePt : n.message}</p>
                            <p className="font-mono text-[10px] text-[#9AA3B5] mt-1">{formatDateTime(n.createdAt, lang)}</p>
                          </button>
                        ))
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate('notifications')}
                      className="w-full py-2.5 text-xs font-semibold text-[#4CC4E3] border-t border-[#242A38] hover:bg-[#181C27] cursor-pointer"
                    >
                      {t(lang, 'all')} →
                    </button>
                  </div>
                </>
              )}
            </div>

            <LangToggle lang={lang} onChange={onChangeLang} compact />

            <div className="hidden md:flex items-center gap-2 pl-2 border-l border-[#242A38]">
              <UserAvatar avatarKey="navy" name={adminEmail || 'AD'} size="sm" />
              <div className="max-w-[160px] leading-tight">
                <p className="text-xs font-bold text-[#F2F4F8] truncate">Admin</p>
                <p className="text-[11px] text-[#9AA3B5] truncate">{adminEmail}</p>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto space-y-5">
          <div className="flex items-center justify-between gap-4">
            <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-[#F2F4F8]">
              {t(lang, currentNav.labelKey)}
            </h1>
          </div>

          {section === 'dashboard' && (
            <AdminDashboardView
              lang={lang}
              settings={settings}
              users={users}
              plans={plans}
              tasks={tasks}
              recharges={recharges}
              withdrawals={withdrawals}
              submissions={submissions}
              planRequests={planRequests}
              onNavigate={navigate}
              onToast={onToast}
            />
          )}
          {section === 'users' && (
            <AdminUsersView
              lang={lang}
              adminUid={adminUid}
              globalSearch={globalSearch}
              users={users}
              wallets={walletsMap}
              plans={plans}
              transactions={transactions}
              recharges={recharges}
              withdrawals={withdrawals}
              submissions={submissions}
              invitations={invitations}
              focusUserId={focus?.section === 'users' ? focus.id : undefined}
              onClearFocus={clearFocus}
              onOpenSettings={() => navigate('settings')}
              onToast={onToast}
            />
          )}
          {section === 'recharges' && (
            <AdminRechargesView
              lang={lang}
              adminUid={adminUid}
              globalSearch={globalSearch}
              recharges={recharges}
              focusId={focus?.section === 'recharges' ? focus.id : undefined}
              onClearFocus={clearFocus}
              onZoom={setZoomUrl}
              onToast={onToast}
            />
          )}
          {section === 'withdrawals' && (
            <AdminWithdrawalsView
              lang={lang}
              adminUid={adminUid}
              globalSearch={globalSearch}
              withdrawals={withdrawals}
              focusId={focus?.section === 'withdrawals' ? focus.id : undefined}
              onClearFocus={clearFocus}
              onZoom={setZoomUrl}
              onToast={onToast}
            />
          )}
          {section === 'tasks' && (
            <AdminTasksAuditView
              lang={lang}
              adminUid={adminUid}
              globalSearch={globalSearch}
              tasks={tasks}
              plans={plans}
              submissions={submissions}
              focusId={focus?.section === 'tasks' ? focus.id : undefined}
              onClearFocus={clearFocus}
              onZoom={setZoomUrl}
              onOpenVideos={() => navigate('videos')}
              onToast={onToast}
            />
          )}
          {section === 'videos' && (
            <AdminVideoLinksView
              lang={lang}
              tasks={tasks}
              plans={plans}
              globalSearch={globalSearch}
              onToast={onToast}
            />
          )}
          {section === 'plans' && (
            <AdminPlansView
              lang={lang}
              adminUid={adminUid}
              globalSearch={globalSearch}
              plans={plans}
              planRequests={planRequests}
              onToast={onToast}
            />
          )}
          {section === 'invitations' && (
            <AdminInvitationsView lang={lang} globalSearch={globalSearch} invitations={invitations} />
          )}
          {section === 'notifications' && (
            <AdminNotificationsView
              lang={lang}
              globalSearch={globalSearch}
              notifications={notifications}
              onOpenNotification={handleOpenNotification}
              onToast={onToast}
            />
          )}
          {section === 'settings' && (
            <AdminSettingsView lang={lang} settings={settings} addressLogs={addressLogs} onToast={onToast} />
          )}
          {section === 'logs' && (
            <AdminLogsView lang={lang} globalSearch={globalSearch} logs={adminLogs} />
          )}
        </main>
      </div>

      <ImageLightbox url={zoomUrl} onClose={() => setZoomUrl(null)} />
    </div>
  );
}
