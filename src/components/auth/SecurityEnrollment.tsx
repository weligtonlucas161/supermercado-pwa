import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Clock,
  Fingerprint,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import { getDbClient } from '../../services/db/client';
import { startGoogleAuth, isCollectorDevice } from '../../services/googleAuth';
import { listPasskeys, registerPasskey, supportsPasskeys } from '../../services/passkeyService';

function GoogleMark() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.58-5.15 3.58-8.83Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.87-3c-1.07.72-2.45 1.15-4.08 1.15-3.14 0-5.8-2.12-6.75-4.97H1.25v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.25 14.27A7.2 7.2 0 0 1 4.87 12c0-.79.14-1.56.38-2.27V6.64H1.25A12 12 0 0 0 0 12c0 1.94.46 3.77 1.25 5.36l4-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.23 0 12 0A12 12 0 0 0 1.25 6.64l4 3.09C6.2 6.88 8.86 4.76 12 4.76Z"
      />
    </svg>
  );
}

export function SecurityEnrollment({ userId, matricula, oauthError, onLogout, children }: {
  userId: string;
  matricula: string;
  oauthError: string;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const [status, setStatus] = useState<{ google: boolean; passkey: boolean }>();
  const [verifiedProfile, setVerifiedProfile] = useState<string>();
  const [deferredFor, setDeferredFor] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const collector = isCollectorDevice();

  useEffect(() => {
    let active = true;
    if (deferredFor === userId) return;
    const check = async () => {
      try {
        const db = getDbClient();
        if (!db) throw new Error();
        const { data, error } = await db.auth.getUser();
        if (error || !data.user) throw new Error();
        const { data: profile, error: profileError } = await db.from('usuarios')
          .select('id').eq('auth_user_id', data.user.id).eq('id', userId).eq('ativo', true).maybeSingle();
        if (profileError || !profile) throw new Error();
        if (!active) return;
        setVerifiedProfile(userId);
        const count = await listPasskeys({ userId, matricula });
        if (active) setStatus({
          google: Boolean(data.user.identities?.some(identity => identity.provider === 'google')),
          passkey: count > 0,
        });
      } catch {
        if (active) setError('Não foi possível verificar os vínculos. Verifique a conexão e tente novamente.');
      }
    };
    void check();
    return () => { active = false; };
  }, [userId, revision, deferredFor]);

  if (deferredFor === userId || (status?.google && status.passkey)) return <>{children}</>;

  const perform = async (action: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível concluir o vínculo.');
      setBusy(false);
    }
  };

  const recheck = () => {
    setVerifiedProfile(undefined);
    setStatus(undefined);
    setError('');
    setRevision(previous => previous + 1);
  };

  return (
    <div className="min-h-dvh w-full flex flex-col justify-between p-4 sm:p-6 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-gradient-to-br from-slate-50 via-slate-100 to-emerald-50/30 dark:from-slate-950 dark:via-slate-950 dark:to-slate-900 text-slate-800 dark:text-slate-100">
      {/* Barra superior discreta alinhada à tela de login */}
      <div className="w-full max-w-md mx-auto flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 shrink-0">
        <div className="flex items-center gap-1.5">
          <Building2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
          <span>Varejo Alimentar · Synk</span>
        </div>
        <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          Matrícula {matricula}
        </span>
      </div>

      {/* Cartão central de configuração de segurança */}
      <main className="w-full max-w-md mx-auto flex-1 flex items-center justify-center py-4">
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="security-enrollment-title"
          className="relative w-full rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-6 sm:p-7 space-y-5"
        >
          {verifiedProfile === userId && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setDeferredFor(userId)}
              aria-label="Configurar mais tarde"
              title="Fazer mais tarde"
              className="absolute top-4 right-4 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-2xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          )}

          {/* Cabeçalho */}
          <div className="text-center space-y-2">
            <div className="w-14 h-14 mx-auto rounded-3xl flex items-center justify-center text-white shadow-lg ring-4 bg-gradient-to-tr from-emerald-600 via-teal-500 to-emerald-400 shadow-emerald-600/25 ring-emerald-500/15">
              <ShieldCheck className="w-7 h-7" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                Segurança da Conta
              </p>
              <h1
                id="security-enrollment-title"
                className="text-lg sm:text-xl font-black text-slate-900 dark:text-white tracking-tight text-balance"
              >
                Configure o acesso à sua conta
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Vincule sua conta Google para recuperação e ative a chave de acesso para entrar com o desbloqueio do aparelho.
              </p>
            </div>
          </div>

          {/* Carregamento */}
          {!status && !error && (
            <div
              role="status"
              className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-4 flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300"
            >
              <Loader2 className="w-4 h-4 animate-spin text-emerald-600 shrink-0" aria-hidden="true" />
              <span>Verificando os vínculos da conta…</span>
            </div>
          )}

          {/* Lista estruturada de vínculos */}
          {status && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 divide-y divide-slate-200/80 dark:divide-slate-700/80">
              {/* Vínculo 1: Conta Google */}
              <div className="p-4 space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 shadow-xs">
                    <GoogleMark />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <h2 className="text-xs font-extrabold text-slate-900 dark:text-white">
                        Conta Google
                      </h2>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                          status.google
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {status.google ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span>{status.google ? 'Vinculada' : 'Pendente'}</span>
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                      Utilizada para recuperar sua senha caso precise redefinir o acesso.
                    </p>
                  </div>
                </div>

                {!collector && !status.google && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void perform(() => startGoogleAuth(true))}
                    className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs shadow-xs flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                  >
                    <GoogleMark />
                    <span>Vincular conta Google</span>
                  </button>
                )}
              </div>

              {/* Vínculo 2: Chave de acesso */}
              <div className="p-4 space-y-3">
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      status.passkey
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    <Fingerprint className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <h2 className="text-xs font-extrabold text-slate-900 dark:text-white">
                        Chave de acesso
                      </h2>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                          status.passkey
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {status.passkey ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span>{status.passkey ? 'Cadastrada' : 'Pendente'}</span>
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                      Entre usando impressão digital, reconhecimento facial ou PIN do aparelho.
                    </p>
                  </div>
                </div>

                {!collector && !status.passkey && (
                  supportsPasskeys() ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void perform(async () => {
                        try {
                          await registerPasskey(matricula, userId);
                          recheck();
                        } finally {
                          setBusy(false);
                        }
                      })}
                      className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-extrabold text-xs shadow-md shadow-emerald-600/20 flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                    >
                      <Fingerprint className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{busy ? 'Aguardando desbloqueio do aparelho…' : 'Cadastrar chave de acesso'}</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
                      <Smartphone className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                      <span>Cadastre a chave de acesso em um celular compatível.</span>
                    </div>
                  )
                )}
              </div>

              {collector && (
                <div className="p-3.5 flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                  <Smartphone className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="leading-relaxed">
                    Conclua a configuração no celular. Depois, volte ao coletor e toque em <strong>Verificar novamente</strong>.
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Feedback de Erro */}
          {(error || oauthError) && (
            <div
              role="alert"
              className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" aria-hidden="true" />
              <span className="leading-relaxed">{error || oauthError}</span>
            </div>
          )}

          {/* Ações secundárias */}
          <div className="space-y-2.5">
            {verifiedProfile === userId && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeferredFor(userId)}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center justify-center transition cursor-pointer disabled:opacity-50"
              >
                Fazer mais tarde
              </button>
            )}

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
              {(status || error) ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={recheck}
                  className="min-h-[40px] px-2.5 py-2 rounded-xl font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Verificar novamente</span>
                </button>
              ) : <span />}

              <button
                type="button"
                disabled={busy}
                onClick={onLogout}
                className="min-h-[40px] px-2.5 py-2 rounded-xl font-bold text-slate-500 dark:text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Sair da conta</span>
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Rodapé discreto */}
      <footer className="w-full max-w-md mx-auto text-center text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
        <span className="font-bold">Copyright © 2026 SuperPWA OpSys</span> — Todos os direitos reservados.
      </footer>
    </div>
  );
}

