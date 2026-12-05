import { getDbClient, getDbConfig } from './db/client';
import { decryptSingleField } from '../utils/encryptionUtils';
import { sanitizeIdentifier, sanitizeText } from '../utils/security';

const LAST_PASSKEY_MATRICULA_KEY = 'superpwa_last_passkey_matricula';
const DEVICE_PASSKEY_INFO_KEY = 'superpwa_passkey_device_info';
const PENDING_PASSKEY_LINK_KEY = 'superpwa_pending_passkey_link';
const PASSKEY_REQUEST_TIMEOUT_MS = 15_000;

export const PUBLIC_PASSKEY_HOST = 'supermercado-pwa.vercel.app';
export const PUBLIC_PASSKEY_APP_URL = `https://${PUBLIC_PASSKEY_HOST}`;

export type PasskeyErrorCode =
  | 'UNSUPPORTED'
  | 'ORIGIN_NOT_AUTHORIZED'
  | 'IFRAME_BLOCKED'
  | 'SESSION_INVALID'
  | 'RP_ID_MISMATCH'
  | 'NO_CREDENTIAL'
  | 'CANCELLED'
  | 'ALREADY_REGISTERED'
  | 'UNKNOWN';

export class PasskeyError extends Error {
  code: PasskeyErrorCode;

  constructor(code: PasskeyErrorCode, message: string) {
    super(message);
    this.name = 'PasskeyError';
    this.code = code;
  }
}

export interface PasskeyDeviceInfo {
  matricula: string;
  linkedAt: string;
}

export interface PasskeyCredentialSummary {
  id: string;
  createdAt?: string;
  deviceName?: string;
  transports?: string[];
}

const b64ToArrayBuffer = (value: string): ArrayBuffer => {
  if (!value || typeof value !== 'string') return new ArrayBuffer(0);
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const raw = atob(padded);
  return Uint8Array.from(raw, c => c.charCodeAt(0)).buffer;
};

const bufferToB64Url = (input: ArrayBuffer | ArrayBufferView): string => {
  const bytes =
    input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};

function serializeRegistrationCredential(credential: PublicKeyCredential): unknown {
  const maybeToJson = credential as PublicKeyCredential & { toJSON?: () => unknown };
  if (typeof maybeToJson.toJSON === 'function') {
    const json = maybeToJson.toJSON();
    if (json && typeof json === 'object') return json;
  }

  const response = credential.response as AuthenticatorAttestationResponse & {
    getTransports?: () => string[];
    getAuthenticatorData?: () => ArrayBuffer;
    getPublicKey?: () => ArrayBuffer | null;
    getPublicKeyAlgorithm?: () => number;
  };

  const responsePayload: Record<string, unknown> = {
    clientDataJSON: bufferToB64Url(response.clientDataJSON),
    attestationObject: bufferToB64Url(response.attestationObject),
  };

  if (typeof response.getTransports === 'function') {
    const transports = response.getTransports();
    if (Array.isArray(transports)) responsePayload.transports = transports;
  }
  if (typeof response.getAuthenticatorData === 'function') {
    const authData = response.getAuthenticatorData();
    if (authData) responsePayload.authenticatorData = bufferToB64Url(authData);
  }
  if (typeof response.getPublicKey === 'function') {
    const pubKey = response.getPublicKey();
    if (pubKey) responsePayload.publicKey = bufferToB64Url(pubKey);
  }
  if (typeof response.getPublicKeyAlgorithm === 'function') {
    responsePayload.publicKeyAlgorithm = response.getPublicKeyAlgorithm();
  }

  return {
    id: credential.id,
    rawId: bufferToB64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment ?? null,
    clientExtensionResults:
      typeof credential.getClientExtensionResults === 'function'
        ? credential.getClientExtensionResults()
        : {},
    response: responsePayload,
  };
}

function serializeAuthenticationCredential(credential: PublicKeyCredential): unknown {
  const maybeToJson = credential as PublicKeyCredential & { toJSON?: () => unknown };
  if (typeof maybeToJson.toJSON === 'function') {
    const json = maybeToJson.toJSON();
    if (json && typeof json === 'object') return json;
  }

  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    id: credential.id,
    rawId: bufferToB64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment ?? null,
    clientExtensionResults:
      typeof credential.getClientExtensionResults === 'function'
        ? credential.getClientExtensionResults()
        : {},
    response: {
      clientDataJSON: bufferToB64Url(response.clientDataJSON),
      authenticatorData: bufferToB64Url(response.authenticatorData),
      signature: bufferToB64Url(response.signature),
      userHandle: response.userHandle ? bufferToB64Url(response.userHandle) : null,
    },
  };
}

function hostMatchesRpId(hostname: string, rpId: string): boolean {
  const cleanHost = hostname.trim().toLowerCase();
  const cleanRpId = rpId.trim().toLowerCase();
  if (!cleanHost || !cleanRpId) return false;
  return cleanHost === cleanRpId || cleanHost.endsWith(`.${cleanRpId}`);
}

function mapCredentialDescriptors(rawList: unknown): PublicKeyCredentialDescriptor[] {
  if (!Array.isArray(rawList)) return [];
  const mapped: PublicKeyCredentialDescriptor[] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as { id?: unknown; type?: unknown; transports?: unknown };
    if (typeof item.id !== 'string' || !item.id) continue;
    const descriptor: PublicKeyCredentialDescriptor = {
      id: b64ToArrayBuffer(item.id),
      type: item.type === 'public-key' || typeof item.type !== 'string' ? 'public-key' : (item.type as PublicKeyCredentialType),
    };
    if (Array.isArray(item.transports)) {
      const validTransports = item.transports.filter(
        (t): t is AuthenticatorTransport => typeof t === 'string' && t.length > 0
      );
      if (validTransports.length > 0) {
        descriptor.transports = validTransports;
      }
    }
    mapped.push(descriptor);
  }
  return mapped;
}

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function supportsPasskeys(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    !!window.PublicKeyCredential &&
    !!navigator.credentials
  );
}

export async function supportsPlatformDeviceUnlock(): Promise<boolean> {
  if (!supportsPasskeys()) return false;
  if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') {
    return true;
  }
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export function getLastPasskeyMatricula(): string {
  try {
    return sanitizeIdentifier(localStorage.getItem(LAST_PASSKEY_MATRICULA_KEY) || '', 64);
  } catch {
    return '';
  }
}

export function setLastPasskeyMatricula(matricula?: string): void {
  try {
    const clean = sanitizeIdentifier(matricula || '', 64);
    if (clean) {
      localStorage.setItem(LAST_PASSKEY_MATRICULA_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
}

export function getPasskeyDeviceInfo(): PasskeyDeviceInfo | null {
  try {
    const raw = localStorage.getItem(DEVICE_PASSKEY_INFO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PasskeyDeviceInfo>;
      const cleanMat = sanitizeIdentifier(parsed?.matricula || '', 64);
      if (cleanMat) {
        return {
          matricula: cleanMat,
          linkedAt: typeof parsed?.linkedAt === 'string' ? parsed.linkedAt : '',
        };
      }
    }
    const legacyMat = getLastPasskeyMatricula();
    return legacyMat ? { matricula: legacyMat, linkedAt: '' } : null;
  } catch {
    return null;
  }
}

export function setPasskeyDeviceInfo(matricula?: string): void {
  const clean = sanitizeIdentifier(matricula || '', 64);
  if (!clean) return;
  try {
    setLastPasskeyMatricula(clean);
    localStorage.setItem(
      DEVICE_PASSKEY_INFO_KEY,
      JSON.stringify({ matricula: clean, linkedAt: new Date().toISOString() })
    );
  } catch {
    // ignore storage errors
  }
}

export function clearLastPasskeyMatricula(): void {
  try {
    localStorage.removeItem(LAST_PASSKEY_MATRICULA_KEY);
    localStorage.removeItem(DEVICE_PASSKEY_INFO_KEY);
  } catch {
    // ignore storage errors
  }
}

export function setPendingPasskeyLink(enabled: boolean): void {
  try {
    if (enabled) sessionStorage.setItem(PENDING_PASSKEY_LINK_KEY, '1');
    else sessionStorage.removeItem(PENDING_PASSKEY_LINK_KEY);
  } catch {
    // ignore storage errors
  }
}

export function consumePendingPasskeyLink(): boolean {
  try {
    const flag = sessionStorage.getItem(PENDING_PASSKEY_LINK_KEY) === '1';
    if (flag) sessionStorage.removeItem(PENDING_PASSKEY_LINK_KEY);
    return flag;
  } catch {
    return false;
  }
}

function mapWebAuthnError(err: unknown, mode: 'create' | 'get'): PasskeyError {
  if (err instanceof PasskeyError) return err;

  if (err instanceof DOMException) {
    const lowerMsg = (err.message || '').toLowerCase();
    if (
      lowerMsg.includes('publickey-credentials') ||
      lowerMsg.includes('permissions policy') ||
      lowerMsg.includes('feature is not enabled')
    ) {
      return new PasskeyError(
        'IFRAME_BLOCKED',
        'O navegador bloqueou o leitor biométrico dentro desta janela incorporada. Abra o aplicativo em uma aba própria ou como app instalado.'
      );
    }

    if (err.name === 'NotAllowedError') {
      if (mode === 'get') {
        return new PasskeyError(
          'NO_CREDENTIAL',
          'Nenhuma chave de acesso foi confirmada neste aparelho. Se ainda não vinculou, entre com matrícula e senha marcando "Vincular chave de acesso".'
        );
      }
      return new PasskeyError(
        'CANCELLED',
        'Confirmação por biometria ou desbloqueio do aparelho cancelada ou expirada.'
      );
    }
    if (err.name === 'InvalidStateError') {
      return new PasskeyError(
        'ALREADY_REGISTERED',
        'Este aparelho já possui uma chave de acesso vinculada a esta conta.'
      );
    }
    if (err.name === 'SecurityError') {
      return new PasskeyError(
        'RP_ID_MISMATCH',
        'Domínio atual não corresponde ao domínio autorizado para a chave de acesso.'
      );
    }
    if (err.name === 'NotSupportedError') {
      return new PasskeyError(
        'UNSUPPORTED',
        'Este navegador ou bloqueio de tela não é compatível com chaves de acesso.'
      );
    }
  }

  return new PasskeyError(
    'UNKNOWN',
    err instanceof Error ? err.message : 'Não foi possível validar o desbloqueio do aparelho.'
  );
}

async function ensureActiveSession(): Promise<string> {
  const db = getDbClient();
  if (!db) throw new PasskeyError('UNKNOWN', 'Servidor indisponível.');

  const { data } = await db.auth.getSession();
  if (data.session?.access_token) {
    const expiresAt = (data.session.expires_at ?? 0) * 1000;
    if (!expiresAt || expiresAt - Date.now() > 30_000) {
      return data.session.access_token;
    }
  }

  const { data: refreshed, error } = await db.auth.refreshSession();
  if (error || !refreshed.session?.access_token) {
    throw new PasskeyError(
      'SESSION_INVALID',
      'Sua sessão de segurança não está ativa no servidor. Entre novamente com matrícula e senha para vincular a chave de acesso.'
    );
  }
  return refreshed.session.access_token;
}

async function invoke(
  action: string,
  data: Record<string, unknown> = {},
  accessToken?: string
): Promise<Record<string, any>> {
  const cfg = getDbConfig();
  if (!cfg.isConfigured || !cfg.url || !cfg.key) {
    throw new PasskeyError('UNKNOWN', 'Servidor de banco de dados não configurado.');
  }

  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const endpoint = `${cfg.url.replace(/\/+$/, '')}/functions/v1/passkey`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PASSKEY_REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    // A função Edge `passkey` libera apenas authorization, apikey e content-type no CORS.
    // Omitir x-client-info evita o bloqueio de preflight OPTIONS nos navegadores.
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.key,
        Authorization: `Bearer ${accessToken || cfg.key}`,
      },
      body: JSON.stringify({ action, ...data }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new PasskeyError(
        'UNKNOWN',
        'Tempo esgotado ao conectar ao serviço de chaves de acesso. Tente novamente.'
      );
    }

    if (currentHost && !hostMatchesRpId(currentHost, PUBLIC_PASSKEY_HOST)) {
      throw new PasskeyError(
        'ORIGIN_NOT_AUTHORIZED',
        `O servidor de chaves de acesso ainda não autorizou o endereço atual (${currentHost}). Acesse pelo endereço publicado (${PUBLIC_PASSKEY_HOST}) ou libere esta origem na função "passkey" do Supabase.`
      );
    }

    throw new PasskeyError(
      'UNKNOWN',
      'Não foi possível conectar ao serviço de chaves de acesso. Verifique sua internet ou tente entrar com matrícula e senha.'
    );
  } finally {
    clearTimeout(timer);
  }

  let payload: Record<string, unknown> | null = null;
  try {
    const text = await response.text();
    if (text) {
      payload = JSON.parse(text) as Record<string, unknown>;
    }
  } catch {
    payload = null;
  }

  const serverError =
    typeof payload?.error === 'string' && payload.error.trim()
      ? payload.error.trim()
      : typeof payload?.message === 'string' && payload.message.trim()
        ? payload.message.trim()
        : undefined;

  if (!response.ok || serverError) {
    if (response.status === 403 || serverError?.toLowerCase().includes('origem')) {
      throw new PasskeyError(
        'ORIGIN_NOT_AUTHORIZED',
        `O servidor de chaves de acesso não autorizou o endereço atual (${currentHost || PUBLIC_PASSKEY_HOST}).`
      );
    }

    if (response.status === 401 || serverError?.toLowerCase().includes('sess')) {
      throw new PasskeyError(
        'SESSION_INVALID',
        'Sessão inválida ou expirada no servidor. Entre novamente com matrícula e senha para continuar.'
      );
    }

    throw new PasskeyError(
      'UNKNOWN',
      serverError || `Erro HTTP ${response.status} na autenticação por chave de acesso.`
    );
  }

  return (payload || {}) as Record<string, any>;
}

export async function registerPasskey(matriculaHint?: string): Promise<void> {
  if (!supportsPasskeys()) {
    throw new PasskeyError('UNSUPPORTED', 'Seu navegador não oferece suporte a chaves de acesso.');
  }

  const accessToken = await ensureActiveSession();

  const { options } = await invoke('register-options', {}, accessToken);
  if (!options?.challenge || !options?.user?.id) {
    throw new PasskeyError('UNKNOWN', 'O servidor não retornou os parâmetros de cadastro da chave.');
  }

  const currentHost = window.location.hostname.toLowerCase();
  const rpId = typeof options.rp?.id === 'string' ? options.rp.id : currentHost;
  if (!hostMatchesRpId(currentHost, rpId)) {
    throw new PasskeyError(
      'RP_ID_MISMATCH',
      `As chaves de acesso do servidor estão configuradas para "${rpId}" e não podem ser registradas em "${currentHost}".`
    );
  }

  const excludeCredentials = mapCredentialDescriptors(options.excludeCredentials);

  const publicKey: PublicKeyCredentialCreationOptions = {
    ...options,
    challenge: b64ToArrayBuffer(options.challenge),
    user: { ...options.user, id: b64ToArrayBuffer(options.user.id) },
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      userVerification: 'required',
      residentKey: 'preferred',
      ...(options.authenticatorSelection || {}),
    },
    excludeCredentials,
  };

  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  } catch (err) {
    throw mapWebAuthnError(err, 'create');
  }

  if (!credential) {
    throw new PasskeyError('CANCELLED', 'Criação da chave cancelada.');
  }

  await invoke('register-verify', { credential: serializeRegistrationCredential(credential) }, accessToken);
  if (matriculaHint) {
    setPasskeyDeviceInfo(matriculaHint);
  }
}

export async function authenticateWithPasskey(
  matriculaHint?: string,
  conditional?: { signal: AbortSignal; claim: () => void },
) {
  if (!supportsPasskeys()) {
    throw new PasskeyError('UNSUPPORTED', 'Este dispositivo não oferece suporte a chaves de acesso.');
  }

  const cleanHint = matriculaHint ? sanitizeIdentifier(matriculaHint, 64) : '';
  const { options } = await invoke(
    'authenticate-options',
    cleanHint ? { matricula: cleanHint } : {}
  );

  if (!options?.challenge) {
    throw new PasskeyError('UNKNOWN', 'O servidor não retornou o desafio de autenticação.');
  }

  const currentHost = window.location.hostname.toLowerCase();
  const rpId = typeof options.rpId === 'string' ? options.rpId : currentHost;
  if (!hostMatchesRpId(currentHost, rpId)) {
    throw new PasskeyError(
      'RP_ID_MISMATCH',
      `As chaves de acesso do servidor estão vinculadas a "${rpId}" e não podem ser usadas em "${currentHost}".`
    );
  }

  const allowCredentials = mapCredentialDescriptors(options.allowCredentials);

  const publicKey: PublicKeyCredentialRequestOptions = {
    ...options,
    challenge: b64ToArrayBuffer(options.challenge),
    userVerification: options.userVerification || 'required',
  };
  if (allowCredentials.length > 0) {
    publicKey.allowCredentials = allowCredentials;
  } else {
    delete publicKey.allowCredentials;
  }

  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.get({
      publicKey,
      mediation: conditional ? 'conditional' : undefined,
      signal: conditional?.signal,
    })) as PublicKeyCredential | null;
  } catch (err) {
    throw mapWebAuthnError(err, 'get');
  }

  if (!credential) {
    throw new PasskeyError('CANCELLED', 'Autenticação cancelada.');
  }

  conditional?.signal.throwIfAborted();
  conditional?.claim();
  const { token_hash } = await invoke('authenticate-verify', {
    credential: serializeAuthenticationCredential(credential),
  });

  const db = getDbClient();
  if (!db || !token_hash) {
    throw new PasskeyError('UNKNOWN', 'Não foi possível criar uma sessão segura.');
  }

  const { data: session, error: authError } = await db.auth.verifyOtp({
    token_hash,
    type: 'magiclink',
  });
  if (authError || !session.user || !session.session) {
    throw new PasskeyError('SESSION_INVALID', 'Não foi possível validar a sessão.');
  }

  const { data: user, error } = await db
    .from('usuarios')
    .select('id,matricula,nome,cargo,setor,loja_id,ativo,primeiro_login,codigo_fornecedor')
    .eq('auth_user_id', session.user.id)
    .eq('ativo', true)
    .maybeSingle();

  if (error || !user) {
    await db.auth.signOut();
    throw new PasskeyError('SESSION_INVALID', 'Conta desativada ou não autorizada.');
  }

  const cargo = String(user.cargo || 'operador').toLowerCase();
  const mappedCargo = cargo.includes('saas')
    ? 'saas_admin'
    : cargo.includes('gerente')
      ? 'gerente'
      : cargo === 'promotor'
        ? 'promotor'
        : 'operador';
  const resolvedMatricula = sanitizeIdentifier(String(user.matricula), 64);
  setPasskeyDeviceInfo(resolvedMatricula);

  return {
    success: true as const,
    token: session.session.access_token,
    user: {
      id: String(user.id),
      matricula: resolvedMatricula,
      nome: decryptSingleField(String(user.nome || '')),
      cargo: mappedCargo,
      cargoCompleto: sanitizeText(String(user.cargo || 'Operador de Loja'), 64),
      setor: sanitizeText(String(user.setor || 'Geral'), 64),
      loja_id: sanitizeIdentifier(String(user.loja_id || ''), 64),
      loja_nome: mappedCargo === 'saas_admin' ? 'Servidor Central SaaS' : '',
      codigo_fornecedor: mappedCargo === 'promotor' ? sanitizeIdentifier(String(user.codigo_fornecedor || ''), 64) : undefined,
      primeiro_login: Boolean(user.primeiro_login),
    },
  };
}

export async function listPasskeyDetails(): Promise<{ count: number; items: PasskeyCredentialSummary[] }> {
  const accessToken = await ensureActiveSession();
  const result = await invoke('list', {}, accessToken);
  const rawList = Array.isArray(result.credentials) ? result.credentials : [];
  const items: PasskeyCredentialSummary[] = rawList.map((entry: Record<string, unknown>, idx: number) => ({
    id: String(entry?.id || entry?.credential_id || `key-${idx + 1}`),
    createdAt: typeof entry?.created_at === 'string' ? entry.created_at : undefined,
    deviceName: typeof entry?.device_name === 'string' ? sanitizeText(entry.device_name, 80) : undefined,
    transports: Array.isArray(entry?.transports)
      ? entry.transports.filter((t): t is string => typeof t === 'string')
      : undefined,
  }));
  return { count: items.length, items };
}

export async function listPasskeys(): Promise<number> {
  const { count } = await listPasskeyDetails();
  return count;
}
