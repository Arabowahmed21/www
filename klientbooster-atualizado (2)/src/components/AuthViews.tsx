import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  Ticket,
  User,
} from 'lucide-react';
import { ASSET_HOME_BANNER } from '../lib/assets';
import {
  FIREBASE_AUTH_PROVIDERS_URL,
  FIREBASE_PROJECT_ID,
  resendVerificationEmail,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signInWithPhone,
  signOutUser,
  signUpWithEmail,
  signUpWithPhone,
} from '../lib/firebase';
import { isPhoneAccountEmail, normalizePhone, phoneFromAccountEmail } from '../lib/phoneAuth';
import { registerUserProfile } from '../lib/firestoreActions';
import { t } from '../lib/i18n';
import type { Lang } from '../types/klientboost';
import { LegalFooterLinks, LegalModal, type LegalDocType } from './LegalDocs';
import { KbLogo, LangToggle } from './SharedUi';

function readRefFromUrl(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    return (params.get('ref') || '').trim().toUpperCase().slice(0, 12);
  } catch {
    return '';
  }
}

function mapAuthError(err: unknown, lang: Lang): { message: string; isOperationNotAllowed: boolean } {
  const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '';
  const rawMsg = err instanceof Error ? err.message : String(err ?? '');

  if (
    code === 'auth/operation-not-allowed' ||
    code === 'auth/admin-restricted-operation' ||
    rawMsg.includes('PASSWORD_LOGIN_DISABLED') ||
    rawMsg.includes('OPERATION_NOT_ALLOWED') ||
    rawMsg.includes('EMAIL_SIGNIN_DISABLED') ||
    rawMsg.includes('ADMIN_ONLY_OPERATION')
  ) {
    return { message: t(lang, 'emailAuthDisabledBody'), isOperationNotAllowed: true };
  }
  if (code === 'auth/invalid-email') {
    return {
      message: lang === 'pt' ? 'Insira um endereço de e-mail válido.' : 'Please enter a valid email address.',
      isOperationNotAllowed: false,
    };
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return { message: '', isOperationNotAllowed: false };
  }
  if (code === 'auth/popup-blocked') {
    return {
      message:
        lang === 'pt'
          ? 'O navegador bloqueou a janela do Google. Permita pop-ups para este site e tente novamente.'
          : 'Your browser blocked the Google sign-in popup. Please allow pop-ups for this site and try again.',
      isOperationNotAllowed: false,
    };
  }
  if (code === 'auth/unauthorized-domain') {
    return {
      message:
        lang === 'pt'
          ? 'Este domínio não está autorizado no Firebase Authentication. Adicione-o em Definições → Domínios autorizados.'
          : 'This domain is not authorized in Firebase Authentication. Add it under Settings → Authorized domains.',
      isOperationNotAllowed: false,
    };
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return {
      message:
        lang === 'pt'
          ? 'Já existe uma conta com este e-mail usando outro método de início de sessão. Tente entrar com Google.'
          : 'An account already exists with this email using a different sign-in method. Try signing in with Google.',
      isOperationNotAllowed: false,
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      message:
        lang === 'pt'
          ? 'Falha de ligação à rede. Verifique a sua internet e tente novamente.'
          : 'Network error. Please check your connection and try again.',
      isOperationNotAllowed: false,
    };
  }
  if (code === 'auth/too-many-requests') {
    return {
      message:
        lang === 'pt'
          ? 'Demasiadas tentativas seguidas. Aguarde alguns minutos e tente novamente.'
          : 'Too many attempts. Please wait a few minutes and try again.',
      isOperationNotAllowed: false,
    };
  }
  if (code === 'auth/email-already-in-use') {
    return {
      message: lang === 'pt' ? 'Este e-mail já está registado.' : 'This email is already registered.',
      isOperationNotAllowed: false,
    };
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return {
      message: lang === 'pt' ? 'E-mail ou palavra-passe incorretos.' : 'Incorrect email or password.',
      isOperationNotAllowed: false,
    };
  }
  if (code === 'auth/weak-password') {
    return {
      message:
        lang === 'pt'
          ? 'A palavra-passe deve ter pelo menos 6 caracteres.'
          : 'Password must be at least 6 characters.',
      isOperationNotAllowed: false,
    };
  }
  return {
    message: rawMsg || (lang === 'pt' ? 'Erro de autenticação.' : 'Authentication failed.'),
    isOperationNotAllowed: false,
  };
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
      <path fill="#4285F4" d="M21.8 12.23c0-.72-.06-1.41-.18-2.08H12v3.94h5.5a4.7 4.7 0 0 1-2.04 3.09v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.51z" />
      <path fill="#34A853" d="M12 22c2.76 0 5.07-.91 6.76-2.47l-3.3-2.56c-.91.61-2.08.97-3.46.97-2.66 0-4.92-1.8-5.73-4.22H2.86v2.64A10.2 10.2 0 0 0 12 22z" />
      <path fill="#FBBC05" d="M6.27 13.72A6.14 6.14 0 0 1 5.95 12c0-.6.11-1.18.32-1.72V7.64H2.86A10.2 10.2 0 0 0 1.8 12c0 1.65.4 3.21 1.06 4.36l3.41-2.64z" />
      <path fill="#EA4335" d="M12 5.96c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.06 2.9 14.76 2 12 2 8.01 2 4.55 4.29 2.86 7.64l3.41 2.64C7.08 7.76 9.34 5.96 12 5.96z" />
    </svg>
  );
}

const INPUT_BASE =
  'w-full min-h-[46px] rounded-xl bg-[#181C27] text-sm text-[#F2F4F8] border border-[#242A38] focus:border-[#22A6C9] focus:bg-[#12151D] outline-none transition-colors';

export function UserAuthView({
  lang,
  onChangeLang,
  onPendingRegistration,
  registeredPhone = null,
}: {
  registeredPhone?: string | null;
  lang: Lang;
  onChangeLang: (next: Lang) => void;
  onPendingRegistration: (draft: { name: string; phone: string; invitationCode: string }) => void;
}) {
  const [mode, setMode] = useState<'login' | 'register'>(() => (!registeredPhone && readRefFromUrl() ? 'register' : 'login'));
  const [name, setName] = useState('');
  const [phone, setPhone] = useState(registeredPhone ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [inviteCode, setInviteCode] = useState(readRefFromUrl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [legalDoc, setLegalDoc] = useState<LegalDocType | null>(null);

  const phoneErrorMessage = (err: unknown): string => {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code === 'auth/email-already-in-use') {
      return lang === 'pt' ? 'Este número de telefone já está registado. Entre na sua conta.' : 'This phone number is already registered. Please sign in.';
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found' || code === 'auth/invalid-login-credentials') {
      return lang === 'pt' ? 'Telefone ou palavra-passe incorrectos.' : 'Incorrect phone number or password.';
    }
    if (code === 'auth/weak-password') {
      return lang === 'pt' ? 'A palavra-passe deve ter pelo menos 6 caracteres.' : 'Password must be at least 6 characters.';
    }
    if (code === 'auth/too-many-requests') {
      return lang === 'pt' ? 'Demasiadas tentativas. Aguarde um pouco e tente novamente.' : 'Too many attempts. Please wait a moment and try again.';
    }
    if (code === 'auth/network-request-failed') {
      return lang === 'pt' ? 'Sem ligação à internet. Tente novamente.' : 'No internet connection. Please try again.';
    }
    return mapAuthError(err, lang).message;
  };

  const readRegistrationFields = (): { name: string; phone: string } => {
    if (name.trim().length < 2) {
      throw new Error(lang === 'pt' ? 'Insira o seu nome completo.' : 'Please enter your full name.');
    }
    const normalized = normalizePhone(phone);
    if (!normalized) {
      throw new Error(lang === 'pt' ? 'Telefone inválido. Exemplo: 923456789' : 'Invalid phone number. Example: 923456789');
    }
    return { name: name.trim(), phone: normalized };
  };

  const handlePhoneSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'register') {
        const fields = readRegistrationFields();
        if (password.length < 6) {
          throw new Error(lang === 'pt' ? 'A palavra-passe deve ter pelo menos 6 caracteres.' : 'Password must be at least 6 characters.');
        }
        onPendingRegistration({
          name: fields.name,
          phone: fields.phone,
          invitationCode: inviteCode.trim().toUpperCase(),
        });
        await signUpWithPhone(fields.phone, password, fields.name);
      } else {
        const normalized = normalizePhone(phone);
        if (!normalized) {
          throw new Error(lang === 'pt' ? 'Telefone inválido. Exemplo: 923456789' : 'Invalid phone number. Example: 923456789');
        }
        await signInWithPhone(normalized, password);
      }
    } catch (err) {
      setError(err instanceof Error && !('code' in err) ? err.message : phoneErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setBusy(true);
    try {
      if (mode === 'register') {
        const fields = readRegistrationFields();
        onPendingRegistration({
          name: fields.name,
          phone: fields.phone,
          invitationCode: inviteCode.trim().toUpperCase(),
        });
      }
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error && !('code' in err) ? err.message : phoneErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError(null);
  };

  return (
    <div className="min-h-screen bg-[#07090D] text-[#F2F4F8] flex justify-center">
      <div className="w-full max-w-[480px] min-h-screen bg-[#0B0D12] sm:border-x sm:border-[#1E2433] flex flex-col">
        <header className="w-full px-4 py-3.5 flex items-center justify-between gap-3 border-b border-[#242A38]">
          <KbLogo size="sm" />
          <div className="flex items-center gap-2.5">
            <LangToggle lang={lang} onChange={onChangeLang} compact />
          </div>
        </header>

        <main className="flex-1 w-full px-4 py-4 space-y-4">
          <section className="relative rounded-2xl overflow-hidden min-h-[132px] flex flex-col justify-between p-5 bg-[#12151D] border border-[#242A38]">
            <img
              src={ASSET_HOME_BANNER}
              alt="KlientBoost visual"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-25 mix-blend-luminosity"
            />
            <div className="absolute inset-0 bg-gradient-to-br from-[#0B0D12]/94 via-[#121724]/86 to-[#1A2135]/78" />

            <div className="relative z-10 space-y-1.5">
              <h1 className="text-2xl font-bold tracking-tight leading-tight text-[#F2F4F8]">
                {t(lang, 'welcomeBanner')}
              </h1>
              <p className="text-xs text-[#9AA3B5] leading-relaxed">
                {t(lang, 'welcomeSub')}
              </p>
            </div>

            <div className="relative z-10 mt-4 pt-3.5 border-t border-[#2A3348] grid grid-cols-3 gap-3">
              <div>
                <p className="font-mono text-sm font-semibold text-[#F2F4F8] tabular-nums">VIP0–VIP5</p>
                <p className="text-[11px] text-[#9AA3B5] mt-0.5">{t(lang, 'plans')}</p>
              </div>
              <div>
                <p className="font-mono text-sm font-semibold text-[#4CC4E3] tabular-nums">USDT</p>
                <p className="text-[11px] text-[#9AA3B5] mt-0.5">BEP20 · POL</p>
              </div>
              <div>
                <p className="font-mono text-sm font-semibold text-[#2DD48F] tabular-nums">100%</p>
                <p className="text-[11px] text-[#9AA3B5] mt-0.5">{lang === 'pt' ? 'Auditoria real' : 'Proof audited'}</p>
              </div>
            </div>
          </section>

          <section className="bg-[#12151D] border border-[#242A38] rounded-2xl p-5 flex flex-col">
            <div className="grid grid-cols-2 p-1 bg-[#181C27] border border-[#242A38] rounded-xl mb-5">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`min-h-[40px] text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                  mode === 'login' ? 'bg-[#23293A] text-[#F2F4F8]' : 'text-[#9AA3B5] hover:text-[#F2F4F8]'
                }`}
              >
                {t(lang, 'signIn')}
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                className={`min-h-[40px] text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                  mode === 'register' ? 'bg-[#23293A] text-[#F2F4F8]' : 'text-[#9AA3B5] hover:text-[#F2F4F8]'
                }`}
              >
                {t(lang, 'register')}
              </button>
            </div>

            {registeredPhone && mode === 'login' && (
              <div className="mb-4 p-3 rounded-xl bg-[#2DD48F]/12 border border-[#2DD48F]/30 text-[#2DD48F] text-xs flex items-start gap-2 leading-relaxed">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <p>
                  {lang === 'pt'
                    ? 'Conta criada com sucesso! Entre com o seu telefone e palavra-passe.'
                    : 'Account created successfully! Sign in with your phone number and password.'}
                </p>
              </div>
            )}

            <form onSubmit={(e) => void handlePhoneSubmit(e)} className="space-y-3.5">
              {mode === 'register' && (
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#9AA3B5]">{t(lang, 'fullName')}</span>
                  <div className="relative">
                    <User className="w-4 h-4 text-[#7C869B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ana Mendes"
                      className={`${INPUT_BASE} pl-10 pr-3.5`}
                    />
                  </div>
                </label>
              )}

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[#9AA3B5]">{t(lang, 'phone')}</span>
                <div className="relative">
                  <Phone className="w-4 h-4 text-[#7C869B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="923456789"
                    className={`${INPUT_BASE} pl-10 pr-3.5`}
                  />
                </div>
              </label>

              <div className="space-y-1">
                <label htmlFor="user-auth-password" className="text-xs font-semibold text-[#9AA3B5]">
                  {t(lang, 'password')}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#7C869B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="user-auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className={`${INPUT_BASE} pl-10 pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? t(lang, 'hidePassword') : t(lang, 'showPassword')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] rounded-lg text-[#7C869B] hover:text-[#F2F4F8] inline-flex items-center justify-center cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {mode === 'register' && (
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#9AA3B5]">{t(lang, 'inviteCodeOpt')}</span>
                  <div className="relative">
                    <Ticket className="w-4 h-4 text-[#7C869B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                      placeholder="KB8X4P2M"
                      maxLength={12}
                      className={`${INPUT_BASE} pl-10 pr-3.5 font-mono uppercase`}
                    />
                  </div>
                </label>
              )}

              {error && (
                <div className="p-3 rounded-xl bg-[#DC3535]/12 border border-[#DC3535]/30 text-[#F87171] text-xs flex items-start gap-2 leading-relaxed">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p>{error}</p>
                </div>
              )}

              {mode === 'register' && (
                <p className="text-[11px] text-[#7C869B] leading-relaxed text-center">
                  {t(lang, 'legalAgreement')}{' '}
                  <button type="button" onClick={() => setLegalDoc('privacy')} className="text-[#4CC4E3] hover:underline cursor-pointer">
                    {t(lang, 'privacyPolicy')}
                  </button>{' '}
                  {lang === 'pt' ? 'e os' : 'and'}{' '}
                  <button type="button" onClick={() => setLegalDoc('terms')} className="text-[#4CC4E3] hover:underline cursor-pointer">
                    {t(lang, 'termsOfUse')}
                  </button>
                  .
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[48px] rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-sm font-bold transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {mode === 'login' ? t(lang, 'signIn') : t(lang, 'register')}
              </button>
            </form>

            <div className="flex items-center gap-3 my-5">
              <span className="h-px flex-1 bg-[#242A38]" />
              <span className="text-xs text-[#7C869B]">{lang === 'pt' ? 'ou' : 'or'}</span>
              <span className="h-px flex-1 bg-[#242A38]" />
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGoogle()}
                className="w-full min-h-[48px] rounded-xl bg-[#F2F4F8] hover:bg-white text-[#0B0D12] text-sm font-bold transition-colors inline-flex items-center justify-center gap-2.5 disabled:opacity-50 cursor-pointer"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <GoogleIcon />}
                <span>{t(lang, 'continueGoogle')}</span>
              </button>
            </div>

            <p className="text-xs text-center text-[#9AA3B5] mt-5">
              {mode === 'login' ? t(lang, 'noAccount') : t(lang, 'haveAccount')}{' '}
              <button
                type="button"
                onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
                className="text-[#4CC4E3] font-semibold hover:underline cursor-pointer"
              >
                {mode === 'login' ? t(lang, 'register') : t(lang, 'signIn')}
              </button>
            </p>
          </section>
        </main>

        <footer className="w-full px-4 py-5">
          <LegalFooterLinks lang={lang} onOpen={setLegalDoc} />
        </footer>
      </div>

      <LegalModal docType={legalDoc} lang={lang} onClose={() => setLegalDoc(null)} />
    </div>
  );
}

export function VerifyEmailView({
  lang,
  email,
  onVerified,
}: {
  lang: Lang;
  email: string;
  onVerified: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const check = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onVerified();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Not verified yet.');
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    setErr(null);
    try {
      await resendVerificationEmail();
      setMsg(lang === 'pt' ? 'E-mail de verificação reenviado.' : 'Verification email resent.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not resend email.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#07090D] flex justify-center">
      <div className="w-full max-w-[480px] min-h-screen bg-[#0B0D12] sm:border-x sm:border-[#1E2433] flex items-center justify-center p-4">
      <div className="w-full bg-[#12151D] border border-[#242A38] rounded-2xl p-6 space-y-5 text-center">
        <div className="w-12 h-12 rounded-xl bg-[#22A6C9]/12 border border-[#22A6C9]/30 text-[#4CC4E3] mx-auto flex items-center justify-center">
          <Mail className="w-6 h-6" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-[#F2F4F8]">{t(lang, 'verifyEmailTitle')}</h1>
          <p className="text-sm text-[#9AA3B5] leading-relaxed">{t(lang, 'verifyEmailBody')}</p>
          <p className="text-xs font-mono font-semibold text-[#F2F4F8]">{email}</p>
        </div>
        {msg && (
          <p className="text-xs text-[#2DD48F] font-medium flex items-center justify-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" /> {msg}
          </p>
        )}
        {err && <p className="text-xs text-[#F87171] font-medium">{err}</p>}
        <div className="space-y-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void check()}
            className="w-full min-h-[46px] rounded-xl bg-[#22A6C9] hover:bg-[#1B8EAD] text-[#071017] text-sm font-bold cursor-pointer disabled:opacity-50"
          >
            {t(lang, 'iveVerified')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void resend()}
            className="w-full min-h-[44px] rounded-xl bg-[#181C27] border border-[#242A38] hover:bg-[#1F2533] text-[#F2F4F8] text-sm font-semibold cursor-pointer disabled:opacity-50"
          >
            {t(lang, 'resendEmail')}
          </button>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="text-xs text-[#9AA3B5] hover:text-[#F2F4F8] font-medium cursor-pointer pt-1"
          >
            {t(lang, 'logout')}
          </button>
        </div>
      </div>
      </div>
    </div>
  );
}

export function CompleteProfileView({
  lang,
  defaultName,
  defaultEmail,
  draft,
  onCompleted,
}: {
  lang: Lang;
  defaultName: string;
  defaultEmail: string;
  draft: { name: string; phone: string; invitationCode: string } | null;
  onCompleted: () => void;
}) {
  const [name, setName] = useState(draft?.name || defaultName || '');
  const phoneAccount = isPhoneAccountEmail(defaultEmail);
  const [phone, setPhone] = useState(phoneAccount ? phoneFromAccountEmail(defaultEmail) : draft?.phone || '');
  const [inviteCode, setInviteCode] = useState(draft?.invitationCode || readRefFromUrl());
  const [fundPassword, setFundPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [legalDoc, setLegalDoc] = useState<LegalDocType | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await registerUserProfile({
        name: name.trim(),
        phone: (phoneAccount ? phoneFromAccountEmail(defaultEmail) : normalizePhone(phone) || phone).trim(),
        invitationCode: inviteCode.trim().toUpperCase(),
        fundPassword: fundPassword.trim(),
        preferredLanguage: lang,
      });
      onCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#07090D] flex justify-center">
      <div className="w-full max-w-[480px] min-h-screen bg-[#0B0D12] sm:border-x sm:border-[#1E2433] flex flex-col items-center justify-center p-4">
      <div className="w-full bg-[#12151D] border border-[#242A38] rounded-2xl p-6 space-y-5">
        <div className="space-y-1.5">
          <KbLogo size="sm" />
          <h1 className="text-xl font-bold text-[#F2F4F8] pt-2">{t(lang, 'completeProfile')}</h1>
          <p className="text-sm text-[#9AA3B5]">{t(lang, 'completeProfileSub')}</p>
          <p className="text-xs font-mono text-[#4CC4E3]">{phoneAccount ? phoneFromAccountEmail(defaultEmail) : defaultEmail}</p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#9AA3B5]">{t(lang, 'fullName')}</span>
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={`${INPUT_BASE} px-3.5`}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#9AA3B5]">{t(lang, 'phone')}</span>
            <input
              type="tel"
              required
              readOnly={phoneAccount}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="923456789"
              className={`${INPUT_BASE} px-3.5 ${phoneAccount ? 'opacity-70' : ''}`}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#9AA3B5]">{t(lang, 'inviteCodeOpt')}</span>
            <input
              type="text"
              maxLength={12}
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
              placeholder="KB8X4P2M"
              className={`${INPUT_BASE} px-3.5 font-mono uppercase`}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-[#9AA3B5]">
              {t(lang, 'fundPassword6')} ({lang === 'pt' ? 'opcional' : 'optional'})
            </span>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={fundPassword}
              onChange={(e) => setFundPassword(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="••••••"
              className={`${INPUT_BASE} px-3.5 font-mono tracking-widest`}
            />
          </label>

          {error && (
            <p className="text-xs text-[#F87171] font-medium bg-[#DC3535]/12 border border-[#DC3535]/30 p-3 rounded-xl">
              {error}
            </p>
          )}

          <p className="text-[11px] text-[#7C869B] leading-relaxed text-center">
            {t(lang, 'legalAgreement')}{' '}
            <button type="button" onClick={() => setLegalDoc('privacy')} className="text-[#4CC4E3] hover:underline cursor-pointer">
              {t(lang, 'privacyPolicy')}
            </button>{' '}
            {lang === 'pt' ? 'e os' : 'and'}{' '}
            <button type="button" onClick={() => setLegalDoc('terms')} className="text-[#4CC4E3] hover:underline cursor-pointer">
              {t(lang, 'termsOfUse')}
            </button>
            .
          </p>

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[48px] rounded-xl bg-[#DC3535] hover:bg-[#B92828] text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {t(lang, 'submit')}
          </button>
        </form>

        <button
          type="button"
          onClick={() => void signOutUser()}
          className="w-full text-xs text-[#9AA3B5] hover:text-[#F2F4F8] cursor-pointer"
        >
          {t(lang, 'logout')}
        </button>

        <div className="pt-2 border-t border-[#242A38]">
          <LegalFooterLinks lang={lang} onOpen={setLegalDoc} />
        </div>
      </div>
      </div>

      <LegalModal docType={legalDoc} lang={lang} onClose={() => setLegalDoc(null)} />
    </div>
  );
}

export function AdminAuthView({
  lang,
  onChangeLang,
  onBackToApp,
  deniedEmail,
}: {
  lang: Lang;
  onChangeLang: (next: Lang) => void;
  onBackToApp: () => void;
  deniedEmail?: string | null;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetMsg, setResetMsg] = useState<string | null>(null);
  const [emailDisabled, setEmailDisabled] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocType | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setResetMsg(null);
    setEmailDisabled(false);
    setBusy(true);
    try {
      await signInWithEmail(email, password);
    } catch (err) {
      const mapped = mapAuthError(err, lang);
      if (mapped.message) setError(mapped.message);
      setEmailDisabled(mapped.isOperationNotAllowed);
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async () => {
    setError(null);
    setResetMsg(null);
    setEmailDisabled(false);
    if (!email.trim() || !email.includes('@')) {
      setError(t(lang, 'enterEmailForReset'));
      return;
    }
    setBusy(true);
    try {
      await sendPasswordReset(email);
      setResetMsg(t(lang, 'resetEmailSent'));
    } catch (err) {
      const mapped = mapAuthError(err, lang);
      if (mapped.message) setError(mapped.message);
      setEmailDisabled(mapped.isOperationNotAllowed);
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setResetMsg(null);
    setEmailDisabled(false);
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const mapped = mapAuthError(err, lang);
      if (mapped.message) setError(mapped.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0D12] text-[#F2F4F8] flex flex-col">
      <header className="w-full max-w-5xl mx-auto px-6 py-5 flex items-center justify-between">
        <KbLogo />
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={onBackToApp}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#9AA3B5] hover:text-[#F2F4F8] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t(lang, 'backToApp')}
          </button>
          <LangToggle lang={lang} onChange={onChangeLang} compact />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-[#12151D] border border-[#242A38] text-[#F2F4F8] rounded-2xl p-7 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="w-11 h-11 rounded-xl bg-[#23293A] border border-[#323A4D] text-[#4CC4E3] flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight pt-1">{t(lang, 'adminLoginTitle')}</h1>
            <p className="text-sm text-[#9AA3B5]">{t(lang, 'adminLoginSub')}</p>
          </div>

          {deniedEmail && (
            <div className="p-3.5 rounded-xl bg-[#DC3535]/12 border border-[#DC3535]/30 text-[#F87171] text-xs space-y-2.5">
              <div className="space-y-1">
                <p className="font-bold text-[#F2F4F8]">{t(lang, 'notAdminError')}</p>
                <p className="font-mono text-[#F87171] break-all">{deniedEmail}</p>
                <p className="text-[#9AA3B5] leading-relaxed">
                  {lang === 'pt'
                    ? 'Escolha a conta Google autorizada como administradora ou termine sessão.'
                    : 'Choose the authorized administrator Google account or sign out.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGoogle()}
                  className="min-h-[36px] px-3 rounded-lg bg-[#F2F4F8] hover:bg-white text-[#0B0D12] text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                >
                  <GoogleIcon />
                  <span>{t(lang, 'switchGoogleAccount')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  className="min-h-[36px] px-3 rounded-lg bg-[#181C27] border border-[#323A4D] hover:bg-[#1F2533] text-[#F2F4F8] text-xs font-semibold cursor-pointer"
                >
                  {t(lang, 'logout')}
                </button>
              </div>
            </div>
          )}

          {/* Primary Google Sign-In at Top */}
          <div className="space-y-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGoogle()}
              className="w-full min-h-[48px] rounded-xl bg-[#F2F4F8] hover:bg-white text-[#0B0D12] text-sm font-bold transition-colors inline-flex items-center justify-center gap-2.5 disabled:opacity-50 cursor-pointer"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <GoogleIcon />}
              <span>{t(lang, 'continueGoogle')}</span>
            </button>
            <p className="text-[11px] text-center text-[#7C869B]">{t(lang, 'useGoogleRecommended')}</p>
          </div>

          <div className="flex items-center gap-3">
            <span className="h-px flex-1 bg-[#242A38]" />
            <span className="text-xs text-[#7C869B]">{t(lang, 'orWithEmail')}</span>
            <span className="h-px flex-1 bg-[#242A38]" />
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#9AA3B5]">{t(lang, 'email')}</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@example.com"
                className={`${INPUT_BASE} px-3.5`}
              />
            </label>
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="admin-auth-password" className="text-xs font-semibold text-[#9AA3B5]">
                  {t(lang, 'password')}
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleResetPassword()}
                  className="text-[11px] font-medium text-[#4CC4E3] hover:underline disabled:opacity-50 cursor-pointer"
                >
                  {t(lang, 'forgotPassword')}
                </button>
              </div>
              <div className="relative">
                <input
                  id="admin-auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className={`${INPUT_BASE} pl-3.5 pr-11`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? t(lang, 'hidePassword') : t(lang, 'showPassword')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] rounded-lg text-[#7C869B] hover:text-[#F2F4F8] inline-flex items-center justify-center cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            {resetMsg && (
              <div className="p-3 rounded-xl bg-[#2DD48F]/12 border border-[#2DD48F]/30 text-[#2DD48F] text-xs flex items-start gap-2 leading-relaxed">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <p>{resetMsg}</p>
              </div>
            )}
            {error && (
              <div className="p-3 rounded-xl bg-[#DC3535]/12 border border-[#DC3535]/30 text-[#F87171] text-xs flex items-start gap-2 leading-relaxed">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1.5">
                  {emailDisabled && <p className="font-bold text-[#F2F4F8]">{t(lang, 'emailAuthDisabledTitle')}</p>}
                  <p>{error}</p>
                  {emailDisabled && (
                    <>
                      <p className="text-[11px] text-[#9AA3B5]">
                        {t(lang, 'emailDisabledConsoleSteps')}{' '}
                        <span className="font-mono text-[#F2F4F8]">({FIREBASE_PROJECT_ID})</span>
                      </p>
                      <a
                        href={FIREBASE_AUTH_PROVIDERS_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#4CC4E3] hover:underline"
                      >
                        <span>{t(lang, 'openFirebaseConsole')}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </>
                  )}
                </div>
              </div>
            )}
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[46px] rounded-xl bg-[#181C27] hover:bg-[#1F2533] border border-[#323A4D] text-[#F2F4F8] text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              {t(lang, 'signIn')}
            </button>
          </form>
        </div>
      </main>

      <footer className="w-full max-w-5xl mx-auto px-6 py-5">
        <LegalFooterLinks lang={lang} onOpen={setLegalDoc} />
      </footer>

      <LegalModal docType={legalDoc} lang={lang} onClose={() => setLegalDoc(null)} />
    </div>
  );
}
