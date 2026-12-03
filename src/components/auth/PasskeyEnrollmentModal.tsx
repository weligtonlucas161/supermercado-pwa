import React, { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Fingerprint, ShieldCheck, Smartphone, X } from 'lucide-react';
import {
  isEmbeddedIframe,
  listPasskeys,
  PasskeyError,
  registerPasskey,
  setPasskeyDeviceInfo,
  supportsPasskeys,
  supportsPlatformDeviceUnlock,
} from '../../services/passkeyService';
import { validateSafeHttpUrl } from '../../utils/security';

interface PasskeyEnrollmentModalProps {
  userId: string;
  matricula?: string;
  userName?: string;
  firstLogin: boolean;
  justCompletedFirstLogin?: boolean;
  forcePrompt?: boolean;
  onPromptHandled?: () => void;
}

export function PasskeyEnrollmentModal({
  userId,
  matricula,
  userName,
  firstLogin,
  justCompletedFirstLogin = false,
  forcePrompt = false,
  onPromptHandled,
}: PasskeyEnrollmentModalProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const [showExternalTabHint, setShowExternalTabHint] = useState(false);
  const [existingCount, setExistingCount] = useState<number>(0);

  const explicitRequest = justCompletedFirstLogin || forcePrompt;
  const safeExternalUrl =
    typeof window !== 'undefined' ? validateSafeHttpUrl(window.location.href) : null;
  const inIframe = isEmbeddedIframe();

  useEffect(() => {
    let cancelled = false;
    setSuccess(false);
    setError('');
    setShowExternalTabHint(false);

    if (firstLogin || !supportsPasskeys() || !userId) {
      setOpen(false);
      return;
    }

    const promptKey = `superpwa_passkey_prompt_${userId}`;
    const storedStatus = localStorage.getItem(promptKey);

    if (!explicitRequest && storedStatus) {
      setOpen(false);
      return;
    }

    const checkAndOpen = async () => {
      const hasPlatformUnlock = await supportsPlatformDeviceUnlock();
      if (cancelled) return;
      if (!hasPlatformUnlock) {
        if (explicitRequest) onPromptHandled?.();
        return;
      }

      try {
        const count = await listPasskeys();
        if (cancelled) return;
        setExistingCount(count);
        if (count === 0 || forcePrompt) {
          setOpen(true);
        } else {
          localStorage.setItem(promptKey, 'enabled');
          if (explicitRequest) onPromptHandled?.();
        }
      } catch (err) {
        if (cancelled) return;
        // Se foi solicitado explicitamente (pós-primeiro-login ou checkbox no login), abre mostrando o diagnóstico claro
        if (explicitRequest) {
          if (err instanceof PasskeyError) {
            setError(err.message);
            if (
              inIframe &&
              (err.code === 'ORIGIN_NOT_AUTHORIZED' ||
                err.code === 'IFRAME_BLOCKED' ||
                err.code === 'RP_ID_MISMATCH')
            ) {
              setShowExternalTabHint(true);
            }
          }
          setOpen(true);
        }
      }
    };

    void checkAndOpen();
    return () => {
      cancelled = true;
    };
  }, [userId, firstLogin, explicitRequest, forcePrompt, inIframe, onPromptHandled]);

  if (!open) return null;

  const dismiss = () => {
    localStorage.setItem(`superpwa_passkey_prompt_${userId}`, 'dismissed');
    setOpen(false);
    onPromptHandled?.();
  };

  const enroll = async () => {
    setBusy(true);
    setError('');
    setShowExternalTabHint(false);
    try {
      await registerPasskey(matricula);
      localStorage.setItem(`superpwa_passkey_prompt_${userId}`, 'enabled');
      if (matricula) setPasskeyDeviceInfo(matricula);
      setSuccess(true);
      window.setTimeout(() => {
        setOpen(false);
        onPromptHandled?.();
      }, 1100);
    } catch (e) {
      if (e instanceof PasskeyError) {
        setError(e.message);
        if (
          inIframe &&
          (e.code === 'IFRAME_BLOCKED' ||
            e.code === 'ORIGIN_NOT_AUTHORIZED' ||
            e.code === 'RP_ID_MISMATCH')
        ) {
          setShowExternalTabHint(true);
        }
      } else {
        setError(
          e instanceof Error ? e.message : 'Não foi possível ativar a chave de acesso neste aparelho.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="passkey-title"
    >
      <div className="relative w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white p-6 sm:p-7 shadow-2xl space-y-5">
        <button
          type="button"
          onClick={dismiss}
          disabled={busy}
          aria-label="Fechar"
          className="absolute top-4 right-4 p-2 rounded-2xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="text-center space-y-2">
          <div className="w-14 h-14 mx-auto rounded-3xl flex items-center justify-center text-white shadow-lg ring-4 bg-gradient-to-tr from-emerald-600 to-teal-500 shadow-emerald-600/30 ring-emerald-500/15">
            {success ? <CheckCircle2 className="w-7 h-7" /> : <Fingerprint className="w-7 h-7" />}
          </div>
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
              Desbloqueio do Aparelho
            </span>
            <h2 id="passkey-title" className="text-lg font-black text-slate-900 dark:text-white mt-1.5">
              {success
                ? 'Chave vinculada ao login!'
                : existingCount > 0
                  ? 'Vincular chave de acesso neste aparelho'
                  : 'Ativar acesso rápido por biometria ou PIN'}
            </h2>
            {userName && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Conta: <strong className="text-slate-700 dark:text-slate-200">{userName}</strong>
                {matricula ? ` (${matricula})` : ''}
              </p>
            )}
          </div>
        </div>

        <div className="space-y-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-4 text-xs text-slate-600 dark:text-slate-300">
          <div className="flex items-start gap-2.5">
            <Smartphone className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Use a <strong>impressão digital</strong>, <strong>reconhecimento facial</strong> ou o{' '}
              <strong>PIN / senha de desbloqueio</strong> deste aparelho para entrar diretamente na tela de login sem precisar digitar sua senha.
            </p>
          </div>
          <div className="flex items-start gap-2.5 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Seus dados biométricos nunca saem do dispositivo. Sua matrícula e senha continuam funcionando normalmente.
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-xs font-medium text-rose-700 dark:text-rose-300 space-y-2"
          >
            <p className="leading-relaxed">{error}</p>
            {showExternalTabHint && safeExternalUrl && (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:underline"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Abrir aplicativo em uma nova aba</span>
              </a>
            )}
          </div>
        )}

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => void enroll()}
            disabled={busy || success}
            className="w-full min-h-[44px] py-3 px-4 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-extrabold text-sm shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
          >
            <Fingerprint className="w-5 h-5" />
            <span>
              {success
                ? 'Chave configurada!'
                : busy
                  ? 'Aguardando desbloqueio do aparelho...'
                  : 'Ativar chave de acesso agora'}
            </span>
          </button>

          {!success && (
            <button
              type="button"
              onClick={dismiss}
              disabled={busy}
              className="w-full min-h-[44px] rounded-2xl p-2.5 text-xs font-bold text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
            >
              Configurar depois em Ajustes
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
