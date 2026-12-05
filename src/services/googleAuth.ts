import { getDbClient } from './db/client';

const GOOGLE_REQUEST = 'superpwa_google_request';
const GOOGLE_LINK_USER = 'superpwa_google_link_user';

export function isCollectorDevice() {
  return /zebra|honeywell|datalogic|symbol|enterprisebrowser|\b(?:tc|mc|ck|ct|ec)\d{2}\b/i.test(navigator.userAgent);
}

function getAuth() {
  const auth = getDbClient()?.auth;
  if (!auth) throw new Error('Servidor de autenticação indisponível.');
  return auth;
}

export async function startGoogleAuth(link: boolean) {
  const auth = getAuth();
  const redirect = new URL('/', window.location.origin);
  const options = { redirectTo: redirect.href, queryParams: { prompt: 'select_account' } };
  if (link) {
    const { data, error } = await auth.getUser();
    if (error || !data.user) throw new Error('Entre novamente para vincular sua conta.');
    sessionStorage.setItem(GOOGLE_LINK_USER, data.user.id);
  }

  sessionStorage.setItem(GOOGLE_REQUEST, link ? 'link' : 'recovery');
  try {
    const { error } = link
      ? await auth.linkIdentity({ provider: 'google', options })
      : await auth.signInWithOAuth({ provider: 'google', options });
    if (error) throw error;
  } catch {
    sessionStorage.removeItem(GOOGLE_REQUEST);
    sessionStorage.removeItem(GOOGLE_LINK_USER);
    throw new Error('Não foi possível iniciar a autenticação com Google.');
  }
}

export function hasGoogleCallback() {
  const url = new URL(window.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  return Boolean((url.searchParams.has('code') || url.searchParams.has('error') || fragment.has('error'))
    && sessionStorage.getItem(GOOGLE_REQUEST));
}

export function isGoogleRecoveryCallback() {
  return hasGoogleCallback() && sessionStorage.getItem(GOOGLE_REQUEST) === 'recovery';
}

let callback: ReturnType<typeof exchangeGoogleCallback> | undefined;
export function completeGoogleAuth() {
  return callback ??= exchangeGoogleCallback();
}

async function exchangeGoogleCallback() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  const isLink = sessionStorage.getItem(GOOGLE_REQUEST) === 'link';
  const expectedUser = sessionStorage.getItem(GOOGLE_LINK_USER);
  sessionStorage.removeItem(GOOGLE_REQUEST);
  sessionStorage.removeItem(GOOGLE_LINK_USER);
  window.history.replaceState(window.history.state, '', '/');
  if (!code || (isLink && !expectedUser)) {
    throw new Error('A autenticação com Google não foi concluída. Tente novamente.');
  }
  const auth = getAuth();
  const { data, error } = await auth.exchangeCodeForSession(code);
  if (error || !data.session || !data.user) {
    throw new Error('Não foi possível confirmar a autenticação com Google.');
  }
  if ((isLink && data.user.id !== expectedUser) || !data.user.identities?.some(identity => identity.provider === 'google')) {
    await auth.signOut({ scope: 'local' });
    throw new Error('O Google não foi confirmado para esta conta. Entre novamente.');
  }
  return data.session;
}
