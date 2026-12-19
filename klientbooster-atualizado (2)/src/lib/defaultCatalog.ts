import type {
  KbPlan,
  KbTask,
  KbTaskOpen,
  KbTaskSubmission,
  KbUser,
  Lang,
  SocialNetwork,
  TaskActionType,
} from '../types/klientboost';
import { INTERN_DURATION_DAYS, INTERN_REWARD_CENTS, toMillis } from './format';

export const LEGACY_PLAN_CODES = ['F0', 'F1', 'F2', 'F3', 'F4', 'F5'] as const;

export const SOCIAL_NETWORKS: SocialNetwork[] = ['tiktok', 'facebook', 'youtube', 'instagram'];

export interface SeedPlan {
  code: string;
  name: string;
  namePt: string;
  description: string;
  descriptionPt: string;
  dailyTasks: number;
  rewardPerTaskCents: number;
  depositCents: number;
  durationDays?: number;
  requiredCompletedTasks: number;
  inviteRatioL1Bps: number;
  inviteRatioL2Bps: number;
  inviteRatioL3Bps: number;
  rebateRatioL1Bps: number;
  rebateRatioL2Bps: number;
  rebateRatioL3Bps: number;
  sortOrder: number;
  isActive: boolean;
}

export const DEFAULT_VIP_PLANS: SeedPlan[] = [
  {
    code: 'INTERN',
    name: 'Intern',
    namePt: 'VIP Interno',
    description:
      'Free starter plan (valid 90 days, manual activation once). Includes 1 daily task at USDT 0.10; earnings unlock for withdrawal after 90 days.',
    descriptionPt:
      'Plano inicial gratuito (válido 90 dias, ativação manual única). Inclui 1 tarefa/dia a USDT 0.10; os ganhos são liberados para saque ao fim de 90 dias.',
    dailyTasks: 1,
    rewardPerTaskCents: INTERN_REWARD_CENTS,
    depositCents: 0,
    durationDays: INTERN_DURATION_DAYS,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 500,
    inviteRatioL2Bps: 200,
    inviteRatioL3Bps: 100,
    rebateRatioL1Bps: 300,
    rebateRatioL2Bps: 100,
    rebateRatioL3Bps: 50,
    sortOrder: 0,
    isActive: true,
  },
  {
    code: 'VIP0',
    name: 'VIP0',
    namePt: 'VIP0',
    description:
      'Security deposit USDT 20.00. Unlocks 3 daily tasks at USDT 0.25 each (USDT 0.75/day, USDT 22.50/month, USDT 270.00/year).',
    descriptionPt:
      'Depósito de garantia USDT 20.00. Libera 3 tarefas/dia a USDT 0.25 cada (USDT 0.75/dia, USDT 22.50/mês, USDT 270.00/ano).',
    dailyTasks: 3,
    rewardPerTaskCents: 25,
    depositCents: 2000,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 600,
    inviteRatioL2Bps: 250,
    inviteRatioL3Bps: 100,
    rebateRatioL1Bps: 400,
    rebateRatioL2Bps: 150,
    rebateRatioL3Bps: 50,
    sortOrder: 1,
    isActive: true,
  },
  {
    code: 'VIP1',
    name: 'VIP1',
    namePt: 'VIP1',
    description:
      'Security deposit USDT 50.00. Unlocks 5 daily tasks at USDT 0.35 each (USDT 1.75/day, USDT 52.50/month, USDT 630.00/year).',
    descriptionPt:
      'Depósito de garantia USDT 50.00. Libera 5 tarefas/dia a USDT 0.35 cada (USDT 1.75/dia, USDT 52.50/mês, USDT 630.00/ano).',
    dailyTasks: 5,
    rewardPerTaskCents: 35,
    depositCents: 5000,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 800,
    inviteRatioL2Bps: 300,
    inviteRatioL3Bps: 100,
    rebateRatioL1Bps: 500,
    rebateRatioL2Bps: 200,
    rebateRatioL3Bps: 100,
    sortOrder: 2,
    isActive: true,
  },
  {
    code: 'VIP2',
    name: 'VIP2',
    namePt: 'VIP2',
    description:
      'Security deposit USDT 125.00. Unlocks 10 daily tasks at USDT 0.45 each (USDT 4.50/day, USDT 135.00/month, USDT 1,620.00/year).',
    descriptionPt:
      'Depósito de garantia USDT 125.00. Libera 10 tarefas/dia a USDT 0.45 cada (USDT 4.50/dia, USDT 135.00/mês, USDT 1,620.00/ano).',
    dailyTasks: 10,
    rewardPerTaskCents: 45,
    depositCents: 12500,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 1000,
    inviteRatioL2Bps: 400,
    inviteRatioL3Bps: 200,
    rebateRatioL1Bps: 600,
    rebateRatioL2Bps: 300,
    rebateRatioL3Bps: 150,
    sortOrder: 3,
    isActive: true,
  },
  {
    code: 'VIP3',
    name: 'VIP3',
    namePt: 'VIP3',
    description:
      'Security deposit USDT 350.00. Unlocks 20 daily tasks at USDT 0.65 each (USDT 13.00/day, USDT 390.00/month, USDT 4,680.00/year).',
    descriptionPt:
      'Depósito de garantia USDT 350.00. Libera 20 tarefas/dia a USDT 0.65 cada (USDT 13.00/dia, USDT 390.00/mês, USDT 4,680.00/ano).',
    dailyTasks: 20,
    rewardPerTaskCents: 65,
    depositCents: 35000,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 1200,
    inviteRatioL2Bps: 500,
    inviteRatioL3Bps: 250,
    rebateRatioL1Bps: 800,
    rebateRatioL2Bps: 400,
    rebateRatioL3Bps: 200,
    sortOrder: 4,
    isActive: true,
  },
  {
    code: 'VIP4',
    name: 'VIP4',
    namePt: 'VIP4',
    description:
      'Security deposit USDT 980.00. Unlocks 36 daily tasks at USDT 1.00 each (USDT 36.00/day, USDT 1,080.00/month, USDT 12,960.00/year).',
    descriptionPt:
      'Depósito de garantia USDT 980.00. Libera 36 tarefas/dia a USDT 1.00 cada (USDT 36.00/dia, USDT 1,080.00/mês, USDT 12,960.00/ano).',
    dailyTasks: 36,
    rewardPerTaskCents: 100,
    depositCents: 98000,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 1400,
    inviteRatioL2Bps: 600,
    inviteRatioL3Bps: 300,
    rebateRatioL1Bps: 1000,
    rebateRatioL2Bps: 500,
    rebateRatioL3Bps: 250,
    sortOrder: 5,
    isActive: true,
  },
  {
    code: 'VIP5',
    name: 'VIP5',
    namePt: 'VIP5',
    description:
      'Security deposit USDT 2,300.00. Unlocks 58 daily tasks at USDT 1.40 each (USDT 81.20/day, USDT 2,436.00/month, USDT 29,232.00/year).',
    descriptionPt:
      'Depósito de garantia USDT 2,300.00. Libera 58 tarefas/dia a USDT 1.40 cada (USDT 81.20/dia, USDT 2,436.00/mês, USDT 29,232.00/ano).',
    dailyTasks: 58,
    rewardPerTaskCents: 140,
    depositCents: 230000,
    requiredCompletedTasks: 0,
    inviteRatioL1Bps: 1600,
    inviteRatioL2Bps: 700,
    inviteRatioL3Bps: 350,
    rebateRatioL1Bps: 1200,
    rebateRatioL2Bps: 600,
    rebateRatioL3Bps: 300,
    sortOrder: 6,
    isActive: true,
  },
];

export interface SeedTask {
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
}

export const DEFAULT_SEED_TASKS: SeedTask[] = [
  {
    id: 'task_yt_watch_01',
    title: 'Watch Creator Product Walkthrough',
    titlePt: 'Assistir demonstração de produto do criador',
    description:
      'Open the official YouTube video, watch at least 60 seconds, and upload a clear screenshot showing playback progress.',
    descriptionPt:
      'Abra o vídeo oficial no YouTube, assista pelo menos 60 segundos e envie uma captura nítida mostrando o progresso.',
    network: 'youtube',
    actionType: 'watch_video',
    linkUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 1,
  },
  {
    id: 'task_tt_follow_01',
    title: 'Follow Official TikTok Studio Channel',
    titlePt: 'Seguir canal oficial no TikTok',
    description:
      'Visit the verified TikTok creator profile, tap Follow, and upload a screenshot showing the Following state.',
    descriptionPt:
      'Visite o perfil verificado no TikTok, toque em Seguir e envie a captura mostrando o estado A seguir.',
    network: 'tiktok',
    actionType: 'follow_page',
    linkUrl: 'https://www.tiktok.com/@tiktok',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 2,
  },
  {
    id: 'task_fb_visit_01',
    title: 'Visit Official Campaign Showcase Page',
    titlePt: 'Visitar página oficial da campanha',
    description:
      'Open the official Facebook page, review the pinned announcement post, and upload a screenshot as proof.',
    descriptionPt:
      'Abra a página oficial no Facebook, consulte a publicação fixada e envie uma captura como comprovativo.',
    network: 'facebook',
    actionType: 'visit_site',
    linkUrl: 'https://www.facebook.com/meta',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 3,
  },
  {
    id: 'task_tt_watch_02',
    title: 'Watch Short-Form Launch Clip',
    titlePt: 'Assistir vídeo curto de lançamento',
    description:
      'Open the official TikTok Discover feed, view the featured creator clip for 30+ seconds, and submit proof.',
    descriptionPt:
      'Abra o TikTok, assista ao vídeo em destaque por mais de 30 segundos e envie o comprovativo.',
    network: 'tiktok',
    actionType: 'watch_video',
    linkUrl: 'https://www.tiktok.com/explore',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 4,
  },
  {
    id: 'task_yt_follow_02',
    title: 'Subscribe to Official Brand Channel',
    titlePt: 'Subscrever canal oficial da marca',
    description:
      'Open the official YouTube channel page, follow/subscribe, and upload a screenshot showing your subscription.',
    descriptionPt:
      'Abra o canal oficial no YouTube, subscreva e envie uma captura comprovando a subscrição.',
    network: 'youtube',
    actionType: 'follow_page',
    linkUrl: 'https://www.youtube.com/@YouTube',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 5,
  },
  {
    id: 'task_fb_follow_02',
    title: 'Follow Verified Partner Page',
    titlePt: 'Seguir página oficial de parceiro',
    description:
      'Navigate to the official Facebook partner page, click Follow, and submit a timestamped screenshot.',
    descriptionPt:
      'Aceda à página oficial do parceiro no Facebook, clique em Seguir e envie uma captura com hora visível.',
    network: 'facebook',
    actionType: 'follow_page',
    linkUrl: 'https://www.facebook.com/facebookapp',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 6,
  },
  {
    id: 'task_ig_watch_01',
    title: 'Watch Official Instagram Reel Showcase',
    titlePt: 'Assistir Reel oficial no Instagram',
    description:
      'Open the official Instagram profile, watch a featured public Reel, and upload a clear screenshot as proof.',
    descriptionPt:
      'Abra o perfil oficial no Instagram, assista a um Reel público em destaque e envie uma captura nítida.',
    network: 'instagram',
    actionType: 'watch_video',
    linkUrl: 'https://www.instagram.com/instagram/',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 7,
  },
  {
    id: 'task_yt_visit_03',
    title: 'Visit Official Creators Resource Hub',
    titlePt: 'Visitar portal oficial de criadores',
    description:
      'Browse the official YouTube Creators overview page, read one section, and upload a full screenshot.',
    descriptionPt:
      'Visite a página oficial YouTube Creators, leia uma secção e envie a captura de ecrã completa.',
    network: 'youtube',
    actionType: 'visit_site',
    linkUrl: 'https://www.youtube.com/creators/',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 8,
  },
  {
    id: 'task_tt_visit_03',
    title: 'Visit Official Creator Portal Guide',
    titlePt: 'Visitar guia do portal de criadores',
    description:
      'Open the official TikTok Creator Academy page, scroll through the featured module, and upload proof.',
    descriptionPt:
      'Abra o portal TikTok Creator Academy, percorra o módulo em destaque e envie o comprovativo.',
    network: 'tiktok',
    actionType: 'visit_site',
    linkUrl: 'https://www.tiktok.com/creator-academy',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 9,
  },
  {
    id: 'task_fb_watch_03',
    title: 'Watch Official Community Reel Brief',
    titlePt: 'Assistir vídeo informativo da comunidade',
    description:
      'Open the official Facebook Watch portal, view the featured public video, and submit your screenshot.',
    descriptionPt:
      'Abra o Facebook Watch, assista ao vídeo público em destaque e envie a captura de ecrã.',
    network: 'facebook',
    actionType: 'watch_video',
    linkUrl: 'https://www.facebook.com/watch/',
    rewardCents: 35,
    planRequired: 'VIP0',
    isActive: true,
    sortOrder: 10,
  },
];

export function isPaidVipPlan(plan: KbPlan | null | undefined): boolean {
  return Boolean(
    plan &&
      plan.isActive &&
      typeof plan.depositCents === 'number' &&
      Number.isFinite(plan.depositCents) &&
      plan.depositCents > 0
  );
}

export function hasInternStarted(user: Pick<KbUser, 'internStartedAt' | 'internExpiresAt'> | null | undefined): boolean {
  return toMillis(user?.internStartedAt) > 0 && toMillis(user?.internExpiresAt) > 0;
}

export function getInternUnlockMillis(user: Pick<KbUser, 'internStartedAt' | 'internExpiresAt'> | null | undefined): number {
  const start = toMillis(user?.internStartedAt);
  const end = toMillis(user?.internExpiresAt);
  if (!start || !end) return 0;
  return Math.max(end, start + INTERN_DURATION_DAYS * 86_400_000);
}

export function isInternPlanActive(
  user: Pick<KbUser, 'currentPlan' | 'internStartedAt' | 'internExpiresAt'> | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!user || user.currentPlan !== 'INTERN') return false;
  const start = toMillis(user.internStartedAt);
  const end = toMillis(user.internExpiresAt);
  if (!start || !end) return false;
  return nowMs < end && nowMs < start + INTERN_DURATION_DAYS * 86_400_000;
}

export function hasInternExpired(
  user: Pick<KbUser, 'internStartedAt' | 'internExpiresAt'> | null | undefined,
  nowMs = Date.now()
): boolean {
  const unlockAt = getInternUnlockMillis(user);
  return unlockAt > 0 && nowMs >= unlockAt;
}

export function internDaysRemaining(
  user: Pick<KbUser, 'internStartedAt' | 'internExpiresAt'> | null | undefined,
  nowMs = Date.now()
): number {
  const unlockAt = getInternUnlockMillis(user);
  if (!unlockAt) return INTERN_DURATION_DAYS;
  return Math.max(0, Math.ceil((unlockAt - nowMs) / 86_400_000));
}

export function hasUserActiveTaskPlan(
  user: Pick<KbUser, 'currentPlan' | 'status' | 'internStartedAt' | 'internExpiresAt'> | null | undefined,
  plans: KbPlan[],
  nowMs = Date.now()
): boolean {
  if (!user || user.status !== 'active') return false;
  if (!user.currentPlan || user.currentPlan === 'NONE') return false;
  if ((LEGACY_PLAN_CODES as readonly string[]).includes(user.currentPlan)) return false;
  const plan = plans.find((p) => p.code === user.currentPlan && p.isActive);
  if (!plan) return false;
  if (isPaidVipPlan(plan)) return true;
  if (plan.code === 'INTERN') return isInternPlanActive(user, nowMs);
  return false;
}

export function isTaskEligible(task: KbTask, activePlan: KbPlan, plans: KbPlan[]): boolean {
  if (!task.isActive) return false;
  const req = (task.planRequired || '').trim().toUpperCase();
  if (!req || req === 'NONE' || req === 'F0' || req === 'INTERN') return true;
  if (activePlan.code === 'INTERN' && req === 'VIP0') return true;
  const reqPlan = plans.find((p) => p.code.toUpperCase() === req);
  if (!reqPlan) return true;
  return activePlan.sortOrder >= reqPlan.sortOrder;
}

export function selectDailyTasksForUser(
  allTasks: KbTask[],
  activePlan: KbPlan | null | undefined,
  plans: KbPlan[],
  todaySubs: KbTaskSubmission[],
  todayOpens: KbTaskOpen[]
): KbTask[] {
  if (!activePlan) return [];
  const limit = Math.max(0, Math.round(Number(activePlan.dailyTasks) || 0));
  if (limit === 0) return [];

  const byId = new Map<string, KbTask>();
  for (const task of allTasks) byId.set(task.id, task);

  const chosen: KbTask[] = [];
  const seen = new Set<string>();
  const push = (task: KbTask | undefined) => {
    if (task && !seen.has(task.id) && chosen.length < limit) {
      seen.add(task.id);
      chosen.push(task);
    }
  };

  const sortedSubs = [...todaySubs].sort((a, b) => toMillis(a.createdAt) - toMillis(b.createdAt));
  for (const sub of sortedSubs) push(byId.get(sub.taskId));

  const sortedOpens = [...todayOpens].sort((a, b) => toMillis(a.openedAt) - toMillis(b.openedAt));
  for (const open of sortedOpens) push(byId.get(open.taskId));

  if (chosen.length < limit) {
    const eligible = allTasks
      .filter((t) => !seen.has(t.id) && isTaskEligible(t, activePlan, plans))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
    if (eligible.length > 0) {
      const now = new Date();
      const startOfYear = Date.UTC(now.getUTCFullYear(), 0, 1);
      const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
      const dayOfYear = Math.floor((todayUtc - startOfYear) / 86_400_000);
      const offset = ((dayOfYear % eligible.length) + eligible.length) % eligible.length;
      for (let i = 0; i < eligible.length && chosen.length < limit; i++) {
        push(eligible[(offset + i) % eligible.length]);
      }
    }
  }

  return chosen;
}

export function computePlanEarnings(
  plan: Pick<KbPlan, 'code' | 'dailyTasks' | 'rewardPerTaskCents' | 'depositCents' | 'durationDays'>
) {
  const dailyTasks = Math.max(1, Math.round(Number(plan.dailyTasks) || 0));
  const reward = Math.max(0, Math.round(Number(plan.rewardPerTaskCents) || 0));
  const dailyCents = dailyTasks * reward;
  const isIntern = plan.code === 'INTERN' || (plan.depositCents === 0 && plan.code.toUpperCase() === 'INTERN');
  const durationDays = isIntern ? Math.max(1, Math.round(Number(plan.durationDays) || INTERN_DURATION_DAYS)) : 360;
  const monthlyTasks = isIntern ? dailyTasks * 30 : dailyTasks * 30;
  const annualTasks = isIntern ? 0 : dailyTasks * 360;
  const monthlyCents = isIntern ? dailyCents * 30 : dailyCents * 30;
  const annualCents = isIntern ? 0 : dailyCents * 360;
  const totalTermCents = isIntern ? dailyCents * durationDays : annualCents;
  return { dailyTasks, reward, dailyCents, monthlyTasks, monthlyCents, annualTasks, annualCents, durationDays, totalTermCents };
}

export function detectNetworkFromUrl(rawUrl: string): SocialNetwork | null {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (host.includes('tiktok.com')) return 'tiktok';
    if (host.includes('youtube.com') || host.includes('youtu.be')) return 'youtube';
    if (host.includes('facebook.com') || host.includes('fb.watch') || host.includes('fb.com')) return 'facebook';
    if (host.includes('instagram.com') || host.includes('instagr.am')) return 'instagram';
    return null;
  } catch {
    return null;
  }
}

export function formatPlanLabel(code: string | null | undefined, lang: Lang = 'pt'): string {
  if (!code || code === 'NONE') return lang === 'en' ? 'No VIP' : 'Sem VIP';
  if (code === 'INTERN') return lang === 'en' ? 'Intern' : 'VIP Interno';
  return code;
}
