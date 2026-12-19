import { useEffect, useState, type FormEvent } from 'react';
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Loader2, Send } from 'lucide-react';
import { setFundPassword } from '../lib/firestoreActions';
import { changeLoginPassword, db } from '../lib/firebase';
import { formatDateTime, isValidUsdtAddress, toMillis } from '../lib/format';
import { t } from '../lib/i18n';
import type { ActiveUsdtNetwork, AvatarKey, KbSupportMessage, KbUser, Lang } from '../types/klientboost';
import { Modal, UserAvatar } from './SharedUi';
import { isPhoneAccountEmail } from '../lib/phoneAuth';

const AVATAR_KEYS: AvatarKey[] = ['default', 'cyan', 'navy', 'emerald', 'slate', 'coral'];

export function EditProfileModal({
  open,
  lang,
  user,
  onClose,
  onToast,
}: {
  open: boolean;
  lang: Lang;
  user: KbUser;
  onClose: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [name, setName] = useState(user.name);
  const [avatarKey, setAvatarKey] = useState<AvatarKey>(user.avatarKey);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName(user.name);
    setAvatarKey(user.avatarKey);
  }, [user.name, user.avatarKey, open]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, 'kb_users', user.uid), {
        name: name.trim(),
        avatarKey,
        updatedAt: serverTimestamp(),
      });
      onToast('success', lang === 'pt' ? 'Perfil atualizado.' : 'Profile updated.');
      onClose();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={lang === 'pt' ? 'Editar Perfil' : 'Edit Profile'} maxWidth="max-w-md">
      <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
        <div className="flex items-center gap-3 flex-wrap">
          {AVATAR_KEYS.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setAvatarKey(key)}
              className={`p-1 rounded-full border-2 cursor-pointer ${
                avatarKey === key ? 'border-[#22A6C9]' : 'border-transparent'
              }`}
            >
              <UserAvatar avatarKey={key} name={name} size="lg" />
            </button>
          ))}
        </div>
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-[#F2F4F8]">{t(lang, 'fullName')}</span>
          <input
            type="text"
            required
            minLength={2}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181C27] text-sm outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
          />
        </label>
        <div className="text-xs text-[#9AA3B5] space-y-1 font-mono bg-[#181C27] p-3 rounded-xl">
          <p>ID: {user.userCode}</p>
          {!isPhoneAccountEmail(user.email) && <p>{user.email}</p>}
          <p>{user.phone}</p>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="w-full min-h-[46px] rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {t(lang, 'save')}
        </button>
      </form>
    </Modal>
  );
}

export function ChangeLoginPasswordModal({
  open,
  lang,
  onClose,
  onToast,
}: {
  open: boolean;
  lang: Lang;
  onClose: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await changeLoginPassword(currentPw, newPw);
      setCurrentPw('');
      setNewPw('');
      onToast('success', lang === 'pt' ? 'Senha de login alterada.' : 'Login password updated.');
      onClose();
    } catch (err) {
      onToast(
        'error',
        err instanceof Error
          ? err.message
          : lang === 'pt'
          ? 'Contas Google gerem a senha diretamente na Conta Google.'
          : 'Google sign-in accounts manage passwords via Google Account.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t(lang, 'loginPassword')} maxWidth="max-w-md">
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-[#F2F4F8]">
            {lang === 'pt' ? 'Senha atual' : 'Current password'}
          </span>
          <input
            type="password"
            required
            value={currentPw}
            onChange={(e) => setCurrentPw(e.target.value)}
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181C27] text-sm outline-none"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-[#F2F4F8]">
            {lang === 'pt' ? 'Nova senha (mín. 6 caracteres)' : 'New password (min 6 characters)'}
          </span>
          <input
            type="password"
            required
            minLength={6}
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181C27] text-sm outline-none"
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="w-full min-h-[46px] rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {t(lang, 'submit')}
        </button>
      </form>
    </Modal>
  );
}

export function FundPasswordModal({
  open,
  lang,
  hasExisting,
  onClose,
  onToast,
}: {
  open: boolean;
  lang: Lang;
  hasExisting: boolean;
  onClose: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (newPin !== confirmPin) {
      onToast('error', lang === 'pt' ? 'As senhas de fundos não coincidem.' : 'Fund passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await setFundPassword({
        currentFundPassword: hasExisting ? currentPin : '',
        newFundPassword: newPin,
      });
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      onToast('success', lang === 'pt' ? 'Senha de fundos guardada com encriptação bcrypt.' : '6-digit fund password saved securely.');
      onClose();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update fund password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t(lang, 'fundPassword6')} maxWidth="max-w-md">
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        {hasExisting && (
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#F2F4F8]">
              {lang === 'pt' ? 'Senha de fundos atual' : 'Current 6-digit fund password'}
            </span>
            <input
              type="password"
              inputMode="numeric"
              required
              maxLength={6}
              value={currentPin}
              onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="••••••"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181C27] font-mono tracking-[0.35em] text-sm outline-none"
            />
          </label>
        )}
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-[#F2F4F8]">
            {lang === 'pt' ? 'Nova senha (6 dígitos)' : 'New fund password (6 digits)'}
          </span>
          <input
            type="password"
            inputMode="numeric"
            required
            maxLength={6}
            value={newPin}
            onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="••••••"
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181C27] font-mono tracking-[0.35em] text-sm outline-none"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-[#F2F4F8]">
            {lang === 'pt' ? 'Confirmar nova senha' : 'Confirm new fund password'}
          </span>
          <input
            type="password"
            inputMode="numeric"
            required
            maxLength={6}
            value={confirmPin}
            onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="••••••"
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181C27] font-mono tracking-[0.35em] text-sm outline-none"
          />
        </label>
        <p className="text-xs text-[#9AA3B5]">
          {lang === 'pt'
            ? 'Protegido com bcrypt no servidor. 5 tentativas incorretas bloqueiam por 15 minutos.'
            : 'Hashed with bcrypt on the server. 5 wrong tries trigger a 15-minute lockout.'}
        </p>
        <button
          type="submit"
          disabled={busy || newPin.length !== 6 || confirmPin.length !== 6}
          className="w-full min-h-[46px] rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-sm font-bold disabled:opacity-45 inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {t(lang, 'submit')}
        </button>
      </form>
    </Modal>
  );
}

export function UsdtAccountModal({
  open,
  lang,
  user,
  onClose,
  onToast,
}: {
  open: boolean;
  lang: Lang;
  user: KbUser;
  onClose: () => void;
  onToast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const isLegacyTrc20 = user.savedWithdrawNetwork === 'TRC20';
  const defaultNetwork: ActiveUsdtNetwork = user.savedWithdrawNetwork === 'POL' ? 'POL' : 'BEP20';
  const [network, setNetwork] = useState<ActiveUsdtNetwork>(defaultNetwork);
  const [address, setAddress] = useState(isLegacyTrc20 ? '' : user.savedWithdrawAddress || '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const legacy = user.savedWithdrawNetwork === 'TRC20';
    setNetwork(user.savedWithdrawNetwork === 'POL' ? 'POL' : 'BEP20');
    setAddress(legacy ? '' : user.savedWithdrawAddress || '');
  }, [user.savedWithdrawNetwork, user.savedWithdrawAddress, open]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = address.trim();
    if (!isValidUsdtAddress(network, trimmed)) {
      onToast(
        'error',
        lang === 'pt'
          ? `O endereço ${network === 'POL' ? 'POL (Polygon)' : 'BEP20'} deve começar com 0x seguido de 40 caracteres hexadecimais.`
          : `${network === 'POL' ? 'POL (Polygon)' : 'BEP20'} address must start with 0x followed by 40 hex characters.`
      );
      return;
    }
    setBusy(true);
    try {
      await updateDoc(doc(db, 'kb_users', user.uid), {
        savedWithdrawNetwork: network,
        savedWithdrawAddress: trimmed,
        updatedAt: serverTimestamp(),
      });
      onToast('success', lang === 'pt' ? 'Endereço USDT guardado.' : 'USDT withdrawal address saved.');
      onClose();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save address.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t(lang, 'usdtAccount')} maxWidth="max-w-md">
      <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
        {isLegacyTrc20 && (
          <p className="text-xs text-[#9AA3B5] leading-relaxed">
            {lang === 'pt'
              ? 'A rede TRC-20 foi substituída por POL (Polygon). Escolha BEP20 ou POL (Polygon) e guarde um endereço 0x.'
              : 'TRC-20 was replaced by POL (Polygon). Choose BEP20 or POL (Polygon) and save an 0x address.'}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              { id: 'BEP20' as const, label: 'USDT-BEP20' },
              { id: 'POL' as const, label: 'USDT-POL (Polygon)' },
            ]
          ).map((net) => (
            <button
              key={net.id}
              type="button"
              onClick={() => setNetwork(net.id)}
              className={`min-h-[42px] px-2 rounded-xl text-xs sm:text-sm font-bold border cursor-pointer ${
                network === net.id
                  ? 'border-[#22A6C9] bg-[#22A6C9]/12 text-[#4CC4E3]'
                  : 'border-[#242A38] bg-[#181C27] text-[#9AA3B5]'
              }`}
            >
              {net.label}
            </button>
          ))}
        </div>
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-[#F2F4F8]">
            {lang === 'pt' ? 'Endereço completo' : 'Full wallet address'} ({network === 'POL' ? 'POL Polygon' : 'BEP20'})
          </span>
          <input
            type="text"
            required
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="0x..."
            className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#181C27] font-mono text-xs outline-none border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D]"
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="w-full min-h-[46px] rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {t(lang, 'save')}
        </button>
      </form>
    </Modal>
  );
}

const TELEGRAM_SUPPORT_URL = 'https://t.me/CarolineMasonKB';

export function SupportChatModal({
  open,
  lang,
  user,
  onClose,
}: {
  open: boolean;
  lang: Lang;
  user: KbUser;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<KbSupportMessage[]>([]);
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    const q = query(collection(db, 'kb_support_messages'), where('userId', '==', user.uid), limit(100));
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<KbSupportMessage, 'id'>) }))
          .sort((a, b) => toMillis(a.createdAt) - toMillis(b.createdAt));
        setMessages(list);
      },
      () => {}
    );
  }, [open, user.uid]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    setSending(true);
    try {
      await addDoc(collection(db, 'kb_support_messages'), {
        userId: user.uid,
        userCode: user.userCode,
        userName: user.name,
        senderRole: 'user',
        body: body.trim().slice(0, 1000),
        createdAt: serverTimestamp(),
      });
      setBody('');
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t(lang, 'customerService')} maxWidth="max-w-md">
      <a
        href={TELEGRAM_SUPPORT_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="mb-3 min-h-[44px] w-full rounded-xl bg-[#229ED9] hover:bg-[#1B89BE] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
      >
        <Send className="w-4 h-4" />
        {lang === 'pt' ? 'Suporte no Telegram' : 'Telegram Support'}
      </a>
      <div className="flex flex-col h-[400px]">
        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
          {messages.length === 0 ? (
            <p className="text-xs text-[#9AA3B5] text-center py-10">
              {lang === 'pt'
                ? 'Envie uma mensagem para a equipa de apoio KlientBoost.'
                : 'Send a message to the KlientBoost support team.'}
            </p>
          ) : (
            messages.map((m) => {
              const mine = m.senderRole === 'user';
              return (
                <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm ${
                      mine ? 'bg-[#22A6C9] text-[#071017]' : 'bg-[#181C27] text-[#F2F4F8]'
                    }`}
                  >
                    {m.body}
                  </div>
                  <span className="text-[10px] font-mono text-[#9AA3B5] mt-0.5 tabular-nums">
                    {formatDateTime(m.createdAt, lang)}
                  </span>
                </div>
              );
            })
          )}
        </div>
        <form onSubmit={(e) => void send(e)} className="pt-3 mt-2 border-t border-[#242A38] flex items-center gap-2">
          <input
            type="text"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={lang === 'pt' ? 'Escreva a sua mensagem...' : 'Type your message...'}
            maxLength={1000}
            className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-[#181C27] text-sm outline-none"
          />
          <button
            type="submit"
            disabled={sending || !body.trim()}
            className="min-w-[42px] min-h-[42px] rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] inline-flex items-center justify-center disabled:opacity-45 cursor-pointer"
            aria-label="Send"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </Modal>
  );
}

