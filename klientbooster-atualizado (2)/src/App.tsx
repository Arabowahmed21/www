import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Loader2 } from 'lucide-react';
import { AdminAppShell } from './components/AdminAppShell';
import {
  CompleteProfileView,
  UserAuthView,
  VerifyEmailView,
} from './components/AuthViews';
import { ErrorBoundary } from './components/ErrorBoundary';
import { KbLogo, ToastStack, type ToastItem } from './components/SharedUi';
import { UserAppShell } from './components/UserAppShell';
import { auth, db, resolveIsAdmin, signOutUser } from './lib/firebase';
import { t } from './lib/i18n';
import type { KbUser, Lang } from './types/klientboost';
import { registerUserProfile } from './lib/firestoreActions';
import { isAccountVerified, isPhoneAccountEmail, phoneFromAccountEmail } from './lib/phoneAuth';

interface RegDraft {
  name: string;
  phone: string;
  invitationCode: string;
}

function readInitialLang(): Lang {
  try {
    const saved = localStorage.getItem('kb_lang');
    if (saved === 'pt' || saved === 'en') return saved;
  } catch {
    // ignore storage errors
  }
  if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('pt')) {
    return 'pt';
  }
  return 'en';
}

function isAdminLocation(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hash.startsWith('#/admin') || window.location.pathname === '/admin';
}

function readDraft(): RegDraft | null {
  try {
    const raw = sessionStorage.getItem('kb_reg_draft');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RegDraft>;
    return {
      name: typeof parsed.name === 'string' ? parsed.name : '',
      phone: typeof parsed.phone === 'string' ? parsed.phone : '',
      invitationCode: typeof parsed.invitationCode === 'string' ? parsed.invitationCode : '',
    };
  } catch {
    return null;
  }
}

export default function App() {
  const [lang, setLang] = useState<Lang>(readInitialLang);
  const [adminMode, setAdminMode] = useState<boolean>(isAdminLocation);
  const [authReady, setAuthReady] = useState(false);
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminChecked, setAdminChecked] = useState(false);
  const [userProfile, setUserProfile] = useState<KbUser | null>(null);
  const [profileChecked, setProfileChecked] = useState(false);
  const [regDraft, setRegDraft] = useState<RegDraft | null>(readDraft);
  const [autoRegistering, setAutoRegistering] = useState(false);
  const [registeredPhone, setRegisteredPhone] = useState<string | null>(null);
  const autoRegTriedRef = useRef(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeqRef = useRef(1);

  const pushToast = useCallback((kind: 'success' | 'error' | 'info', text: string) => {
    const id = toastSeqRef.current++;
    setToasts((prev) => {
      const deduped = prev.filter((item) => !(item.kind === kind && item.text === text));
      return [...deduped.slice(-2), { id, kind, text }];
    });
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    const onHashOrPop = () => setAdminMode(isAdminLocation());
    window.addEventListener('hashchange', onHashOrPop);
    window.addEventListener('popstate', onHashOrPop);
    return () => {
      window.removeEventListener('hashchange', onHashOrPop);
      window.removeEventListener('popstate', onHashOrPop);
    };
  }, []);

  const goAdmin = useCallback(() => {
    window.location.hash = '#/admin';
    setAdminMode(true);
  }, []);

  const backToApp = useCallback(() => {
    if (window.location.pathname === '/admin') {
      window.history.replaceState(null, '', '/');
    } else {
      window.location.hash = '#/';
    }
    setAdminMode(false);
  }, []);

  useEffect(() => {
    let active = true;
    const unsub = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      setFbUser(user);
      setEmailVerified(user ? isAccountVerified(user) : false);
      setAuthReady(true);
      setUserProfile(null);
      setProfileChecked(false);
      if (!user) {
        autoRegTriedRef.current = false;
        setIsAdmin(false);
        setAdminChecked(true);
        return;
      }
      setRegisteredPhone(null);
      setAdminChecked(false);
      void resolveIsAdmin(user.uid, user.email, user.emailVerified).then((flag) => {
        if (!active) return;
        setIsAdmin(flag);
        setAdminChecked(true);
        if (flag) {
          window.location.hash = '#/admin';
          setAdminMode(true);
        }
      });
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    if (!fbUser || !emailVerified || adminMode) {
      return;
    }
    setProfileChecked(false);
    const unsub = onSnapshot(
      doc(db, 'kb_users', fbUser.uid),
      (snap) => {
        if (snap.exists()) {
          const data = { uid: snap.id, ...(snap.data() as Omit<KbUser, 'uid'>) };
          setUserProfile(data);
          if (data.preferredLanguage === 'pt' || data.preferredLanguage === 'en') {
            setLang(data.preferredLanguage);
          }
        } else {
          setUserProfile(null);
        }
        setProfileChecked(true);
      },
      (err) => {
        console.error('Profile listener error:', err.message);
        setUserProfile(null);
        setProfileChecked(true);
      }
    );
    return () => unsub();
  }, [fbUser, emailVerified, adminMode]);

  // Conta nova por telefone: cria o perfil logo a seguir ao registo, termina a sessão e abre o ecrã de login.
  useEffect(() => {
    if (!fbUser || !profileChecked || userProfile || !regDraft || adminMode) return;
    if (!isPhoneAccountEmail(fbUser.email)) return;
    const accountPhone = phoneFromAccountEmail(fbUser.email);
    if (regDraft.phone !== accountPhone || regDraft.name.trim().length < 2) return;
    if (autoRegTriedRef.current) return;
    autoRegTriedRef.current = true;
    setAutoRegistering(true);
    void (async () => {
      try {
        await registerUserProfile({
          name: regDraft.name,
          phone: regDraft.phone,
          invitationCode: regDraft.invitationCode,
          preferredLanguage: lang,
        });
        setRegDraft(null);
        try {
          sessionStorage.removeItem('kb_reg_draft');
        } catch {
          // ignore storage errors
        }
        setRegisteredPhone(accountPhone);
        await signOutUser();
        setUserProfile(null);
        setIsAdmin(false);
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : lang === 'pt' ? 'Não foi possível concluir o registo.' : 'Could not complete registration.');
      } finally {
        setAutoRegistering(false);
      }
    })();
  }, [fbUser, profileChecked, userProfile, regDraft, adminMode, lang, pushToast]);

  const handleChangeLang = useCallback(
    (next: Lang) => {
      setLang(next);
      try {
        localStorage.setItem('kb_lang', next);
      } catch {
        // ignore storage errors
      }
      if (fbUser && emailVerified && userProfile && userProfile.status === 'active') {
        updateDoc(doc(db, 'kb_users', fbUser.uid), {
          preferredLanguage: next,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    },
    [fbUser, emailVerified, userProfile]
  );

  const handlePendingRegistration = useCallback((draft: RegDraft) => {
    setRegDraft(draft);
    try {
      sessionStorage.setItem('kb_reg_draft', JSON.stringify(draft));
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleRegistrationCompleted = useCallback(() => {
    setRegDraft(null);
    try {
      sessionStorage.removeItem('kb_reg_draft');
    } catch {
      // ignore storage errors
    }
    pushToast('success', lang === 'pt' ? 'Conta KlientBoost ativada!' : 'KlientBoost account activated!');
  }, [lang, pushToast]);

  const handleCheckVerified = useCallback(async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    const refreshed = auth.currentUser;
    if (!isAccountVerified(refreshed)) {
      throw new Error(
        lang === 'pt'
          ? 'O e-mail ainda não foi verificado. Abra o link enviado para a sua caixa de entrada.'
          : 'Email is not verified yet. Please click the link sent to your inbox.'
      );
    }
    await refreshed.getIdToken(true);
    setEmailVerified(true);
    const flag = await resolveIsAdmin(refreshed.uid, refreshed.email, true);
    setIsAdmin(flag);
    setAdminChecked(true);
  }, [lang]);

  useEffect(() => {
    if (authReady && adminChecked && adminMode && !isAdmin) {
      backToApp();
    }
  }, [authReady, adminChecked, adminMode, isAdmin, backToApp]);

  const handleLogout = useCallback(() => {
    void signOutUser().then(() => {
      setUserProfile(null);
      setIsAdmin(false);
    });
  }, []);

  const renderSplash = () => (
    <div className="min-h-screen bg-[#0B0D12] flex flex-col items-center justify-center gap-4 p-6">
      <KbLogo size="lg" />
      <div className="inline-flex items-center gap-2 text-xs font-medium text-[#9AA3B5]">
        <Loader2 className="w-4 h-4 text-[#22A6C9] animate-spin" />
        <span>{t(lang, 'loading')}</span>
      </div>
    </div>
  );

  let content = renderSplash();

  if (authReady && adminChecked) {
    if (adminMode && fbUser && emailVerified && isAdmin) {
      content = (
        <AdminAppShell
          adminUid={fbUser.uid}
          adminEmail={fbUser.email || ''}
          lang={lang}
          onChangeLang={handleChangeLang}
          onBackToApp={backToApp}
          onLogout={handleLogout}
          onToast={pushToast}
        />
      );
    } else if (!fbUser) {
      content = (
        <UserAuthView
          key={registeredPhone ?? 'auth'}
          registeredPhone={registeredPhone}
          lang={lang}
          onChangeLang={handleChangeLang}
          onPendingRegistration={handlePendingRegistration}
        />
      );
    } else if (!emailVerified) {
      content = (
        <VerifyEmailView
          lang={lang}
          email={fbUser.email || ''}
          onVerified={handleCheckVerified}
        />
      );
    } else if (!profileChecked || autoRegistering) {
      content = renderSplash();
    } else if (!userProfile) {
      content = (
        <CompleteProfileView
          lang={lang}
          defaultName={fbUser.displayName || ''}
          defaultEmail={fbUser.email || ''}
          draft={regDraft}
          onCompleted={handleRegistrationCompleted}
        />
      );
    } else {
      content = (
        <UserAppShell
          uid={fbUser.uid}
          isAdmin={isAdmin}
          lang={lang}
          userProfile={userProfile}
          onChangeLang={handleChangeLang}
          onLogout={handleLogout}
          onGoAdmin={goAdmin}
          onToast={pushToast}
        />
      );
    }
  }

  return (
    <ErrorBoundary>
      {content}
      <ToastStack items={toasts} onDismiss={dismissToast} />
    </ErrorBoundary>
  );
}
