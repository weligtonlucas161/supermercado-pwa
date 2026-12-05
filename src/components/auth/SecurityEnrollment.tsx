import { useEffect, useState } from 'react';
import { getDbClient } from '../../services/db/client';
import { startGoogleAuth, isCollectorDevice } from '../../services/googleAuth';
import { listPasskeys, registerPasskey, supportsPasskeys } from '../../services/passkeyService';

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
        const count = await listPasskeys();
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
    <main className="min-h-dvh grid place-items-center p-4 bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-white">
      <section role="dialog" aria-modal="true" aria-labelledby="security-enrollment-title"
        className="w-full max-w-md rounded-3xl bg-white p-6 shadow-xl space-y-4 dark:bg-slate-900">
        <h1 id="security-enrollment-title" className="text-xl font-bold">Configure o acesso à sua conta</h1>
        {!status && !error && <p role="status">Verificando os vínculos da conta…</p>}
        {status && (
          <>
            <ul className="space-y-1 text-sm">
              <li>Conta Google {status.google ? 'vinculada' : 'pendente'}</li>
              <li>Chave de acesso {status.passkey ? 'cadastrada' : 'pendente'}</li>
            </ul>
            {collector && <p>Conclua a configuração no celular. Depois, volte ao coletor e verifique novamente.</p>}
            {!collector && !status.google && (
              <button type="button" className="block rounded-xl bg-emerald-700 px-4 py-3 text-white disabled:opacity-50"
                disabled={busy} onClick={() => void perform(() => startGoogleAuth(true))}>Vincular conta Google</button>
            )}
            {!collector && !status.passkey && (
              supportsPasskeys()
                ? <button type="button" className="block rounded-xl bg-emerald-700 px-4 py-3 text-white disabled:opacity-50"
                    disabled={busy} onClick={() => void perform(async () => {
                      try {
                        await registerPasskey(matricula);
                        recheck();
                      } finally {
                        setBusy(false);
                      }
                    })}>Cadastrar chave de acesso</button>
                : <p>Cadastre a chave de acesso em um celular compatível.</p>
            )}
          </>
        )}
        {(error || oauthError) && <p role="alert">{error || oauthError}</p>}
        {(status || error) && <button type="button" disabled={busy} className="block underline" onClick={recheck}>
          Verificar novamente
        </button>}
        {verifiedProfile === userId && (
          <button type="button" disabled={busy} onClick={() => setDeferredFor(userId)}
            className="w-full rounded-xl border border-slate-300 px-4 py-3 font-semibold disabled:opacity-50 dark:border-slate-700">
            Fazer mais tarde
          </button>
        )}
        <button type="button" disabled={busy} className="block underline" onClick={onLogout}>Sair da conta</button>
      </section>
    </main>
  );
}
