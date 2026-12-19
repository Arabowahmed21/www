import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ImagePlus,
  Loader2,
  Trash2,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { uploadProofFile, type UploadedProof } from '../lib/api';
import { ASSET_DEFAULT_AVATAR } from '../lib/assets';
import { copyToClipboard, isSafeProofUrl } from '../lib/format';
import { t } from '../lib/i18n';
import type { AvatarKey, Lang, SocialNetwork } from '../types/klientboost';

export function KbLogo({ size = 'md' }: { inverted?: boolean; size?: 'sm' | 'md' | 'lg' }) {
  const [fallbackStep, setFallbackStep] = useState<0 | 1 | 2>(0);
  const imgH = size === 'sm' ? 'h-7' : size === 'lg' ? 'h-11' : 'h-9';
  const textCls = size === 'sm' ? 'text-base' : size === 'lg' ? 'text-2xl' : 'text-lg';

  if (fallbackStep === 0) {
    return (
      <span className="inline-flex items-center whitespace-nowrap shrink-0 select-none">
        <img
          src="/assets/klientboost-logo.png"
          alt="KlientBoost"
          referrerPolicy="no-referrer"
          onError={() => setFallbackStep(1)}
          className={`${imgH} w-auto object-contain select-none`}
        />
      </span>
    );
  }

  if (fallbackStep === 1) {
    return (
      <span className="inline-flex items-center whitespace-nowrap shrink-0 select-none bg-[#F2F4F8] rounded-md px-1.5 py-0.5">
        <img
          src="/assets/aistudio/image_6e6455de.png"
          alt="KlientBoost"
          referrerPolicy="no-referrer"
          onError={() => setFallbackStep(2)}
          className={`${imgH} w-auto object-contain select-none`}
        />
      </span>
    );
  }

  return (
    <span className={`inline-flex items-center font-display font-bold tracking-tight whitespace-nowrap shrink-0 select-none text-[#F2F4F8] ${textCls}`}>
      Klient<span className="text-[#4CC4E3]">Boost</span>
    </span>
  );
}

const AVATAR_BG: Record<AvatarKey, string> = {
  default: 'bg-[#1F2533] text-[#F2F4F8]',
  cyan: 'bg-[#194E61] text-[#E6F7FC]',
  navy: 'bg-[#23293A] text-[#F2F4F8]',
  emerald: 'bg-[#144B36] text-[#D7F7E9]',
  slate: 'bg-[#363E54] text-[#F2F4F8]',
  coral: 'bg-[#5C3A16] text-[#FDE8C8]',
};

export function UserAvatar({
  avatarKey = 'default',
  name = 'K',
  size = 'md',
}: {
  avatarKey?: AvatarKey;
  name?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const [imgErr, setImgErr] = useState(false);
  const dim =
    size === 'sm'
      ? 'w-8 h-8 text-xs'
      : size === 'lg'
      ? 'w-12 h-12 text-base'
      : size === 'xl'
      ? 'w-16 h-16 text-xl'
      : 'w-10 h-10 text-sm';

  if (avatarKey === 'default' && !imgErr) {
    return (
      <img
        src={ASSET_DEFAULT_AVATAR}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setImgErr(true)}
        className={`${dim} rounded-full object-cover shrink-0 border border-[#323A4D] bg-[#181C27]`}
      />
    );
  }
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('') || 'KB';
  return (
    <span
      className={`${dim} ${AVATAR_BG[avatarKey] || AVATAR_BG.navy} rounded-full inline-flex items-center justify-center font-display font-bold shrink-0 border border-[#323A4D]`}
      aria-label={name}
    >
      {initials}
    </span>
  );
}

export function SocialIcon({ network, className = 'w-6 h-6' }: { network: SocialNetwork; className?: string }) {
  if (network === 'tiktok') {
    return (
      <span
        className={`${className} rounded-lg bg-[#050608] border border-[#2C3344] inline-flex items-center justify-center shrink-0`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" className="w-[62%] h-[62%]" fill="none">
          <path
            d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-2.85v11.4a2.4 2.4 0 1 1-1.7-2.29V9.2a5.26 5.26 0 1 0 4.55 5.2V8.62a7.1 7.1 0 0 0 4.16 1.33V7.14a4.28 4.28 0 0 1-3.1-1.32z"
            fill="#FFFFFF"
          />
        </svg>
      </span>
    );
  }
  if (network === 'facebook') {
    return (
      <span className={`${className} rounded-lg bg-[#1877F2] inline-flex items-center justify-center shrink-0`} aria-hidden="true">
        <svg viewBox="0 0 24 24" className="w-[62%] h-[62%]" fill="none">
          <path
            d="M13.5 21v-7.5h2.5l.4-3h-2.9V8.6c0-.87.24-1.46 1.49-1.46H16.5V4.44A21.3 21.3 0 0 0 14.18 4.3c-2.3 0-3.88 1.4-3.88 3.98v2.22H7.7v3h2.6V21h3.2z"
            fill="#FFFFFF"
          />
        </svg>
      </span>
    );
  }
  if (network === 'instagram') {
    return (
      <span
        className={`${className} rounded-lg bg-gradient-to-tr from-[#F58529] via-[#DD2A7B] to-[#8134AF] inline-flex items-center justify-center shrink-0`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" className="w-[62%] h-[62%]" fill="none" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.5" cy="6.5" r="1" fill="#FFFFFF" stroke="none" />
        </svg>
      </span>
    );
  }
  return (
    <span className={`${className} rounded-lg bg-[#DC2626] inline-flex items-center justify-center shrink-0`} aria-hidden="true">
      <svg viewBox="0 0 24 24" className="w-[62%] h-[62%]" fill="none">
        <path
          d="M21.2 8.2a2.5 2.5 0 0 0-1.76-1.77C17.88 6 12 6 12 6s-5.88 0-7.44.43A2.5 2.5 0 0 0 2.8 8.2 26 26 0 0 0 2.38 12a26 26 0 0 0 .42 3.8 2.5 2.5 0 0 0 1.76 1.77C6.12 18 12 18 12 18s5.88 0 7.44-.43a2.5 2.5 0 0 0 1.76-1.77A26 26 0 0 0 21.62 12a26 26 0 0 0-.42-3.8zM10.1 14.6V9.4L14.6 12l-4.5 2.6z"
          fill="#FFFFFF"
        />
      </svg>
    </span>
  );
}

export function StatusLabel({
  status,
  lang,
  variant = 'default',
}: {
  status: string;
  lang: Lang;
  variant?: 'default' | 'task';
}) {
  if (status === 'approved' || status === 'sent' || status === 'active' || status === 'paid') {
    const label =
      status === 'sent'
        ? t(lang, 'sent')
        : status === 'active'
        ? lang === 'pt'
          ? 'Ativo'
          : 'Active'
        : status === 'paid'
        ? lang === 'pt'
          ? 'Pago'
          : 'Paid'
        : t(lang, 'approved');
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2DD48F] whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'rejected' || status === 'blocked') {
    const label = status === 'blocked' ? (lang === 'pt' ? 'Bloqueado' : 'Blocked') : t(lang, 'rejected');
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F87171] whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  const label = variant === 'task' ? t(lang, 'pendingAudit') : t(lang, 'pending');
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F0B44C] whitespace-nowrap">
      <Clock className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function LangToggle({
  lang,
  onChange,
  compact = false,
}: {
  lang: Lang;
  onChange: (next: Lang) => void;
  compact?: boolean;
}) {
  return (
    <div
      className="inline-flex items-center bg-[#181C27] rounded-lg p-0.5 border border-[#242A38] shrink-0"
      role="group"
      aria-label="Language"
    >
      {(['PT', 'EN'] as const).map((code) => {
        const val = code.toLowerCase() as Lang;
        const active = lang === val;
        return (
          <button
            key={code}
            type="button"
            onClick={() => onChange(val)}
            className={`${compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1 text-xs'} font-bold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              active ? 'bg-[#22A6C9] text-[#071017]' : 'text-[#9AA3B5] hover:text-[#F2F4F8]'
            }`}
          >
            {code}
          </button>
        );
      })}
    </div>
  );
}

export function CopyButton({
  value,
  lang,
  label,
  className = '',
}: {
  value: string;
  lang: Lang;
  label?: string;
  className?: string;
}) {
  const [done, setDone] = useState(false);
  const handleCopy = async () => {
    const ok = await copyToClipboard(value);
    if (ok) {
      setDone(true);
      window.setTimeout(() => setDone(false), 1600);
    }
  };
  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className={`inline-flex items-center gap-1 text-xs font-semibold text-[#4CC4E3] hover:text-[#7AD7EF] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${className}`}
    >
      {done ? <Check className="w-3.5 h-3.5 text-[#2DD48F]" /> : <Copy className="w-3.5 h-3.5" />}
      <span>{done ? t(lang, 'copied') : label ?? t(lang, 'copyAddress')}</span>
    </button>
  );
}

export function ProofUploader({
  lang,
  value,
  onChange,
  label,
  disabled = false,
  onError,
}: {
  lang: Lang;
  value: UploadedProof | null;
  onChange: (next: UploadedProof | null) => void;
  label?: string;
  disabled?: boolean;
  onError?: (msg: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [localErr, setLocalErr] = useState<string | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setLocalErr(null);
    setUploading(true);
    try {
      const uploaded = await uploadProofFile(file);
      if (!uploaded?.url || !isSafeProofUrl(uploaded.url) || typeof uploaded.sha256 !== 'string' || !uploaded.sha256) {
        throw new Error('Upload response was incomplete. Please try again.');
      }
      onChange(uploaded);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed.';
      setLocalErr(msg);
      onError?.(msg);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const validProof =
    value && isSafeProofUrl(value.url) && typeof value.sha256 === 'string' && value.sha256
      ? value
      : null;

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        disabled={disabled || uploading}
        onChange={(e) => void handleFile(e.target.files?.[0])}
        className="hidden"
      />
      {validProof ? (
        <div className="flex items-center gap-3 p-2.5 bg-[#181C27] rounded-xl border border-[#242A38]">
          <img
            src={validProof.url}
            alt="Proof preview"
            referrerPolicy="no-referrer"
            className="w-16 h-16 rounded-lg object-cover border border-[#323A4D] shrink-0 bg-[#0B0D12]"
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[#F2F4F8] truncate">
              {lang === 'pt' ? 'Comprovativo carregado' : 'Screenshot uploaded'}
            </p>
            <p className="text-[11px] font-mono text-[#9AA3B5] truncate tabular-nums">
              SHA-256: {validProof.sha256.slice(0, 16)}...
            </p>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(null)}
            aria-label={t(lang, 'delete')}
            className="min-w-[40px] min-h-[40px] rounded-lg inline-flex items-center justify-center text-[#9AA3B5] hover:text-[#F87171] hover:bg-[#1F2533] transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled || uploading}
          onClick={() => inputRef.current?.click()}
          className="w-full min-h-[84px] px-4 py-4 rounded-xl border border-dashed border-[#384156] bg-[#181C27] hover:border-[#22A6C9] hover:bg-[#1F2533] transition-colors flex flex-col items-center justify-center gap-1.5 text-center disabled:opacity-45 cursor-pointer"
        >
          {uploading ? (
            <>
              <Loader2 className="w-5 h-5 text-[#22A6C9] animate-spin" />
              <span className="text-xs font-medium text-[#9AA3B5]">{t(lang, 'loading')}</span>
            </>
          ) : (
            <>
              <ImagePlus className="w-5 h-5 text-[#4CC4E3]" />
              <span className="text-xs font-semibold text-[#F2F4F8]">{label ?? t(lang, 'uploadProof')}</span>
              <span className="text-[11px] text-[#7C869B]">JPG, PNG, WEBP · max 5 MB</span>
            </>
          )}
        </button>
      )}
      {localErr && <p className="text-xs text-[#F87171] font-medium">{localErr}</p>}
    </div>
  );
}

export function ProofThumbnail({
  src,
  alt,
  onZoom,
  className = 'w-full h-56',
}: {
  src: string;
  alt: string;
  onZoom: (url: string) => void;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (failed || !isSafeProofUrl(src)) {
    return (
      <div className={`${className} rounded-xl bg-[#181C27] border border-[#242A38] flex flex-col items-center justify-center gap-1.5 text-[#9AA3B5] text-xs p-4 text-center`}>
        <XCircle className="w-5 h-5 text-[#7C869B]" />
        <span>Proof image unavailable</span>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onZoom(src)}
      className={`group relative block ${className} rounded-xl overflow-hidden bg-[#0E1118] border border-[#242A38] cursor-zoom-in`}
    >
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-contain"
      />
      <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0B0D12]/85 border border-[#242A38] text-[#F2F4F8] text-xs font-medium opacity-90 group-hover:opacity-100">
        <ZoomIn className="w-3.5 h-3.5" />
        Zoom
      </span>
    </button>
  );
}

export function ImageLightbox({ url, onClose }: { url: string | null; onClose: () => void }) {
  if (!url || !isSafeProofUrl(url)) return null;
  return (
    <div
      className="fixed inset-0 z-[70] bg-[#050609]/92 flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="absolute top-4 right-4 min-w-[44px] min-h-[44px] rounded-full bg-[#181C27] border border-[#323A4D] hover:bg-[#1F2533] text-[#F2F4F8] flex items-center justify-center cursor-pointer"
      >
        <X className="w-5 h-5" />
      </button>
      <img
        src={url}
        alt="Zoomed proof"
        referrerPolicy="no-referrer"
        onClick={(e) => e.stopPropagation()}
        className="max-w-full max-h-[90vh] rounded-xl object-contain bg-[#0E1118]"
      />
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidth = 'max-w-lg',
  zClass = 'z-40',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  maxWidth?: string;
  zClass?: string;
}) {
  if (!open) return null;
  return (
    <div
      className={`fixed inset-0 ${zClass} bg-[#050609]/75 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${maxWidth} bg-[#12151D] rounded-t-2xl sm:rounded-2xl border border-[#242A38] max-h-[92vh] flex flex-col overflow-hidden`}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-[#242A38] shrink-0">
          <h2 className="text-base font-bold text-[#F2F4F8] truncate">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-w-[36px] min-h-[36px] rounded-lg inline-flex items-center justify-center text-[#9AA3B5] hover:text-[#F2F4F8] hover:bg-[#1F2533] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1 text-[#F2F4F8]">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  tone = 'red',
  requireReason = false,
  reasonLabel = 'Reason',
  reasonPlaceholder = '',
  loading = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  tone?: 'red' | 'green' | 'cyan';
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (!open) setReason('');
  }, [open]);
  if (!open) return null;
  const btnCls =
    tone === 'green'
      ? 'bg-[#16C47F] hover:bg-[#12A86C] text-[#051610] font-bold'
      : tone === 'cyan'
      ? 'bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] font-bold'
      : 'bg-[#DC3535] hover:bg-[#B92828] text-white font-bold';
  const canConfirm = !requireReason || reason.trim().length >= 3;

  return (
    <Modal open={open} onClose={onCancel} title={title} maxWidth="max-w-md" zClass="z-[60]">
      <div className="space-y-4">
        <p className="text-sm text-[#9AA3B5] leading-relaxed">{message}</p>
        {requireReason && (
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[#F2F4F8]">
              {reasonLabel} <span className="text-[#F87171]">*</span>
            </label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={reasonPlaceholder}
              className="w-full rounded-xl bg-[#181C27] px-3.5 py-2.5 text-sm text-[#F2F4F8] border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D] outline-none resize-none"
            />
          </div>
        )}
        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              setReason('');
              onCancel();
            }}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#181C27] border border-[#242A38] text-[#F2F4F8] text-sm font-semibold hover:bg-[#1F2533] transition-colors whitespace-nowrap cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading || !canConfirm}
            onClick={() => {
              const r = reason.trim();
              onConfirm(r);
            }}
            className={`min-h-[42px] px-5 py-2 rounded-xl text-sm transition-colors disabled:opacity-45 whitespace-nowrap inline-flex items-center gap-2 cursor-pointer ${btnCls}`}
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export interface ToastItem {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

export function ToastStack({ items, onDismiss }: { items: ToastItem[]; onDismiss: (id: number) => void }) {
  if (items.length === 0) return null;
  return (
    <div className="fixed top-4 right-4 z-[80] flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)] pointer-events-none">
      {items.map((item) => {
        const icon =
          item.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-[#2DD48F] shrink-0" />
          ) : item.kind === 'error' ? (
            <XCircle className="w-4 h-4 text-[#F87171] shrink-0" />
          ) : (
            <Clock className="w-4 h-4 text-[#4CC4E3] shrink-0" />
          );
        return (
          <div
            key={item.id}
            className="pointer-events-auto flex items-start gap-2.5 bg-[#181C27] text-[#F2F4F8] px-4 py-3 rounded-xl border border-[#323A4D] text-sm"
          >
            <span className="mt-0.5">{icon}</span>
            <span className="flex-1 leading-snug">{item.text}</span>
            <button
              type="button"
              onClick={() => onDismiss(item.id)}
              className="text-[#9AA3B5] hover:text-[#F2F4F8] cursor-pointer"
              aria-label="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
