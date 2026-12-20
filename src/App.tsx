import {observeUsage} from './services/usage';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { getDbClient } from './services/db/client';
import { AppProvider, useApp } from './context/AppContext';
import { Header } from './components/common/Header';
import { BottomNav } from './components/common/BottomNav';
import { BarcodeModal } from './components/common/BarcodeModal';
import { PWAUpdateToast } from './pwa/PWAUpdateToast';
import { LoginScreen } from './components/auth/LoginScreen';
import { InicioTab } from './components/tabs/InicioTab';

import { PasskeyEnrollmentModal } from './components/auth/PasskeyEnrollmentModal';
import { completeGoogleAuth, hasGoogleCallback, isCollectorDevice, isGoogleRecoveryCallback } from './services/googleAuth';
import { changeUserPassword, loadAuthenticatedUser } from './services/supabaseService';
import { SecurityEnrollment } from './components/auth/SecurityEnrollment';
import { FirstLoginPasswordModal } from './components/auth/FirstLoginPasswordModal';
import { StoreChatModal } from './components/chat/StoreChatModal';

const AdminSaasScreen = lazy(() => import('./components/admin/AdminSaasScreen').then(module => ({ default: module.AdminSaasScreen })));
const ValidadeTab = lazy(() => import('./components/tabs/ValidadeTab').then(module => ({ default: module.ValidadeTab })));
const EstoqueTab = lazy(() => import('./components/tabs/EstoqueTab').then(module => ({ default: module.EstoqueTab })));
const AuditoriaTab = lazy(() => import('./components/tabs/AuditoriaTab').then(module => ({ default: module.AuditoriaTab })));
const LojaTab = lazy(() => import('./components/tabs/LojaTab').then(module => ({ default: module.LojaTab })));
const SectorTeamTab = lazy(() => import('./components/tabs/SectorTeamTab').then(module => ({ default: module.SectorTeamTab })));
const ConfiguracoesTab = lazy(() => import('./components/tabs/ConfiguracoesTab').then(module => ({ default: module.ConfiguracoesTab })));

const screenLoading = <p role="status" className="p-6 text-center text-sm">Carregando tela…</p>;

function AppContent() {
  const { 
    activeTab, 
    darkMode, 
    effectiveOnline, 
    isAuthenticated, 
    isSaasAdmin,
    loginWithGoogle,
    currentUser, 
    operator,
    updateUserPassword,
    logout,
    storeColor
  } = useApp();

  // Telemetria agregada, sem URLs, mensagens de erro ou identificadores pessoais.
  const usageScreen = useRef<string>(activeTab);
  const tickRef=useRef(()=>{});
  useEffect(() => { tickRef.current(); usageScreen.current = activeTab; }, [activeTab]);
  const usageRecord = useRef<(metric: string, ms: number, failed?: boolean) => void>(() => {});
  useEffect(() => {
    if (!isAuthenticated || isSaasAdmin || !currentUser?.id) return;
    const db = getDbClient();
    if (!db) return;
    type Bucket = { metric: string; screen: string; device: string; samples: number; failures: number; total_ms: number };
    const buckets = new Map<string, Bucket>();
    let sending = false;
    const device = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'mobile' : 'desktop';
    const record = (metric: string, ms: number, failed = false) => {
      const screen = ['inicio','estoque','validade','auditoria','equipe','loja','configuracoes'].includes(usageScreen.current) ? usageScreen.current : 'unknown';
      const key = metric + ':' + screen;
      const row = buckets.get(key) || { metric, screen, device, samples: 0, failures: 0, total_ms: 0 };
      if (row.samples >= 500) return;
      row.samples++;
      row.failures += Number(failed);
      row.total_ms += Math.max(0, Math.min(60000, Math.round(ms || 0)));
      buckets.set(key, row);
    };
    usageRecord.current = record;
    const onError = () => record('error', 0, true);
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onError);
    const detach = observeUsage((metric,ms=0,failed)=>record(metric,ms,failed));
    const offline = () => record('offline',0,true);
    window.addEventListener('offline',offline);
    record('access',0);
    let since = document.hidden ? 0 : Date.now();
    const tick = () => {
      if (since) record('visible',Date.now()-since);
      since = document.hidden ? 0 : Date.now();
    };
    tickRef.current=tick;
    const heartbeat = window.setInterval(tick,30000);
    let pending: {rows:Bucket[],id:string,tries:number}|undefined;
    const flush = async () => {
      if (sending || !navigator.onLine || (!pending && !buckets.size)) return;
      sending = true;
      try {
        if (!pending) {
          pending={rows:Array.from(buckets.values()),id:Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),tries:0};
          buckets.clear();
        }
        pending.tries++;
        const {error}=await db.rpc('saas_collect',{p_user:currentUser.id,p_shop:currentUser.loja_id,batch:pending.rows,p_batch:pending.id});
        if (!error || error.code==='42501') pending=undefined;
      } catch { /* falha de rede: repetir no próximo intervalo */ }
      finally {
        if(pending && pending.tries>=3) pending=undefined;
        sending = false;
      }
    };
    const timer = window.setInterval(() => { void flush(); }, 45000 + Math.random() * 10000);
    const visibility=()=>{tick(); if(document.hidden) void flush()};
    document.addEventListener('visibilitychange',visibility);
    return () => {
      tickRef.current=()=>{}; detach();
      window.clearInterval(heartbeat);
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('offline',offline);
      window.clearInterval(timer);

      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onError);
      usageRecord.current = () => {};
    };
  }, [isAuthenticated, isSaasAdmin, currentUser?.id,currentUser?.loja_id]);
  useEffect(() => {
    if (!isAuthenticated || isSaasAdmin) return;
    const start = performance.now();
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => usageRecord.current('navigation', performance.now() - start));
    });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [activeTab, isAuthenticated, isSaasAdmin]);

  // Mantém a tela de estoque viva por sessão e escopo de autorização.
  const stockScope = JSON.stringify([currentUser?.id, currentUser?.loja_id, currentUser?.cargo, currentUser?.setor, currentUser?.codigo_fornecedor, operator.loja_id]);
  const [preparedStockScope, setPreparedStockScope] = useState<string | null>(null);
  useEffect(() => {
    if (!isAuthenticated || !currentUser?.id || isSaasAdmin) {
      setPreparedStockScope(null);
      return;
    }
    if (activeTab === 'estoque') {
      setPreparedStockScope(stockScope);
      return;
    }
    if (preparedStockScope === stockScope) return;
    // Distribui a carga inicial entre sessões e não bloqueia a tela de início.
    const timer = window.setTimeout(() => setPreparedStockScope(stockScope), 1500 + Math.random() * 2500);
    return () => window.clearTimeout(timer);
  }, [isAuthenticated, isSaasAdmin, currentUser?.id, stockScope, activeTab, preparedStockScope]);

  // Modal de Alteração de Senha no Primeiro Login com opção de fechar
  const [isFirstLoginDismissed, setIsFirstLoginDismissed] = useState(false);
  const [justCompletedFirstLogin, setJustCompletedFirstLogin] = useState(false);
  const [googlePending, setGooglePending] = useState(hasGoogleCallback);
  const [googleError, setGoogleError] = useState('');
  const [googleRecovery] = useState(isGoogleRecoveryCallback);
  const [recoveryAccount, setRecoveryAccount] = useState<{ matricula: string; nome: string }>();
  const [recoveryNotice, setRecoveryNotice] = useState('');

  const closeRecovery = async () => {
    await getDbClient()?.auth.signOut({ scope: 'local' });
    setRecoveryAccount(undefined);
  };
  const googleStarted = useRef(false);
  const showFirstLoginModal = Boolean(currentUser && currentUser.primeiro_login) && !isFirstLoginDismissed;

  useEffect(() => {
    if (!isAuthenticated) {
      setJustCompletedFirstLogin(false);
      setIsFirstLoginDismissed(false);
    }
  }, [isAuthenticated, currentUser?.id]);

  useEffect(() => {
    if (!googlePending || googleStarted.current) return;
    googleStarted.current = true;
    const authenticate = async () => {
      if (!googleRecovery) return loginWithGoogle();
      const result = await loadAuthenticatedUser(await completeGoogleAuth());
      if (result.success && result.user) setRecoveryAccount(result.user);
      return result;
    };
    void authenticate()
      .then(result => {
        if (!result.success) setGoogleError(googleRecovery
          ? 'Use a conta Google vinculada à sua matrícula ativa.'
          : result.message || 'Conta sem acesso ao VEXOR.');
      })
      .catch(error => setGoogleError(error instanceof Error ? error.message : 'Erro ao autenticar com Google.'))
      .finally(() => setGooglePending(false));
  }, [googlePending, googleRecovery, loginWithGoogle]);

  const handleFirstLoginPasswordChanged = async (newPassword: string, newEmail?: string) => {
    const res = await updateUserPassword(newPassword, newEmail);
    if (res.success) {
      setJustCompletedFirstLogin(true);
    }
    return res;
  };

  // Presença leve: um único ping/minuto por sessão; nunca consulta catálogo.
  const lastInteraction = useRef(Date.now());
  const lastConfirmedPing = useRef(Date.now());
  const sendingPing = useRef(false);
  useEffect(() => {
    if (!isAuthenticated || !currentUser) return;
    let disposed = false;
    const client = getDbClient();
    if (!client) return;
    lastInteraction.current = Date.now();
    lastConfirmedPing.current = Date.now();
    const markActivity = () => { lastInteraction.current = Date.now(); };
    const events: (keyof WindowEventMap)[] = ['pointerdown', 'keydown', 'touchstart'];
    events.forEach(event => window.addEventListener(event, markActivity, { passive: true }));
    const ping = async () => {
      if (disposed || sendingPing.current) return;
      // Abas suspensas não executam timers: verificar imediatamente ao retornar.
      if (Date.now() - lastConfirmedPing.current >= 5 * 60_000) {
        disposed = true;
        void client.auth.signOut();
        logout(true);
        return;
      }
      sendingPing.current = true;
      try {
        const { data: identity, error: identityError } = await client.auth.getUser();
        if (disposed || identityError || !identity.user) return;
        const status = document.visibilityState === 'hidden' || Date.now() - lastInteraction.current >= 2 * 60_000
          ? 'repouso' : 'ativo';
        const { error } = await client.from('presenca_usuarios').upsert({
          auth_user_id: identity.user.id,
          loja_id: currentUser.loja_id || null,
          status,
          ultimo_ping: new Date().toISOString(),
          atualizado_em: new Date().toISOString(),
        }, { onConflict: 'auth_user_id' });
        if (!error && !disposed) lastConfirmedPing.current = Date.now();
      } catch (error) {
        console.warn('Falha no ping de presença:', error);
      } finally {
        sendingPing.current = false;
      }
    };
    const interval = window.setInterval(() => { void ping(); }, 60_000);
    const onVisibility = () => { if (document.visibilityState === 'visible') void ping(); };
    document.addEventListener('visibilitychange', onVisibility);
    void ping();
    return () => {
      disposed = true;
      window.clearInterval(interval);
      events.forEach(event => window.removeEventListener(event, markActivity));
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isAuthenticated, currentUser?.id, currentUser?.loja_id]);

  // 1. Se não estiver autenticado, exibe a tela de login
  if (googlePending) return <p role="status" className="p-6 text-center">Confirmando acesso com Google…</p>;

  if (recoveryAccount) {
    return (
      <FirstLoginPasswordModal
        isOpen
        recovery
        matricula={recoveryAccount.matricula}
        userName={recoveryAccount.nome}
        onPasswordChanged={async password => {
          const result = await changeUserPassword(recoveryAccount.matricula, password);
          if (result.success) {
            await closeRecovery();
            setRecoveryNotice('Senha redefinida. Entre com sua matrícula e a nova senha.');
          }
          return result;
        }}
        onClose={() => void closeRecovery()}
      />
    );
  }

  if (!isAuthenticated) {
    return <LoginScreen oauthError={googleError} recoveryNotice={recoveryNotice} />;
  }


  // 3. Se for o Administrador de SaaS (@200309 / 2003@09), renderiza a página exclusiva de gestão de servidor
  if (isSaasAdmin) {
    return (
      <>
        <Suspense fallback={screenLoading}>
          <AdminSaasScreen />
        </Suspense>
        {currentUser && !isCollectorDevice() && (
          <PasskeyEnrollmentModal
            userId={currentUser.id}
            matricula={currentUser.matricula}
            userName={currentUser.nome}
            firstLogin={Boolean(currentUser.primeiro_login)}
            justCompletedFirstLogin={justCompletedFirstLogin}
            onPromptHandled={() => {
              setJustCompletedFirstLogin(false);
            }}
          />
        )}
        {showFirstLoginModal && (
          <FirstLoginPasswordModal
            isOpen={true}
            matricula={currentUser?.matricula || ''}
            userName={currentUser?.nome || 'Administrador SaaS'}
            isSaasAdmin={true}
            onPasswordChanged={handleFirstLoginPasswordChanged}
            onClose={() => setIsFirstLoginDismissed(true)}
          />
        )}
      </>
    );
  }

  // 3. Painel Operacional da Loja (Operadores e Gerentes de Loja)
  const operationalPanel = (
    <div
      className={`min-h-screen flex flex-col font-sans transition-colors duration-200 overflow-x-hidden ${
        darkMode ? 'bg-slate-900 text-slate-100' : 'bg-slate-50 text-slate-800'
      }`}
    >
      {/* Toast de Atualização do Service Worker */}
      <PWAUpdateToast />

      {/* Banner de Contingência Offline Real */}
      {!effectiveOnline && (
        <div className="bg-amber-500 text-white text-[11px] font-bold py-1.5 px-4 text-center sticky top-0 z-40 shadow-xs flex items-center justify-center gap-1.5 animate-in slide-in-from-top duration-200">
          <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
          <span>MODO OFFLINE ATIVO — Alterações serão salvas localmente e sincronizadas quando restabelecido.</span>
        </div>
      )}

      {/* Faixa decorativa sutil da identidade visual da loja */}
      <div
        className="h-1 w-full shrink-0"
        style={{ backgroundColor: storeColor, opacity: 0.75 }}
        aria-hidden="true"
      />

      {/* Top Header com navegação desktop integrada */}
      <Header />

      {/* Conteúdo Principal Otimizado para Mobile vs Desktop */}
      <main className={'flex-1 p-3 sm:p-5 md:p-6 pb-44 sm:pb-48 mx-auto w-full overflow-x-hidden '+(activeTab==='loja'?'max-w-[1600px]':'max-w-6xl')}>
        <Suspense fallback={screenLoading}>
          {activeTab === 'inicio' && <InicioTab />}
          {activeTab === 'validade' && <ValidadeTab />}

          {activeTab === 'auditoria' && <AuditoriaTab />}
          {activeTab === 'equipe' && <SectorTeamTab />}
          {activeTab === 'loja' && <LojaTab />}
          {activeTab === 'configuracoes' && <ConfiguracoesTab />}
        </Suspense>
        {(activeTab === 'estoque' || preparedStockScope === stockScope) && (
          <div hidden={activeTab !== 'estoque'}>
            <Suspense fallback={activeTab === 'estoque' ? screenLoading : null}>
              <EstoqueTab key={stockScope} />
            </Suspense>
          </div>
        )}
      </main>

      {/* Navegação Inferior PWA (com acesso a Loja para Gerentes) */}
      <BottomNav />

      {/* Modal Global do Leitor de Código de Barras */}
      <BarcodeModal />

      {/* Modal Global de Chat Operacional da Loja e Canal de Líderes */}
      <StoreChatModal />

    </div>
  );
  if (!currentUser) return <LoginScreen oauthError={googleError} recoveryNotice={recoveryNotice} />;
  if (showFirstLoginModal) {
    return (
      <FirstLoginPasswordModal
        isOpen={true}
        matricula={currentUser.matricula}
        userName={currentUser.nome}
        isSaasAdmin={false}
        onPasswordChanged={handleFirstLoginPasswordChanged}
        onClose={() => setIsFirstLoginDismissed(true)}
      />
    );
  }
  return (
    <SecurityEnrollment key={currentUser.id} userId={currentUser.id} matricula={currentUser.matricula}
      oauthError={googleError} onLogout={() => { setGoogleError(''); logout(); }}>
      {operationalPanel}
    </SecurityEnrollment>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppContent />
    </AppProvider>
  );
}
