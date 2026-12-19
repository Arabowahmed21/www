import { useMemo, useState, type FormEvent } from 'react';
import { deleteDoc, doc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Video,
} from 'lucide-react';
import { detectNetworkFromUrl, formatPlanLabel, SOCIAL_NETWORKS } from '../lib/defaultCatalog';
import { db } from '../lib/firebase';
import { writeAdminLog } from '../lib/firestoreActions';
import { formatDateTime, isSafeHttpsUrl } from '../lib/format';
import { t } from '../lib/i18n';
import type { KbPlan, KbTask, Lang, SocialNetwork, TaskActionType } from '../types/klientboost';
import { ConfirmModal, Modal, SocialIcon, StatusLabel } from './SharedUi';

const NETWORK_LABELS: Record<SocialNetwork, string> = {
  tiktok: 'TikTok',
  facebook: 'Facebook',
  youtube: 'YouTube',
  instagram: 'Instagram',
};

function defaultTitles(network: SocialNetwork, action: TaskActionType) {
  const net = NETWORK_LABELS[network];
  if (action === 'follow_page') {
    return {
      title: `Follow Official ${net} Page`,
      titlePt: `Seguir página oficial no ${net}`,
      description: `Open the official ${net} profile, tap Follow, and upload a screenshot showing the Following state.`,
      descriptionPt: `Abra o perfil oficial no ${net}, toque em Seguir e envie uma captura comprovando que está a seguir.`,
    };
  }
  if (action === 'visit_site') {
    return {
      title: `Visit Official ${net} Campaign`,
      titlePt: `Visitar publicação oficial no ${net}`,
      description: `Open the official ${net} page, review the featured post, and upload a clear screenshot as proof.`,
      descriptionPt: `Abra a página oficial no ${net}, consulte o conteúdo em destaque e envie uma captura nítida.`,
    };
  }
  return {
    title: `Watch Official ${net} Video`,
    titlePt: `Assistir vídeo oficial no ${net}`,
    description: `Open the ${net} video link, watch at least 30 seconds, and upload a clear screenshot showing playback.`,
    descriptionPt: `Abra o link do vídeo no ${net}, assista pelo menos 30 segundos e envie uma captura nítida do ecrã.`,
  };
}

function newTaskId(network: SocialNetwork): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `task_${network.slice(0, 2)}_${Date.now().toString(36)}_${hex}`;
}

export function AdminVideoLinksView({
  lang,
  tasks,
  plans,
  globalSearch,
  onToast,
}: {
  lang: Lang;
  tasks: KbTask[];
  plans: KbPlan[];
  globalSearch: string;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [network, setNetwork] = useState<SocialNetwork>('tiktok');
  const [actionType, setActionType] = useState<TaskActionType>('watch_video');
  const [planRequired, setPlanRequired] = useState('VIP0');
  const [singleUrl, setSingleUrl] = useState('');
  const [titlePt, setTitlePt] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [descPt, setDescPt] = useState('');
  const [bulkUrls, setBulkUrls] = useState('');
  const [autoDetectBulk, setAutoDetectBulk] = useState(true);
  const [detectedHint, setDetectedHint] = useState<SocialNetwork | null>(null);
  const [publishing, setPublishing] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [netFilter, setNetFilter] = useState<SocialNetwork | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Edit / Delete
  const [editing, setEditing] = useState<KbTask | null>(null);
  const [deleting, setDeleting] = useState<KbTask | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const vipPlanOptions = useMemo(() => {
    const activePaid = plans.filter((p) => p.isActive && (p.depositCents ?? 0) > 0).sort((a, b) => a.sortOrder - b.sortOrder);
    if (activePaid.length > 0) return activePaid.map((p) => p.code);
    const activeAny = plans.filter((p) => p.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
    if (activeAny.length > 0) return activeAny.map((p) => p.code);
    return ['VIP0', 'VIP1', 'VIP2', 'VIP3', 'VIP4', 'VIP5'];
  }, [plans]);

  const effectivePlan = vipPlanOptions.includes(planRequired) ? planRequired : vipPlanOptions[0];

  const networkCounts = useMemo(() => {
    const out: Record<SocialNetwork, { active: number; total: number }> = {
      tiktok: { active: 0, total: 0 },
      facebook: { active: 0, total: 0 },
      youtube: { active: 0, total: 0 },
      instagram: { active: 0, total: 0 },
    };
    tasks.forEach((tk) => {
      if (out[tk.network]) {
        out[tk.network].total += 1;
        if (tk.isActive) out[tk.network].active += 1;
      }
    });
    return out;
  }, [tasks]);

  const parsedBulk = useMemo(() => {
    const lines = bulkUrls
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const valid: string[] = [];
    const invalid: string[] = [];
    const seen = new Set<string>();
    for (const line of lines) {
      if (isSafeHttpsUrl(line) && !seen.has(line)) {
        seen.add(line);
        valid.push(line);
      } else if (!seen.has(line)) {
        invalid.push(line);
      }
    }
    return { valid: valid.slice(0, 50), invalid, overflow: Math.max(0, valid.length - 50) };
  }, [bulkUrls]);

  const filteredTasks = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return tasks
      .filter((tk) => {
        if (netFilter !== 'all' && tk.network !== netFilter) return false;
        if (statusFilter === 'active' && !tk.isActive) return false;
        if (statusFilter === 'inactive' && tk.isActive) return false;
        if (!q) return true;
        return (
          tk.title.toLowerCase().includes(q) ||
          tk.titlePt.toLowerCase().includes(q) ||
          tk.linkUrl.toLowerCase().includes(q) ||
          tk.network.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [tasks, search, globalSearch, netFilter, statusFilter]);

  const handleSingleUrlChange = (val: string) => {
    setSingleUrl(val);
    const det = detectNetworkFromUrl(val.trim());
    if (det) {
      setNetwork(det);
      setDetectedHint(det);
    } else {
      setDetectedHint(null);
    }
  };

  const handlePublish = async (e: FormEvent) => {
    e.preventDefault();
    const maxSort = tasks.reduce((m, tk) => Math.max(m, tk.sortOrder || 0), 0);
    const matchedPlan = plans.find((p) => p.code === effectivePlan);
    const baseRewardCents = matchedPlan?.rewardPerTaskCents && matchedPlan.rewardPerTaskCents > 0 ? matchedPlan.rewardPerTaskCents : 35;

    const items: Array<{ url: string; net: SocialNetwork; tEn: string; tPt: string; dEn: string; dPt: string }> = [];

    if (mode === 'single') {
      const cleanUrl = singleUrl.trim();
      if (!isSafeHttpsUrl(cleanUrl)) {
        onToast('error', lang === 'pt' ? 'Insira um link válido começando por https://.' : 'Enter a valid URL starting with https://.');
        return;
      }
      const defs = defaultTitles(network, actionType);
      const finalPt = titlePt.trim().slice(0, 160) || defs.titlePt;
      const finalEn = titleEn.trim().slice(0, 160) || titlePt.trim().slice(0, 160) || defs.title;
      const finalDescPt = descPt.trim().slice(0, 1000) || defs.descriptionPt;
      items.push({
        url: cleanUrl,
        net: network,
        tEn: finalEn.length >= 2 ? finalEn : defs.title,
        tPt: finalPt.length >= 2 ? finalPt : defs.titlePt,
        dEn: descPt.trim().length >= 5 ? descPt.trim().slice(0, 1000) : defs.description,
        dPt: finalDescPt.length >= 5 ? finalDescPt : defs.descriptionPt,
      });
    } else {
      if (parsedBulk.valid.length === 0) {
        onToast('error', lang === 'pt' ? 'Cole pelo menos um link https:// válido.' : 'Paste at least one valid https:// link.');
        return;
      }
      parsedBulk.valid.forEach((url, idx) => {
        const net = (autoDetectBulk ? detectNetworkFromUrl(url) : null) ?? network;
        const defs = defaultTitles(net, actionType);
        const prefix = titlePt.trim().slice(0, 120);
        const suffix = parsedBulk.valid.length > 1 ? ` #${idx + 1}` : '';
        items.push({
          url,
          net,
          tEn: prefix ? `${prefix}${suffix}` : `${defs.title}${suffix}`,
          tPt: prefix ? `${prefix}${suffix}` : `${defs.titlePt}${suffix}`,
          dEn: descPt.trim().length >= 5 ? descPt.trim().slice(0, 1000) : defs.description,
          dPt: descPt.trim().length >= 5 ? descPt.trim().slice(0, 1000) : defs.descriptionPt,
        });
      });
    }

    setPublishing(true);
    try {
      const batch = writeBatch(db);
      items.forEach((item, idx) => {
        const id = newTaskId(item.net);
        batch.set(doc(db, 'kb_tasks', id), {
          title: item.tEn,
          titlePt: item.tPt,
          description: item.dEn,
          descriptionPt: item.dPt,
          network: item.net,
          actionType,
          linkUrl: item.url,
          rewardCents: baseRewardCents,
          planRequired: effectivePlan,
          isActive: true,
          sortOrder: maxSort + idx + 1,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      void writeAdminLog({
        action: 'video_links_published',
        newValue: `${items.length} link(s) (${effectivePlan}+)`,
        reason: `Published ${items.length} video task link(s)`,
      }).catch(() => {});

      setSingleUrl('');
      setTitlePt('');
      setTitleEn('');
      setDescPt('');
      setBulkUrls('');
      setDetectedHint(null);
      onToast(
        'success',
        lang === 'pt'
          ? `${items.length} link(s) publicado(s) e disponível(is) para utilizadores VIP!`
          : `${items.length} link(s) published live for active VIP users!`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not publish video link.');
    } finally {
      setPublishing(false);
    }
  };

  const handleToggleActive = async (task: KbTask) => {
    setBusyId(task.id);
    try {
      await updateDoc(doc(db, 'kb_tasks', task.id), {
        isActive: !task.isActive,
        updatedAt: serverTimestamp(),
      });
      onToast(
        'success',
        !task.isActive
          ? lang === 'pt' ? 'Link ativado.' : 'Link activated.'
          : lang === 'pt' ? 'Link pausado.' : 'Link paused.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusyId(deleting.id);
    try {
      await deleteDoc(doc(db, 'kb_tasks', deleting.id));
      void writeAdminLog({
        action: 'video_link_deleted',
        oldValue: deleting.linkUrl,
        reason: `Deleted video link ${deleting.titlePt}`,
      }).catch(() => {});
      setDeleting(null);
      onToast('success', lang === 'pt' ? 'Link removido.' : 'Link deleted.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Network Summary Counters */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {SOCIAL_NETWORKS.map((net) => {
          const stats = networkCounts[net];
          const active = netFilter === net;
          return (
            <button
              key={net}
              type="button"
              onClick={() => setNetFilter(active ? 'all' : net)}
              className={`bg-[#12151D] rounded-2xl p-4 border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                active ? 'border-[#22A6C9] bg-[#22A6C9]/12' : 'border-[#242A38] hover:border-[#22A6C9]/60'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <SocialIcon network={net} className="w-9 h-9" />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#F2F4F8] truncate">{NETWORK_LABELS[net]}</p>
                  <p className="text-[11px] text-[#9AA3B5] tabular-nums">
                    {stats.active} {lang === 'pt' ? 'ativos' : 'active'} / {stats.total}
                  </p>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Quick Publish Form */}
      <form
        onSubmit={(e) => void handlePublish(e)}
        className="bg-[#12151D] border border-[#242A38] rounded-2xl p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-[#22A6C9]/12 text-[#4CC4E3] flex items-center justify-center shrink-0">
              <Video className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-[#F2F4F8]">
                {lang === 'pt' ? 'Publicar Novos Links de Vídeos' : 'Publish New Video Links'}
              </h2>
              <p className="text-xs text-[#9AA3B5]">
                {lang === 'pt'
                  ? 'Os links publicados ficam visíveis imediatamente para utilizadores com VIP ativo. Sem likes falsos.'
                  : 'Published links appear live immediately for users with an active VIP. No fake likes.'}
              </p>
            </div>
          </div>

          <div className="inline-flex p-1 bg-[#181C27] rounded-xl shrink-0">
            <button
              type="button"
              onClick={() => setMode('single')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
                mode === 'single' ? 'bg-[#23293A] text-[#F2F4F8]' : 'text-[#9AA3B5]'
              }`}
            >
              {lang === 'pt' ? 'Link único' : 'Single link'}
            </button>
            <button
              type="button"
              onClick={() => setMode('bulk')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
                mode === 'bulk' ? 'bg-[#23293A] text-[#F2F4F8]' : 'text-[#9AA3B5]'
              }`}
            >
              {lang === 'pt' ? 'Vários links' : 'Bulk links'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#F2F4F8]">
              {lang === 'pt' ? 'Rede social / Aplicação' : 'Social network / App'}
            </span>
            <select
              value={network}
              onChange={(e) => {
                setNetwork(e.target.value as SocialNetwork);
                setDetectedHint(null);
              }}
              className="w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm font-semibold text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
            >
              {SOCIAL_NETWORKS.map((net) => (
                <option key={net} value={net}>
                  {NETWORK_LABELS[net]}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#F2F4F8]">
              {lang === 'pt' ? 'Tipo de ação real' : 'Real action type'}
            </span>
            <select
              value={actionType}
              onChange={(e) => setActionType(e.target.value as TaskActionType)}
              className="w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm font-semibold text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
            >
              <option value="watch_video">{t(lang, 'watch_video')}</option>
              <option value="visit_site">{t(lang, 'visit_site')}</option>
              <option value="follow_page">{t(lang, 'follow_page')}</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#F2F4F8]">
              {lang === 'pt' ? 'Plano VIP mínimo' : 'Minimum VIP tier'}
            </span>
            <select
              value={effectivePlan}
              onChange={(e) => setPlanRequired(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm font-semibold text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
            >
              {vipPlanOptions.map((code) => (
                <option key={code} value={code}>
                  {formatPlanLabel(code)}
                </option>
              ))}
            </select>
          </label>
        </div>

        {mode === 'single' ? (
          <div className="space-y-3">
            <label className="block space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F2F4F8]">
                  {lang === 'pt' ? 'Link do vídeo / página (https://)' : 'Video / page URL (https://)'}{' '}
                  <span className="text-[#F87171]">*</span>
                </span>
                {detectedHint && (
                  <span className="text-[11px] font-semibold text-[#2DD48F] inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" />
                    {NETWORK_LABELS[detectedHint]} {lang === 'pt' ? 'detetado' : 'detected'}
                  </span>
                )}
              </div>
              <input
                type="url"
                required
                value={singleUrl}
                onChange={(e) => handleSingleUrlChange(e.target.value)}
                placeholder="https://www.tiktok.com/@... ou https://www.youtube.com/watch?v=..."
                className="w-full h-11 px-3.5 rounded-xl bg-[#181C27] font-mono text-xs text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[#9AA3B5]">
                  {lang === 'pt' ? 'Título PT (opcional — auto-preenchido)' : 'Title PT (optional — auto-filled)'}
                </span>
                <input
                  type="text"
                  maxLength={160}
                  value={titlePt}
                  onChange={(e) => setTitlePt(e.target.value)}
                  placeholder={defaultTitles(network, actionType).titlePt}
                  className="w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[#9AA3B5]">
                  {lang === 'pt' ? 'Título EN (opcional — auto-preenchido)' : 'Title EN (optional — auto-filled)'}
                </span>
                <input
                  type="text"
                  maxLength={160}
                  value={titleEn}
                  onChange={(e) => setTitleEn(e.target.value)}
                  placeholder={defaultTitles(network, actionType).title}
                  className="w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#9AA3B5]">
                {lang === 'pt' ? 'Instruções (opcional)' : 'Instructions (optional)'}
              </span>
              <input
                type="text"
                maxLength={1000}
                value={descPt}
                onChange={(e) => setDescPt(e.target.value)}
                placeholder={lang === 'pt' ? defaultTitles(network, actionType).descriptionPt : defaultTitles(network, actionType).description}
                className="w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
              />
            </label>
          </div>
        ) : (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#F2F4F8]">
                {lang === 'pt' ? 'Cole os links (1 por linha, máx. 50)' : 'Paste links (1 per line, max 50)'}{' '}
                <span className="text-[#F87171]">*</span>
              </span>
              <textarea
                rows={5}
                required
                value={bulkUrls}
                onChange={(e) => setBulkUrls(e.target.value)}
                placeholder={'https://www.tiktok.com/@canal/video/123\nhttps://www.youtube.com/watch?v=abc\nhttps://www.instagram.com/reel/xyz/'}
                className="w-full p-3.5 rounded-xl bg-[#181C27] font-mono text-xs text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D] resize-y"
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#F2F4F8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoDetectBulk}
                  onChange={(e) => setAutoDetectBulk(e.target.checked)}
                  className="w-4 h-4 accent-[#22A6C9]"
                />
                {lang === 'pt' ? 'Detetar rede social automaticamente por link' : 'Auto-detect social network per link'}
              </label>
              <div className="text-xs font-mono tabular-nums flex items-center gap-3">
                <span className="text-[#2DD48F] font-semibold">
                  {parsedBulk.valid.length} {lang === 'pt' ? 'válidos' : 'valid'}
                </span>
                {parsedBulk.invalid.length > 0 && (
                  <span className="text-[#F87171] font-semibold">
                    {parsedBulk.invalid.length} {lang === 'pt' ? 'inválidos' : 'invalid'}
                  </span>
                )}
              </div>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#9AA3B5]">
                {lang === 'pt' ? 'Prefixo do título (opcional)' : 'Title prefix (optional)'}
              </span>
              <input
                type="text"
                maxLength={120}
                value={titlePt}
                onChange={(e) => setTitlePt(e.target.value)}
                placeholder={lang === 'pt' ? 'Ex: Campanha Hoje' : 'e.g. Today Campaign'}
                className="w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm text-[#F2F4F8] outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
              />
            </label>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={publishing}
            className="min-h-[42px] px-5 rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-xs sm:text-sm font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            {publishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            {mode === 'single'
              ? lang === 'pt' ? 'Publicar Link' : 'Publish Link'
              : lang === 'pt'
              ? `Publicar ${parsedBulk.valid.length || ''} Link(s)`
              : `Publish ${parsedBulk.valid.length || ''} Link(s)`}
          </button>
        </div>
      </form>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="w-4 h-4 text-[#9AA3B5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={lang === 'pt' ? 'Pesquisar título, link ou rede...' : 'Search title, URL, or network...'}
            className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#12151D] border border-[#242A38] text-sm text-[#F2F4F8] focus:border-[#22A6C9] outline-none"
          />
        </div>
        <select
          value={netFilter}
          onChange={(e) => setNetFilter(e.target.value as SocialNetwork | 'all')}
          className="h-10 px-3 rounded-xl bg-[#12151D] border border-[#242A38] text-xs font-semibold text-[#F2F4F8] outline-none"
        >
          <option value="all">{lang === 'pt' ? 'Todas as redes' : 'All networks'}</option>
          {SOCIAL_NETWORKS.map((net) => (
            <option key={net} value={net}>
              {NETWORK_LABELS[net]}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
          className="h-10 px-3 rounded-xl bg-[#12151D] border border-[#242A38] text-xs font-semibold text-[#F2F4F8] outline-none"
        >
          <option value="all">{t(lang, 'all')}</option>
          <option value="active">{lang === 'pt' ? 'Ativos' : 'Active'}</option>
          <option value="inactive">{lang === 'pt' ? 'Pausados' : 'Paused'}</option>
        </select>
      </div>

      {/* Published Links Table */}
      <div className="bg-[#12151D] border border-[#242A38] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#242A38] bg-[#151924] text-[11px] font-semibold uppercase tracking-wide text-[#9AA3B5]">
                <th className="py-3 px-4">{lang === 'pt' ? 'Rede / Título' : 'Network / Title'}</th>
                <th className="py-3 px-3">Link</th>
                <th className="py-3 px-3">{lang === 'pt' ? 'Ação' : 'Action'}</th>
                <th className="py-3 px-3">{lang === 'pt' ? 'Plano mín.' : 'Min VIP'}</th>
                <th className="py-3 px-3">{t(lang, 'status')}</th>
                <th className="py-3 px-3">{t(lang, 'date')}</th>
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
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5 min-w-[200px]">
                        <SocialIcon network={tk.network} className="w-8 h-8" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#F2F4F8] truncate max-w-[240px]">
                            {lang === 'pt' ? tk.titlePt : tk.title}
                          </p>
                          <p className="text-[11px] text-[#9AA3B5]">{NETWORK_LABELS[tk.network]}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3 max-w-[220px]">
                      {isSafeHttpsUrl(tk.linkUrl) ? (
                        <a
                          href={tk.linkUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-xs text-[#4CC4E3] hover:underline inline-flex items-center gap-1 max-w-[210px] truncate"
                        >
                          <span className="truncate">{tk.linkUrl}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      ) : (
                        <span className="text-xs text-[#9AA3B5]">—</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs text-[#9AA3B5] whitespace-nowrap">{t(lang, tk.actionType)}</td>
                    <td className="py-3 px-3 text-xs font-bold text-[#4CC4E3] whitespace-nowrap">
                      {formatPlanLabel(tk.planRequired)}
                    </td>
                    <td className="py-3 px-3">
                      <StatusLabel status={tk.isActive ? 'active' : 'blocked'} lang={lang} />
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-[#9AA3B5] whitespace-nowrap tabular-nums">
                      {formatDateTime(tk.createdAt, lang)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === tk.id}
                          onClick={() => void handleToggleActive(tk)}
                          className="text-xs font-semibold text-[#4CC4E3] hover:text-[#7AD7EF] cursor-pointer disabled:opacity-40"
                        >
                          {tk.isActive
                            ? lang === 'pt' ? 'Pausar' : 'Pause'
                            : lang === 'pt' ? 'Ativar' : 'Enable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditing(tk)}
                          aria-label={lang === 'pt' ? 'Editar' : 'Edit'}
                          className="p-1.5 rounded-lg text-[#9AA3B5] hover:text-[#F2F4F8] hover:bg-[#1F2533] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleting(tk)}
                          aria-label={t(lang, 'delete')}
                          className="p-1.5 rounded-lg text-[#9AA3B5] hover:text-[#F87171] hover:bg-[#DC3535]/15 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <VideoLinkEditModal
          lang={lang}
          task={editing}
          planOptions={vipPlanOptions}
          onClose={() => setEditing(null)}
          onToast={onToast}
        />
      )}

      <ConfirmModal
        open={Boolean(deleting)}
        title={lang === 'pt' ? 'Remover Link de Vídeo' : 'Delete Video Link'}
        message={
          deleting
            ? lang === 'pt'
              ? `Remover permanentemente "${deleting.titlePt}"?`
              : `Permanently delete "${deleting.title}"?`
            : ''
        }
        confirmLabel={t(lang, 'delete')}
        cancelLabel={t(lang, 'cancel')}
        tone="red"
        loading={Boolean(deleting && busyId === deleting.id)}
        onCancel={() => setDeleting(null)}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}

function VideoLinkEditModal({
  lang,
  task,
  planOptions,
  onClose,
  onToast,
}: {
  lang: Lang;
  task: KbTask;
  planOptions: string[];
  onClose: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [network, setNetwork] = useState<SocialNetwork>(task.network);
  const [actionType, setActionType] = useState<TaskActionType>(task.actionType);
  const [planRequired, setPlanRequired] = useState(
    planOptions.includes(task.planRequired) ? task.planRequired : planOptions[0]
  );
  const [linkUrl, setLinkUrl] = useState(task.linkUrl);
  const [titlePt, setTitlePt] = useState(task.titlePt);
  const [titleEn, setTitleEn] = useState(task.title);
  const [descPt, setDescPt] = useState(task.descriptionPt);
  const [descEn, setDescEn] = useState(task.description);
  const [isActive, setIsActive] = useState(task.isActive);
  const [busy, setBusy] = useState(false);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!isSafeHttpsUrl(linkUrl.trim())) {
      onToast('error', lang === 'pt' ? 'Link inválido (https://).' : 'Invalid URL (https://).');
      return;
    }
    setBusy(true);
    try {
      await updateDoc(doc(db, 'kb_tasks', task.id), {
        network,
        actionType,
        planRequired,
        linkUrl: linkUrl.trim(),
        title: titleEn.trim().slice(0, 160),
        titlePt: titlePt.trim().slice(0, 160),
        description: descEn.trim().slice(0, 1000),
        descriptionPt: descPt.trim().slice(0, 1000),
        isActive,
        updatedAt: serverTimestamp(),
      });
      void writeAdminLog({
        action: 'video_link_updated',
        newValue: linkUrl.trim(),
        reason: `Updated video link ${titlePt.trim()}`,
      }).catch(() => {});
      onToast('success', lang === 'pt' ? 'Link atualizado.' : 'Link updated.');
      onClose();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={lang === 'pt' ? 'Editar Link de Vídeo' : 'Edit Video Link'} maxWidth="max-w-xl">
      <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#F2F4F8]">{t(lang, 'network')}</span>
            <select value={network} onChange={(e) => setNetwork(e.target.value as SocialNetwork)} className="w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm outline-none">
              {SOCIAL_NETWORKS.map((net) => (
                <option key={net} value={net}>{NETWORK_LABELS[net]}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#F2F4F8]">{lang === 'pt' ? 'Ação' : 'Action'}</span>
            <select value={actionType} onChange={(e) => setActionType(e.target.value as TaskActionType)} className="w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm outline-none">
              <option value="watch_video">{t(lang, 'watch_video')}</option>
              <option value="visit_site">{t(lang, 'visit_site')}</option>
              <option value="follow_page">{t(lang, 'follow_page')}</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#F2F4F8]">{lang === 'pt' ? 'Plano mín.' : 'Min VIP'}</span>
            <select value={planRequired} onChange={(e) => setPlanRequired(e.target.value)} className="w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm outline-none">
              {planOptions.map((code) => (
                <option key={code} value={code}>{formatPlanLabel(code)}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-[#F2F4F8]">Link (https://)</span>
          <input type="url" required value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} className="w-full h-10 px-3 rounded-xl bg-[#181C27] font-mono text-xs outline-none" />
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#F2F4F8]">Título (PT)</span>
            <input required minLength={2} maxLength={160} value={titlePt} onChange={(e) => setTitlePt(e.target.value)} className="w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm outline-none" />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#F2F4F8]">Title (EN)</span>
            <input required minLength={2} maxLength={160} value={titleEn} onChange={(e) => setTitleEn(e.target.value)} className="w-full h-10 px-3 rounded-xl bg-[#181C27] text-sm outline-none" />
          </label>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#F2F4F8]">Descrição (PT)</span>
            <textarea rows={2} required minLength={5} maxLength={1000} value={descPt} onChange={(e) => setDescPt(e.target.value)} className="w-full p-2.5 rounded-xl bg-[#181C27] text-xs outline-none resize-none" />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#F2F4F8]">Description (EN)</span>
            <textarea rows={2} required minLength={5} maxLength={1000} value={descEn} onChange={(e) => setDescEn(e.target.value)} className="w-full p-2.5 rounded-xl bg-[#181C27] text-xs outline-none resize-none" />
          </label>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#F2F4F8] cursor-pointer">
          <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="w-4 h-4 accent-[#22A6C9]" />
          {lang === 'pt' ? 'Ativo' : 'Active'}
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="h-10 px-4 rounded-xl bg-[#181C27] text-xs font-semibold cursor-pointer">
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
