export type Lang = 'pt' | 'en';

export type AvatarKey = 'default' | 'cyan' | 'navy' | 'emerald' | 'slate' | 'coral';
export type ActiveUsdtNetwork = 'BEP20' | 'POL';
export type ActiveUsdtMethod = 'USDT-BEP20' | 'USDT-POL';
export type UsdtNetworkShort = ActiveUsdtNetwork | 'TRC20';
export type UsdtMethod = ActiveUsdtMethod | 'USDT-TRC20';
export type SocialNetwork = 'tiktok' | 'facebook' | 'youtube' | 'instagram';
export type TaskActionType = 'watch_video' | 'visit_site' | 'follow_page';

export type TimestampLike =
  | Date
  | string
  | { toDate?: () => Date; seconds?: number; nanoseconds?: number }
  | null
  | undefined;

export interface KbUser {
  uid: string;
  userCode: string;
  name: string;
  phone: string;
  email: string;
  avatarKey: AvatarKey;
  invitationCode: string;
  invitedBy?: string | null;
  invitedByCode?: string | null;
  ancestorIds: string[];
  currentPlan: string;
  planEffectiveDate: TimestampLike;
  internStartedAt?: TimestampLike;
  internExpiresAt?: TimestampLike;
  completedTasksCount: number;
  approvedTasksCount: number;
  rejectedTasksCount: number;
  hasFundPassword: boolean;
  savedWithdrawNetwork?: UsdtNetworkShort | null;
  savedWithdrawAddress?: string | null;
  role: 'user' | 'admin';
  status: 'active' | 'blocked';
  preferredLanguage: Lang;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface KbWallet {
  userId: string;
  balanceCents: number;
  rechargeBalanceCents?: number;
  vipActivatedDepositCents?: number;
  internLockedCents?: number;
  frozenCents: number;
  totalIncomeCents: number;
  totalFundIncomeCents: number;
  totalInvitationCents: number;
  totalRechargeCents: number;
  totalWithdrawalCents: number;
  lastWithdrawalId?: string | null;
  lastVipTxId?: string | null;
  lastVipSweepTxId?: string | null;
  lastInternUnlockTxId?: string | null;
  updatedAt: TimestampLike;
}

export type TransactionType =
  | 'recharge'
  | 'withdrawal'
  | 'withdrawal_freeze'
  | 'withdrawal_refund'
  | 'task_reward'
  | 'invitation'
  | 'rebate'
  | 'admin_adjust'
  | 'fund_income'
  | 'vip_activation'
  | 'balance_transfer'
  | 'intern_unlock';

export type WalletAccountKind = 'withdrawable' | 'recharge' | 'intern_locked';

export interface KbTransaction {
  id: string;
  userId: string;
  userCode: string;
  type: TransactionType;
  account?: WalletAccountKind | null;
  amountCents: number;
  balanceBeforeCents: number;
  balanceAfterCents: number;
  referenceId: string;
  adminId?: string | null;
  reason: string;
  createdAt: TimestampLike;
}

export interface KbRechargeRequest {
  id: string;
  userId: string;
  userCode: string;
  userName: string;
  userPhone: string;
  amountCents: number;
  amountSentCents: number;
  method: UsdtMethod;
  walletAddressShown: string;
  txHash: string;
  proofImageUrl: string;
  proofSha256: string;
  status: 'pending' | 'approved' | 'rejected';
  adminId?: string | null;
  adminNote?: string | null;
  reviewedAt?: TimestampLike;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface KbWithdrawalRequest {
  id: string;
  userId: string;
  userCode: string;
  userName: string;
  userPhone: string;
  amountCents: number;
  feeCents: number;
  finalAmountCents: number;
  method: UsdtMethod;
  withdrawalAddress: string;
  fundPasswordVerified: boolean;
  freezeTxId: string;
  status: 'pending' | 'sent' | 'rejected';
  adminId?: string | null;
  adminTxHash?: string | null;
  adminProofUrl?: string | null;
  adminProofSha256?: string | null;
  adminNote?: string | null;
  reviewedAt?: TimestampLike;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface KbTask {
  id: string;
  title: string;
  titlePt: string;
  description: string;
  descriptionPt: string;
  network: SocialNetwork;
  actionType: TaskActionType;
  linkUrl: string;
  rewardCents: number;
  planRequired: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface KbTaskOpen {
  id: string;
  userId: string;
  taskId: string;
  dayKey: string;
  openedAt: TimestampLike;
}

export interface KbTaskSubmission {
  id: string;
  userId: string;
  userCode: string;
  userName: string;
  taskId: string;
  taskTitle: string;
  network: SocialNetwork;
  actionType: TaskActionType;
  taskLinkUrl: string;
  dayKey: string;
  rewardCents: number;
  linkOpenedAt: TimestampLike;
  elapsedSeconds: number;
  proofImageUrl: string;
  proofSha256: string;
  rating?: number | null;
  isInternReward?: boolean | null;
  status: 'pending' | 'approved' | 'rejected';
  adminId?: string | null;
  adminNote?: string | null;
  reviewedAt?: TimestampLike;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface KbPlan {
  code: string;
  name: string;
  namePt: string;
  description: string;
  descriptionPt: string;
  dailyTasks: number;
  rewardPerTaskCents: number;
  depositCents?: number;
  durationDays?: number | null;
  requiredCompletedTasks: number;
  inviteRatioL1Bps: number;
  inviteRatioL2Bps: number;
  inviteRatioL3Bps: number;
  rebateRatioL1Bps: number;
  rebateRatioL2Bps: number;
  rebateRatioL3Bps: number;
  sortOrder: number;
  isActive: boolean;
  updatedAt?: TimestampLike;
}

export interface KbPlanRequest {
  id: string;
  userId: string;
  userCode: string;
  userName: string;
  fromPlan: string;
  toPlan: string;
  completedTasksCount: number;
  status: 'pending' | 'approved' | 'rejected';
  adminId?: string | null;
  adminNote?: string | null;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface KbInvitation {
  id: string;
  inviterId: string;
  inviterCode: string;
  inviterName: string;
  inviterL2Id?: string | null;
  inviterL3Id?: string | null;
  ancestorIds: string[];
  invitedUserId: string;
  invitedUserCode: string;
  invitedDisplayName: string;
  invitedPlan: string;
  totalRechargeCents: number;
  rechargeCount: number;
  firstChargeDone: boolean;
  rewardCents: number;
  rewardStatus: 'pending' | 'paid';
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface KbNotification {
  id: string;
  audience: 'user' | 'admins';
  targetUserId?: string | null;
  senderUserId?: string | null;
  type:
    | 'withdrawal_request'
    | 'recharge_request'
    | 'plan_request'
    | 'vip_activated'
    | 'recharge_approved'
    | 'recharge_rejected'
    | 'withdrawal_sent'
    | 'withdrawal_rejected'
    | 'task_approved'
    | 'task_rejected'
    | 'plan_promoted'
    | 'balance_adjusted'
    | 'invitation_reward'
    | 'system';
  title: string;
  titlePt: string;
  message: string;
  messagePt: string;
  data?: Record<string, unknown> | null;
  isRead: boolean;
  createdAt: TimestampLike;
}

export interface KbSettings {
  appName: string;
  announcement: string;
  announcementPt: string;
  minRechargeBep20Cents: number;
  maxRechargeBep20Cents: number;
  minRechargePolCents?: number;
  maxRechargePolCents?: number;
  minRechargeTrc20Cents?: number;
  maxRechargeTrc20Cents?: number;
  minWithdrawalCents: number;
  maxWithdrawalCents: number;
  withdrawalFeeBps: number;
  dailyTaskLimit: number;
  bep20Address: string;
  polAddress?: string;
  trc20Address?: string;
  seeded: boolean;
  updatedAt?: TimestampLike;
}

export interface KbAddressLog {
  id: string;
  network: UsdtNetworkShort;
  oldAddress: string;
  newAddress: string;
  adminId: string;
  adminEmail: string;
  reason: string;
  createdAt: TimestampLike;
}

export interface KbAdminLog {
  id: string;
  adminId: string;
  adminEmail: string;
  action: string;
  targetUserId?: string | null;
  targetUserCode?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
  reason: string;
  ip: string;
  createdAt: TimestampLike;
}

export interface KbSupportMessage {
  id: string;
  userId: string;
  userCode: string;
  userName: string;
  senderRole: 'user' | 'admin';
  body: string;
  createdAt: TimestampLike;
}

export interface KbLuckyClaim {
  id: string;
  userId: string;
  dayKey: string;
  rewardLabel: string;
  status: 'claimed';
  createdAt: TimestampLike;
}

export type UserRoute =
  | { page: 'home' }
  | { page: 'tasks'; network?: SocialNetwork | 'all' }
  | { page: 'plans' }
  | { page: 'plan_detail'; planCode: string }
  | { page: 'team' }
  | { page: 'invitation' }
  | { page: 'wallet' }
  | { page: 'recharge' }
  | { page: 'withdraw' }
  | { page: 'records'; tab?: 'transactions' | 'recharges' | 'withdrawals' | 'income' | 'invitation' | 'today' | 'fund' }
  | { page: 'profile' }
  | { page: 'notifications' }
  | { page: 'ai_robot' }
  | { page: 'lucky_box' }
  | { page: 'info'; topic: InfoTopic };

export type InfoTopic =
  | 'tutorial'
  | 'community'
  | 'cpv'
  | 'whitepaper'
  | 'website'
  | 'help'
  | 'about'
  | 'holiday'
  | 'contract'
  | 'credit'
  | 'benefits'
  | 'legal'
  | 'agent'
  | 'privacy'
  | 'terms';

export type AdminSection =
  | 'dashboard'
  | 'users'
  | 'recharges'
  | 'withdrawals'
  | 'tasks'
  | 'videos'
  | 'plans'
  | 'invitations'
  | 'notifications'
  | 'settings'
  | 'logs';
