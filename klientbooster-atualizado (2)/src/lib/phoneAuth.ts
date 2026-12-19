// Conta por telefone + palavra-passe, sem SMS: o número vira um "email técnico"
// (ex.: 244923456789@phone.klientboost.app) usado só como identificador no Firebase Auth.
export const PHONE_EMAIL_DOMAIN = 'phone.klientboost.app';

const PHONE_EMAIL_RE = /^[0-9]{8,20}@phone\.klientboost\.app$/i;

/** Normaliza para só dígitos, sem "+" e sem o indicativo 244 (ex.: "+244 923 456 789" -> "923456789"). */
export function normalizePhone(raw: string): string | null {
  let s = raw.trim().replace(/[\s\-().]/g, '');
  if (s.startsWith('00')) s = s.slice(2);
  s = s.replace(/^\+/, '');
  if (!/^[0-9]+$/.test(s)) return null;
  if (s.length === 12 && s.startsWith('244')) s = s.slice(3);
  if (s.length < 8 || s.length > 15) return null;
  return s;
}

export function phoneToEmail(phone: string): string {
  return `${phone.replace(/^\+/, '')}@${PHONE_EMAIL_DOMAIN}`;
}

export function isPhoneAccountEmail(email?: string | null): boolean {
  return Boolean(email && PHONE_EMAIL_RE.test(email));
}

export function phoneFromAccountEmail(email?: string | null): string {
  return isPhoneAccountEmail(email) ? String(email).split('@')[0] : '';
}

/** Conta considerada verificada: email verificado (Google) ou conta por telefone. */
export function isAccountVerified(user: { emailVerified: boolean; email: string | null }): boolean {
  return Boolean(user.emailVerified) || isPhoneAccountEmail(user.email);
}
