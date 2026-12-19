import {captureUsage} from '../services/usage';
import { completeGoogleAuth } from '../services/googleAuth';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { 
  Product, 
  ValidityItem, 
  AuditItem, 
  Operator, 
  NotificationItem, 
  TabId, 
  OfflineAction,
  AuthUser,
  LoginResult,
  Store,
  StoreEmployee,
  StoreRole,
  ChatMessage,
  SpreadsheetProductItem,
  SetorLoja,
  AvariaItem
} from '../types';
import { 
  INITIAL_PRODUCTS, 
  INITIAL_VALIDITIES, 
  INITIAL_AUDITS, 
  INITIAL_OPERATOR, 
  INITIAL_NOTIFICATIONS, 
  STORAGE_KEYS, 
  loadStoredData, 
  saveStoredData 
} from '../data/mockData';
import { authenticateWithPasskey, PasskeyError, PasskeyErrorCode } from '../services/passkeyService';
import { useOnlineStatus } from '../pwa/useOnlineStatus';
import { useBackgroundSync } from '../pwa/useBackgroundSync';
import { triggerScanBeep } from '../utils/haptics';
import { invalidateStockCache } from '../utils/encryptedCache';
import {
  censorProfanity,
  resolveFullRoleLabel,
  evaluateMessageNotificationTarget,
  showPWAPushNotification,
} from '../utils/chatUtils';
import { autoClassifyProduct } from '../utils/productCategorizer';
import { matchesExactProductCode } from '../utils/productSearch';
import {
  buildExpiredLockKey,
  loadProcessedExpiredLocks,
  loadProductMetaMap,
  loadStoreRoleNotifications,
  markExpiredLotProcessed,
  markStoreRoleNotificationRead,
  saveProductMetaEntry,
  saveStoreRoleNotification,
} from '../utils/productMetaStore';
import { saveValidityCount } from '../services/validityAudit';
import { 
  loginUser,
  loadAuthenticatedUser,
  logoutUser, 
  isSupabaseConfigured, 
  syncOfflineQueueToSupabase, 
  fetchProductsFromSupabase, 
  fetchProductsByIdsFromSupabase,
  findProductByCodeFromSupabase,
  fetchDashboardStockSummaryFromSupabase,
  fetchProductsBySectorFromSupabase,
  type DashboardStockSummary,
  subscribeToProductsRealtime,
  mapProductRow,
  fetchStoresFromDatabase,
  createStoreInDatabase,
  deleteStoreFromDatabase,
  updateStoreUserLimitInDatabase,
  updateStoreSettingsInDatabase,
  fetchStoreEmployees,
  saveStoreEmployee,
  deleteStoreEmployee,
  toggleStoreEmployeeActive,
  fetchStoreRoles,
  saveStoreRole,
  getStoredStores,
  getStoredEmployees,
  getStoredRoles,
  changeUserPassword,
  verifyUserStillActive,
  verifyUserStillActiveRemote,
  subscribeToUserStatusRealtime,
  subscribeToStoreDeletionRealtime,
  fetchChatMessagesFromSupabase,
  sendChatMessageToSupabase,
  subscribeToChatRealtime,
  getStoredChatMessages,
  clearObsoleteChatCache,
  getStoredAvarias,
  saveAvariaInDatabase,
  fetchAvariasFromDatabase,
  subscribeToAvariasRealtime,
  lockProductInSupabase,
  unlockProductInSupabase,
  updateProductInSupabase,
  fetchAuditReportsFromDatabase,
  invalidateStoreSearchIndex
} from '../services/supabaseService';

interface AppContextType {
  // Navigation & UI
  activeTab: TabId;
  setActiveTab: (tab: TabId) => void;
  isInventoryLocked: boolean;
  setIsInventoryLocked: (locked: boolean) => void;
  darkMode: boolean;
  isDesktop: boolean;
  storeName: string;
  storeColor: string;
  updateStoreSettings: (updates: { nome_loja?: string; cor_primaria?: string }) => Promise<{ success: boolean; error?: string }>;

  // Connectivity & Real Sync
  isOnline: boolean;
  effectiveOnline: boolean;
  offlineQueue: OfflineAction[];
  syncOfflineQueue: () => void;
  clearOfflineQueue: () => void;

  // Domain Entities
  products: Product[];
  validities: ValidityItem[];
  audits: AuditItem[];
  operator: Operator;
  updateOperator: (operator: Partial<Operator>) => void;

  // Autenticação Segura & Papéis
  isAuthenticated: boolean;
  currentUser: AuthUser | null;
  isSaasAdmin: boolean;
  isGerente: boolean;
  login: (matricula: string, senha: string) => Promise<{ success: boolean; message?: string }>;
  loginWithGoogle: () => Promise<{ success: boolean; message?: string }>;
  loginWithPasskey: (matriculaHint?: string, conditional?: { signal: AbortSignal; claim: () => void }) => Promise<{ success: boolean; message?: string; code?: PasskeyErrorCode }>;
  logout: (force?: boolean) => void;
  disconnectedMessage: string | null;
  clearDisconnectedMessage: () => void;
  updateUserPassword: (newPassword: string, newEmail?: string) => Promise<{ success: boolean; message?: string }>;

  // Lojas & Funcionários (SaaS Admin & Gerente)
  stores: Store[];
  refreshStores: () => Promise<void>;
  addStore: (store: Store) => Promise<{ success: boolean; error?: string }>;
  deleteStore: (storeId: string) => Promise<{ success: boolean; message?: string; lojaNome?: string }>;
  updateStoreUserLimit: (storeId: string, newLimit: number) => Promise<{ success: boolean; error?: string }>;
  employees: StoreEmployee[];
  refreshEmployees: (lojaId?: string) => Promise<void>;
  addOrUpdateEmployee: (emp: StoreEmployee, create?: boolean) => Promise<{ success: boolean; error?: string }>;
  deleteEmployee: (empId: string, matricula?: string) => Promise<{ success: boolean; error?: string }>;
  toggleEmployeeStatus: (empId: string, active: boolean) => Promise<void>;
  roles: StoreRole[];
  refreshRoles: () => Promise<void>;
  addOrUpdateRole: (role: StoreRole) => Promise<boolean>;

  // Actions
  addProduct: (product: Omit<Product, 'id'>) => Product;
  importProductsBatch: (items: SpreadsheetProductItem[], targetSetor: SetorLoja, lojaId: string) => void;
  updateProductStock: (id: string, options: { delta?: number; exact?: number }) => void;
  setProductRebaixaStatus: (id: string, status: Product['rebaixaStatus']) => void;
  removeProduct: (id: string) => void;
  lockProductForEdit: (productId: string, lockedByName: string) => boolean;
  unlockProductForEdit: (productId: string) => void;
  updateProductDetails: (productId: string, updates: Partial<Product>) => Promise<{ success: boolean; error?: string }>;
  addValidity: (validity: Omit<ValidityItem, 'id'>) => ValidityItem;
  updateValidityItem: (validityId: string, updates: Partial<ValidityItem>) => void;
  saveConferredValidity: (productId: string, expiresOn: string, quantity: number, add?: boolean) => Promise<boolean>;
  applyDiscount: (validityId: string, percentage: number) => void;
  processExpiredProductsToAvaria: (
    expiredLots: Array<{
      product: Product;
      expiresOn: string;
      quantity: number;
      manualValidityId?: string;
    }>
  ) => Promise<number>;
  notifyExpiringProducts: (
    expiringLots: Array<{ productName: string; daysRemaining: number; quantity: number }>
  ) => void;
  addAudit: (audit: Omit<AuditItem, 'id' | 'date'>) => AuditItem;
  updateAudit: (auditId: string, updated: Partial<AuditItem>) => void;
  refreshAuditsFromDatabase: () => Promise<void>;
  resetAllData: () => void;

  // Avarias no Estoque (perdas, quebras e trocas)
  avarias: AvariaItem[];
  addAvaria: (
    avaria: Omit<AvariaItem, 'id' | 'registrado_em' | 'timestamp'>
  ) => Promise<{ success: boolean; data?: AvariaItem; synced: boolean }>;
  refreshAvarias: () => Promise<void>;

  // Notifications
  notifications: NotificationItem[];
  unreadCount: number;
  markNotificationAsRead: (id: string) => void;
  markAllNotificationsAsRead: () => void;

  // Barcode Scanner Modal Global State
  isScannerOpen: boolean;
  scannerCameraOnly: boolean;
  openScanner: (callback?: (barcode: string) => void, options?: { cameraOnly?: boolean }) => void;
  closeScanner: () => void;
  scannerCallback: ((barcode: string) => void) | null;

  // Chat Operacional (Grupo da Loja e Canal com Líderes)
  chatMessages: ChatMessage[];
  isChatOpen: boolean;
  openChat: (targetLeaderMatricula?: string) => void;
  closeChat: () => void;
  directLeaderMatricula?: string;
  sendChatMessage: (msg: { canal_tipo: 'grupo' | 'direto_lider'; destinatario_id?: string; destinatario_nome?: string; conteudo: string; is_anonimo: boolean; }) => Promise<void>;
  unreadChatCount: number;

  // Supabase Cloud Multi-Session Sync & On-Demand Loading
  isSyncingWithDatabase: boolean;
  lastDatabaseSyncTime: string | null;
  refreshProductsFromDatabase: () => Promise<void>;
  dashboardSummary: DashboardStockSummary;
  isLoadingDashboardSummary: boolean;
  refreshDashboardSummary: () => Promise<void>;
  mergeProductsInMemory: (items: Product[]) => void;
  hydrateProductsByIds: (ids: string[]) => Promise<Product[]>;
  lookupProductByCode: (code: string) => Promise<Product | null>;
  loadProductsForSector: (sector?: string) => Promise<Product[]>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Navigation - Mantém a tela atual salva no localStorage ao recarregar a página
  const [activeTab, setActiveTabState] = useState<TabId>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem(STORAGE_KEYS.ACTIVE_TAB) as TabId;
      if (saved && ['inicio', 'validade', 'estoque', 'auditoria', 'equipe', 'loja', 'configuracoes'].includes(saved)) {
        return saved;
      }
    }
    return 'inicio';
  });

  const [isInventoryLocked, setIsInventoryLocked] = useState<boolean>(false);

  const setActiveTab = (tab: TabId) => {
    if (isInventoryLocked && tab !== 'auditoria') return;
    setActiveTabState(tab);
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_TAB, tab);
    }
  };

  // Bloqueio de navegador/aba/botão voltar enquanto sessão de Inventário Cego estiver ativa
  useEffect(() => {
    if (typeof window === 'undefined' || !isInventoryLocked) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    window.history.pushState({ inventoryLock: true }, '', window.location.href);
    const handlePopState = () => {
      window.history.pushState({ inventoryLock: true }, '', window.location.href);
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('popstate', handlePopState);
    };
  }, [isInventoryLocked]);

  // =========================================================================
  // 1. MODO CLARO PADRÃO FIXO (SEM OPÇÃO DE MODO ESCURO)
  // =========================================================================
  const darkMode = false;

  useEffect(() => {
    document.documentElement.classList.remove('dark');
  }, []);

  // =========================================================================
  // 2. DETECÇÃO AUTOMÁTICA DE AMBIENTE: DESKTOP VS MOBILE
  // =========================================================================
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return window.innerWidth >= 1024;
    }
    return false;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      setIsDesktop(window.innerWidth >= 1024);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Network & Offline Mode Real (sem botões de simulação)
  const browserOnline = useOnlineStatus();
  const effectiveOnline = browserOnline;

  // Offline Mutation Queue
  const [offlineQueue, setOfflineQueue] = useState<OfflineAction[]>(() => {
    return loadStoredData<OfflineAction[]>(STORAGE_KEYS.OFFLINE_QUEUE, []);
  });

  useEffect(() => {
    saveStoredData(STORAGE_KEYS.OFFLINE_QUEUE, offlineQueue);
  }, [offlineQueue]);

  // Domain Entities State (Sem produtos falsos de mock)
  const [products, setProducts] = useState<Product[]>(() => {
    if (isSupabaseConfigured()) return [];
    const loaded = loadStoredData<Product[]>(STORAGE_KEYS.PRODUCTS, INITIAL_PRODUCTS);
    return loaded.filter(p => !['1', '2', '3', '4', '5', '6', '7', '8'].includes(p.id));
  });

  const [validities, setValidities] = useState<ValidityItem[]>(() => {
    const loaded = loadStoredData<ValidityItem[]>(STORAGE_KEYS.VALIDITIES, INITIAL_VALIDITIES);
    return loaded.filter(v => !['v1', 'v2', 'v3', 'v4', 'v5'].includes(v.id));
  });

  // Relatórios de auditoria no Banco de Dados Local
  const [audits, setAudits] = useState<AuditItem[]>(() => {
    return loadStoredData<AuditItem[]>(STORAGE_KEYS.AUDITS, INITIAL_AUDITS);
  });

  useEffect(() => {
    saveStoredData(STORAGE_KEYS.AUDITS, audits);
  }, [audits]);

  // Autenticação Segura & Papéis
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(() => {
    return loadStoredData<AuthUser | null>(STORAGE_KEYS.AUTH_USER, null);
  });

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    return !!loadStoredData<AuthUser | null>(STORAGE_KEYS.AUTH_USER, null);
  });

  const [operator, setOperator] = useState<Operator>(() => {
    const savedUser = loadStoredData<AuthUser | null>(STORAGE_KEYS.AUTH_USER, null);
    if (savedUser) {
      return {
        id: savedUser.id,
        name: savedUser.nome,
        code: savedUser.matricula,
        matricula: savedUser.matricula,
        role: savedUser.cargo,
        cargoCompleto: savedUser.cargoCompleto,
        setor_restrito: savedUser.setor,
        store: savedUser.loja_nome || INITIAL_OPERATOR.store,
        loja_id: savedUser.loja_id || INITIAL_OPERATOR.loja_id,
        shift: INITIAL_OPERATOR.shift,
      };
    }
    return loadStoredData<Operator>(STORAGE_KEYS.OPERATOR, INITIAL_OPERATOR);
  });

  // Papéis de acesso
  const isSaasAdmin = currentUser?.cargo === 'saas_admin' || operator.role === 'saas_admin';
  const isGerente = currentUser?.cargo === 'gerente' || operator.role === 'gerente';

  // Lojas e Funcionários gerenciados
  const [stores, setStores] = useState<Store[]>(() => getStoredStores());
  const [employees, setEmployees] = useState<StoreEmployee[]>(() => getStoredEmployees());
  const [loadedRoles, setRoles] = useState<StoreRole[]>([]);
  const roles = loadedRoles.filter(role => role.loja_id === (currentUser?.loja_id || operator.loja_id));

  const refreshStores = useCallback(async () => {
    const s = await fetchStoresFromDatabase();
    setStores(s);
  }, []);

  const refreshEmployees = useCallback(async (lojaId?: string) => {
    const targetLoja = lojaId || (isSaasAdmin ? 'todas' : (currentUser?.loja_id || operator.loja_id || ''));
    const emps = await fetchStoreEmployees(targetLoja);
    setEmployees(emps);
  }, [currentUser?.loja_id, operator.loja_id, isSaasAdmin]);

  const refreshRoles = useCallback(async () => {
    const lojaId = currentUser?.loja_id || operator.loja_id;
    if (!lojaId) return;
    const remote = await fetchStoreRoles(lojaId, isSaasAdmin || /gerente geral/i.test(currentUser?.cargoCompleto || ''));
    if (remote) setRoles(remote);
  }, [currentUser?.loja_id, currentUser?.cargoCompleto, operator.loja_id, isSaasAdmin]);

  const addStore = async (newStore: Store) => {
    const res = await createStoreInDatabase(newStore);
    if (res.success) {
      await refreshStores();
    }
    return res;
  };

  const deleteStore = async (storeId: string): Promise<{ success: boolean; message?: string; lojaNome?: string }> => {
    const res = await deleteStoreFromDatabase(storeId, currentUser?.matricula || operator.matricula);
    if (res.success) {
      setStores(prev => prev.filter(s => s.id !== storeId));
      setEmployees(prev => prev.filter(e => e.loja_id !== storeId));
      await refreshStores();

      const activeStoreId = currentUser?.loja_id || operator.loja_id;
      if (isAuthenticated && activeStoreId === storeId && !isSaasAdmin) {
        logout();
        setDisconnectedMessage(`A loja ${res.lojaNome || storeId} foi excluída e todas as sessões foram encerradas.`);
      }
    }
    return res;
  };

  const updateStoreUserLimit = async (storeId: string, newLimit: number) => {
    const res = await updateStoreUserLimitInDatabase(storeId, newLimit);
    if (res.success) {
      await refreshStores();
    }
    return res;
  };

  const activeLojaId = operator.loja_id || currentUser?.loja_id || stores[0]?.id || '';
  const currentStoreObj = stores.find(s => s.id === activeLojaId) || stores[0];
  const storeName = currentStoreObj?.nome_loja || operator.store || currentUser?.loja_nome || 'Minha Loja';
  const storeColor = currentStoreObj?.cor_primaria || '#059669';

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--store-color', storeColor);
    }
  }, [storeColor]);

  const updateStoreSettings = async (updates: { nome_loja?: string; cor_primaria?: string }) => {
    const targetId = activeLojaId;
    if (!targetId) {
      return { success: false, error: 'Loja atual não identificada.' };
    }

    const res = await updateStoreSettingsInDatabase(targetId, updates);

    setStores(prev => {
      const exists = prev.some(s => s.id === targetId);
      if (!exists) {
        return [
          {
            id: targetId,
            nome_loja: updates.nome_loja ?? storeName,
            cor_primaria: updates.cor_primaria ?? storeColor,
            limite_usuarios: 50,
            ativa: true,
          },
          ...prev,
        ];
      }
      return prev.map(s =>
        s.id === targetId
          ? {
              ...s,
              ...(updates.nome_loja !== undefined ? { nome_loja: updates.nome_loja } : {}),
              ...(updates.cor_primaria !== undefined ? { cor_primaria: updates.cor_primaria } : {}),
            }
          : s
      );
    });

    if (updates.nome_loja !== undefined) {
      setOperator(prev => ({ ...prev, store: updates.nome_loja! }));
      if (currentUser) {
        const updatedUser = { ...currentUser, loja_nome: updates.nome_loja };
        setCurrentUser(updatedUser);
        saveStoredData(STORAGE_KEYS.AUTH_USER, updatedUser);
      }
    }

    return res;
  };

  const addOrUpdateEmployee = async (emp: StoreEmployee, create = false) => {
    const res = await saveStoreEmployee(emp, create);
    if (res.success) {
      await refreshEmployees(isSaasAdmin ? 'todas' : emp.loja_id);
      if (emp.loja_id && emp.loja_id === (operator.loja_id || '')) {
        const latestMsgs = await fetchChatMessagesFromSupabase(emp.loja_id);
        if (latestMsgs !== null) {
          setChatMessages(latestMsgs);
        }
      }
    }
    return res;
  };

  const toggleEmployeeStatus = async (empId: string, active: boolean) => {
    await toggleStoreEmployeeActive(empId, active);
    await refreshEmployees(isSaasAdmin ? 'todas' : operator.loja_id);
  };

  const deleteEmployee = async (empId: string, matricula?: string) => {
    const res = await deleteStoreEmployee(empId, matricula);
    if (res.success) {
      await refreshEmployees(isSaasAdmin ? 'todas' : operator.loja_id);
    }
    return res;
  };

  const addOrUpdateRole = async (role: StoreRole) => {
    const res = await saveStoreRole(role);
    if (res) {
      await refreshRoles();
    }
    return res;
  };

  // Carregar dados de lojas e funcionários ao autenticar
  useEffect(() => {
    if (isAuthenticated) {
      refreshStores();
      refreshEmployees();
      refreshRoles();
    }
  }, [isAuthenticated, refreshStores, refreshEmployees, refreshRoles]);

  // Ambos os métodos compartilham a mesma inicialização segura da sessão.
  const finishLogin = (result: LoginResult): { success: boolean; message?: string } => {
    if (result.success && result.user) {
      catalogReady.current = '';
      productSyncGeneration.current++;
      setCurrentUser(result.user);
      setIsAuthenticated(true);
      saveStoredData(STORAGE_KEYS.AUTH_USER, result.user);
      if (result.token) {
        saveStoredData(STORAGE_KEYS.AUTH_TOKEN, result.token);
      }
      // Isolamento estrito de estoque ao trocar de usuário/loja:
      // limpa o estado anterior para evitar vazamento entre lojas antes do carregamento sob demanda.
      setProducts([]);
      setDashboardSummary({
        totalProductsCount: 0,
        ruptureCount: 0,
        zeroStockCount: 0,
        ruptureSample: [],
        expiredSample: [],
        sectorCounts: {},
      });
      saveStoredData(STORAGE_KEYS.PRODUCTS, []);

      setOperator(prev => ({
        ...prev,
        id: result.user!.id,
        name: result.user!.nome,
        code: result.user!.matricula,
        matricula: result.user!.matricula,
        role: result.user!.cargo,
        cargoCompleto: result.user!.cargoCompleto,
        store: result.user!.loja_nome || '',
        loja_id: result.user!.loja_id || '',
        setor_restrito: result.user!.setor,
      }));
      triggerScanBeep(true);

      // Redireciona para início ou loja
      if (result.user.cargo === 'gerente') {
        setActiveTab('loja');
      } else {
        setActiveTab('inicio');
      }

      return { success: true };
    }
    return { success: false, message: result.message || 'Falha na autenticação' };
  };

  const login = async (matricula: string, senha: string) => {
    setDisconnectedMessage(null);
    return finishLogin(await loginUser(matricula, senha));
  };
  const loginWithGoogle = async () => finishLogin(await loadAuthenticatedUser(await completeGoogleAuth()));

  const loginWithPasskey = async (
    matriculaHint?: string,
    conditional?: { signal: AbortSignal; claim: () => void },
  ) => {
    setDisconnectedMessage(null);
    try {
      return finishLogin(await authenticateWithPasskey(matriculaHint, conditional) as LoginResult);
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Falha ao usar a chave de acesso.',
        code: error instanceof PasskeyError ? error.code : undefined,
      };
    }
  };

  const [disconnectedMessage, setDisconnectedMessage] = useState<string | null>(null);

  const clearDisconnectedMessage = () => {
    setDisconnectedMessage(null);
  };

  const updateUserPassword = async (newPassword: string, newEmail?: string): Promise<{ success: boolean; message?: string }> => {
    if (!currentUser) return { success: false, message: 'Nenhum usuário conectado.' };
    const res = await changeUserPassword(currentUser.matricula, newPassword, newEmail);
    if (res.success) {
      const updatedUser: AuthUser = {
        ...currentUser,
        primeiro_login: false,
      };
      setCurrentUser(updatedUser);
      saveStoredData(STORAGE_KEYS.AUTH_USER, updatedUser);
      setOperator(prev => ({ ...prev, primeiro_login: false }));
    }
    return res;
  };

  const updateAudit = (auditId: string, updated: Partial<AuditItem>) => {
    setAudits(prev => {
      const idx = prev.findIndex(a => a.id === auditId);
      if (idx === -1) return prev;
      const copy = [...prev];
      copy[idx] = { ...copy[idx], ...updated };
      return copy;
    });
  };

  // Watchdog de Segurança Ativa: Desconecta instantaneamente se o usuário não existir mais no servidor
  useEffect(() => {
    if (!isAuthenticated || !currentUser) return;
    if (currentUser.cargo === 'saas_admin') return;

    let isSubscribed = true;

    const performDisconnect = (companyName?: string) => {
      logout();
      setDisconnectedMessage(`Você foi desconectado por desligamento da empresa ${companyName || operator.store || 'da empresa'}.`);
      triggerScanBeep(false);
    };

    const checkActive = async () => {
      if (!isSubscribed) return;
      try {
        const status = await verifyUserStillActiveRemote(currentUser.matricula, currentUser.loja_id || operator.loja_id);
        if (!status.active && isSubscribed) {
          performDisconnect(status.companyName);
        }
      } catch (err) {
        console.warn('Erro verificação ativa de usuário:', err);
      }
    };

    // 1. Verificação imediata no carregamento
    checkActive();

    // Realtime e foco cobrem mudanças imediatas; watchdog é apenas contingência.
    // Evita uma consulta ao banco a cada 2,5 segundos por aba aberta.
    const timer = setInterval(checkActive, 60_000);

    // 3. Assinatura em Tempo Real (Supabase Realtime) na tabela 'usuarios'
    const unsubscribeRealtime = subscribeToUserStatusRealtime(currentUser.matricula, (comp) => {
      performDisconnect(comp);
    });

    // 3b. Assinatura em Tempo Real para exclusão da loja ou revogação de sessão ativa
    const targetLojaId = currentUser.loja_id || operator.loja_id;
    const unsubscribeStoreDeletion = subscribeToStoreDeletionRealtime(
      targetLojaId,
      currentUser.matricula,
      (comp) => {
        performDisconnect(comp);
      }
    );

    // 4. Ouve alterações no localStorage (ex: gerente desativou ou excluiu funcionário em outra aba)
    const handleStorageEvent = (e: StorageEvent) => {
      if (e.key === 'superpwa_employees_data' || e.key === 'superpwa_stores_data') {
        checkActive();
      }
    };

    window.addEventListener('storage', handleStorageEvent);
    window.addEventListener('focus', checkActive);

    return () => {
      isSubscribed = false;
      clearInterval(timer);
      unsubscribeRealtime();
      unsubscribeStoreDeletion();
      window.removeEventListener('storage', handleStorageEvent);
      window.removeEventListener('focus', checkActive);
    };
  }, [isAuthenticated, currentUser, operator.store, operator.loja_id]);

  const productSyncGeneration = useRef(0);

  const logout = (force = false) => {
    if (isInventoryLocked && !force) return;
    productSyncGeneration.current++;
    catalogReady.current = '';
    invalidateStoreSearchIndex();
    void logoutUser();
    setCurrentUser(null);
    setIsAuthenticated(false);
    setProducts([]);
    setDashboardSummary({
      totalProductsCount: 0,
      ruptureCount: 0,
      zeroStockCount: 0,
      ruptureSample: [],
      expiredSample: [],
      sectorCounts: {},
    });
    setValidities([]);
    setAudits([]);
    setNotifications([]);
    localStorage.removeItem(STORAGE_KEYS.PRODUCTS);
    localStorage.removeItem(STORAGE_KEYS.VALIDITIES);
    localStorage.removeItem(STORAGE_KEYS.AUDITS);
    localStorage.removeItem(STORAGE_KEYS.NOTIFICATIONS);
    localStorage.removeItem(STORAGE_KEYS.AUTH_USER);
    localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
    setActiveTab('inicio');
  };

  const [notifications, setNotifications] = useState<NotificationItem[]>(() => {
    return loadStoredData<NotificationItem[]>(STORAGE_KEYS.NOTIFICATIONS, INITIAL_NOTIFICATIONS);
  });

  const catalogReady = useRef('');
  useEffect(() => {
    if (!isSupabaseConfigured()) {
      saveStoredData(STORAGE_KEYS.PRODUCTS, products);
    }
  }, [products]);

  useEffect(() => {
    saveStoredData(STORAGE_KEYS.VALIDITIES, validities);
  }, [validities]);

  useEffect(() => {
    saveStoredData(STORAGE_KEYS.OPERATOR, operator);
  }, [operator]);

  useEffect(() => {
    saveStoredData(STORAGE_KEYS.NOTIFICATIONS, notifications);
  }, [notifications]);

  // Supabase Cloud Multi-Session Sync & Lightweight Dashboard Summary
  const [isSyncingWithDatabase, setIsSyncingWithDatabase] = useState(false);
  const [lastDatabaseSyncTime, setLastDatabaseSyncTime] = useState<string | null>(null);
  const [isLoadingDashboardSummary, setIsLoadingDashboardSummary] = useState(false);
  const [dashboardSummary, setDashboardSummary] = useState<DashboardStockSummary>({
    totalProductsCount: 0,
    ruptureCount: 0,
    zeroStockCount: 0,
    ruptureSample: [],
    expiredSample: [],
    sectorCounts: {},
  });

  const enrichProductWithMeta = useCallback((item: Product, targetLojaId?: string): Product => {
    const resolvedLoja = targetLojaId || item.loja_id || currentUser?.loja_id || operator.loja_id || '';
    const metaMap = resolvedLoja ? loadProductMetaMap(resolvedLoja) : {};
    const meta = metaMap[item.id];
    const classified = autoClassifyProduct(
      item.name,
      meta?.department || item.department,
      meta?.brand || item.brand
    );

    return {
      ...item,
      price: typeof meta?.price === 'number' && meta.price >= 0 ? meta.price : item.price,
      suggestedDiscountPrice:
        typeof meta?.suggestedDiscountPrice === 'number'
          ? meta.suggestedDiscountPrice
          : item.suggestedDiscountPrice,
      discountPercentage:
        typeof meta?.discountPercentage === 'number'
          ? meta.discountPercentage
          : item.discountPercentage,
      rebaixaStatus: meta?.rebaixaStatus || item.rebaixaStatus,
      brand: meta?.brand || item.brand || classified.brand,
      department: meta?.department || item.department || classified.department,
    };
  }, [currentUser?.loja_id, operator.loja_id]);

  const mergeProductsInMemory = useCallback((items: Product[]) => {
    if (!items || items.length === 0) return;
    setProducts(prev => {
      const map = new Map(prev.map(p => [p.id, p]));
      let changed = false;
      for (const rawItem of items) {
        const item = enrichProductWithMeta(rawItem);
        const existing = map.get(item.id);
        if (
          !existing ||
          existing.stock !== item.stock ||
          existing.name !== item.name ||
          existing.isLockedForEdit !== item.isLockedForEdit ||
          existing.rebaixaStatus !== item.rebaixaStatus ||
          existing.category !== item.category ||
          existing.price !== item.price ||
          existing.suggestedDiscountPrice !== item.suggestedDiscountPrice ||
          existing.brand !== item.brand ||
          existing.department !== item.department
        ) {
          map.set(item.id, item);
          changed = true;
        }
      }
      return changed ? Array.from(map.values()) : prev;
    });
  }, [enrichProductWithMeta]);

  const refreshDashboardSummary = useCallback(async () => {
    const lojaId = currentUser?.loja_id || operator.loja_id;
    const supplierCode = currentUser?.cargo === 'promotor' ? currentUser.codigo_fornecedor?.trim() : undefined;
    if (!lojaId) return;

    if (!isSupabaseConfigured()) {
      const localScoped = loadStoredData<Product[]>(`superpwa_products_${lojaId}`, []);
      const visible = supplierCode ? localScoped.filter(p => p.supplierCode?.trim() === supplierCode) : localScoped;
      setProducts(visible);
      const today = new Date().toISOString().slice(0, 10);
      const sectorCounts: Record<string, number> = {};
      for (const p of visible) {
        const sec = (p.category || 'MERCEARIA').toUpperCase();
        sectorCounts[sec] = (sectorCounts[sec] || 0) + 1;
      }
      setDashboardSummary({
        totalProductsCount: visible.length,
        ruptureCount: visible.filter(p => p.stock <= p.minStock).length,
        zeroStockCount: visible.filter(p => p.stock <= 0).length,
        ruptureSample: visible.filter(p => p.stock <= p.minStock).slice(0, 30),
        expiredSample: visible.filter(p => p.data_vencimento && p.data_vencimento.slice(0, 10) <= today).slice(0, 30),
        sectorCounts,
      });
      return;
    }

    if (!browserOnline) return;
    setIsLoadingDashboardSummary(true);
    try {
      const summary = await fetchDashboardStockSummaryFromSupabase(lojaId, { supplierCode });
      setDashboardSummary(summary);
      mergeProductsInMemory([...summary.ruptureSample, ...summary.expiredSample]);
      setLastDatabaseSyncTime(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    } catch (err) {
      console.warn('Erro ao carregar resumo leve do estoque:', err);
    } finally {
      setIsLoadingDashboardSummary(false);
    }
  }, [browserOnline, currentUser?.loja_id, currentUser?.cargo, currentUser?.codigo_fornecedor, operator.loja_id, mergeProductsInMemory]);

  const hydrateProductsByIds = useCallback(async (ids: string[]): Promise<Product[]> => {
    const lojaId = currentUser?.loja_id || operator.loja_id;
    if (!lojaId || ids.length === 0) return [];
    const fetched = (await fetchProductsByIdsFromSupabase(lojaId, ids)).map(p => enrichProductWithMeta(p, lojaId));
    mergeProductsInMemory(fetched);
    return fetched;
  }, [currentUser?.loja_id, operator.loja_id, mergeProductsInMemory, enrichProductWithMeta]);

  const lookupProductByCode = useCallback(async (code: string): Promise<Product | null> => {
    const lojaId = currentUser?.loja_id || operator.loja_id;
    const raw = code.trim();
    if (!lojaId || !raw) return null;
    const inMemory = products.find(p =>
      p.loja_id === lojaId && matchesExactProductCode(p, raw)
    );
    if (inMemory) return inMemory;
    const remoteRaw = await findProductByCodeFromSupabase(lojaId, raw);
    const remote = remoteRaw ? enrichProductWithMeta(remoteRaw, lojaId) : null;
    if (remote) {
      mergeProductsInMemory([remote]);
    }
    return remote;
  }, [currentUser?.loja_id, operator.loja_id, products, mergeProductsInMemory, enrichProductWithMeta]);

  const loadProductsForSector = useCallback(async (sector?: string): Promise<Product[]> => {
    const lojaId = currentUser?.loja_id || operator.loja_id;
    if (!lojaId) return [];
    const items = (await fetchProductsBySectorFromSupabase(lojaId, sector)).map(p => enrichProductWithMeta(p, lojaId));
    const supplierCode = currentUser?.cargo === 'promotor' ? currentUser.codigo_fornecedor?.trim() : undefined;
    const visible = supplierCode ? items.filter(p => p.supplierCode?.trim() === supplierCode) : items;
    mergeProductsInMemory(visible);
    return visible;
  }, [currentUser?.loja_id, currentUser?.cargo, currentUser?.codigo_fornecedor, operator.loja_id, mergeProductsInMemory, enrichProductWithMeta]);

  const refreshProductsFromDatabase = useCallback(async () => {
    const generation = ++productSyncGeneration.current;
    const lojaId = currentUser?.loja_id || operator.loja_id;
    const supplierCode = currentUser?.codigo_fornecedor?.trim();
    if (!lojaId) {
      setProducts([]);
      saveStoredData(STORAGE_KEYS.PRODUCTS, []);
      return;
    }

    if (!isSupabaseConfigured()) {
      const localScoped = loadStoredData<Product[]>(`superpwa_products_${lojaId}`, []).map(p => enrichProductWithMeta(p, lojaId));
      setProducts(localScoped.filter(p => (p.loja_id === lojaId) && (currentUser?.cargo !== 'promotor' || (Boolean(supplierCode) && p.supplierCode?.trim() === supplierCode))));
      return;
    }

    setIsSyncingWithDatabase(true);
    try {
      const dbProducts = browserOnline ? await fetchProductsFromSupabase(lojaId) : null;
      if (generation !== productSyncGeneration.current || !dbProducts) return;
      const enriched = dbProducts.map(p => enrichProductWithMeta(p, lojaId));
      const visibleProducts = currentUser?.cargo === 'promotor'
        ? enriched.filter(p => Boolean(supplierCode) && p.supplierCode?.trim() === supplierCode)
        : enriched;
      setLastDatabaseSyncTime(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      setProducts(visibleProducts);
    } catch (err) {
      console.warn('Erro ao sincronizar produtos da nuvem:', err);
    } finally {
      if (generation === productSyncGeneration.current) setIsSyncingWithDatabase(false);
    }
  }, [browserOnline, currentUser, operator.loja_id, enrichProductWithMeta]);

  const refreshAuditsFromDatabase = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      const stored = loadStoredData<AuditItem[]>(STORAGE_KEYS.AUDITS, []);
      if (stored && stored.length > 0) {
        setAudits(stored);
      }
      return;
    }
    const lojaId = operator.loja_id || currentUser?.loja_id || '';
    if (!lojaId) return;
    const role = operator.role || currentUser?.cargo || 'operador';
    const isManagerUser = role === 'gerente' || role === 'adm' || role === 'saas_admin' || role === 'master';
    const userSector = operator.setor_restrito || currentUser?.setor;
    const list = await fetchAuditReportsFromDatabase(lojaId, {
      isManager: isManagerUser,
      userSector,
    });
    if (list !== null) {
      setAudits(list);
    }
  }, [operator.loja_id, operator.role, operator.setor_restrito, currentUser?.loja_id, currentUser?.cargo, currentUser?.setor]);

  // No login carrega apenas o resumo leve e relatórios (zero descarga integral do catálogo)
  useEffect(() => {
    if (isAuthenticated) {
      void refreshDashboardSummary();
      void refreshAuditsFromDatabase();
    }
  }, [isAuthenticated, refreshDashboardSummary, refreshAuditsFromDatabase]);

  // Assinatura em Tempo Real (Realtime Channel) para multi-sessões isolada por loja
  // Atualiza apenas itens já carregados em memória e agenda atualização leve do resumo.
  useEffect(() => {
    if (!isAuthenticated || !isSupabaseConfigured()) return;
    const lojaId = currentUser?.loja_id || operator.loja_id || '';
    if (!lojaId) return;

    let summaryTimer: number | null = null;
    const scheduleSummaryRefresh = () => {
      if (summaryTimer !== null) window.clearTimeout(summaryTimer);
      summaryTimer = window.setTimeout(() => {
        summaryTimer = null;
        void refreshDashboardSummary();
      }, 1500);
    };

    const unsubscribe = subscribeToProductsRealtime(lojaId, (event) => {
      if (event.type === 'DELETE') {
        const oldLoja = event.oldRow?.loja_id ? String(event.oldRow.loja_id) : '';
        if (oldLoja && oldLoja !== lojaId) return;

        const removedId = event.oldRow?.id ? String(event.oldRow.id) : '';
        if (!removedId) {
          scheduleSummaryRefresh();
          return;
        }
        setProducts(prev => prev.filter(p => p.id !== removedId));
        scheduleSummaryRefresh();
        return;
      }

      if (!event.row || !event.row.id) {
        scheduleSummaryRefresh();
        return;
      }

      // Garantia estrita: linhas sem loja_id ou de outra loja não entram na lista local.
      const rowLoja = event.row.loja_id ? String(event.row.loja_id) : '';
      if (!rowLoja || rowLoja !== lojaId) return;

      const mapped = enrichProductWithMeta(mapProductRow(event.row, lojaId), lojaId);
      if (currentUser?.cargo === 'promotor' && (!currentUser.codigo_fornecedor || mapped.supplierCode?.trim() !== currentUser.codigo_fornecedor.trim())) {
        setProducts(prev => prev.filter(p => p.id !== mapped.id));
        scheduleSummaryRefresh();
        return;
      }
      setProducts(prev => {
        const index = prev.findIndex(p => p.id === mapped.id);
        if (index >= 0) {
          return prev.map((p, i) => (i === index ? mapped : p));
        }
        return event.type === 'INSERT' ? [mapped, ...prev] : prev;
      });
      scheduleSummaryRefresh();
    }, () => {
      invalidateStockCache(lojaId);
      scheduleSummaryRefresh();
    });
    return () => {
      if (summaryTimer !== null) window.clearTimeout(summaryTimer);
      unsubscribe();
    };
  }, [isAuthenticated, refreshDashboardSummary, operator.loja_id, currentUser?.loja_id, currentUser?.cargo, currentUser?.codigo_fornecedor]);

  const queueSyncInProgress = useRef(false);
  const syncOfflineQueue = useCallback(async () => {
    const lojaId = currentUser?.loja_id || operator.loja_id;
    const ownerId = currentUser?.id;
    if (!isAuthenticated || !effectiveOnline || queueSyncInProgress.current || !ownerId || !lojaId) return;
    const scoped = offlineQueue.filter(action => action.ownerId === ownerId && action.lojaId === lojaId);
    if (!scoped.length) return;
    queueSyncInProgress.current = true;
    const record=captureUsage(), start=performance.now();
    let failed=true;
    try {
      const completed = new Set(await syncOfflineQueueToSupabase(scoped, lojaId, ownerId));
      failed=completed.size!==scoped.length;
      if (!completed.size) return;
      setOfflineQueue(current => current.filter(action => !completed.has(action.id)));
    } finally {
      record('sync',performance.now()-start,failed);
      queueSyncInProgress.current = false;
    }
  }, [currentUser?.id, currentUser?.loja_id, effectiveOnline, isAuthenticated, offlineQueue, operator.loja_id]);

  useBackgroundSync({
    onSyncTriggered: syncOfflineQueue,
    hasPendingItems: offlineQueue.some(action => action.ownerId === currentUser?.id && Boolean(action.ownerId)),
  });
  useEffect(() => { void syncOfflineQueue(); }, [syncOfflineQueue]);

  const clearOfflineQueue = () => {
    if (!currentUser?.id) return;
    const lojaId = currentUser.loja_id || operator.loja_id;
    setOfflineQueue(current => current.filter(action => action.ownerId !== currentUser.id || action.lojaId !== lojaId));
  };

  // Actions
  const addProduct = (newProductData: Omit<Product, 'id'>): Product => {
    const lojaId = currentUser?.loja_id || operator.loja_id || newProductData.loja_id || '';
    const classified = autoClassifyProduct(
      newProductData.name,
      newProductData.department,
      newProductData.brand
    );
    const newProduct: Product = {
      ...newProductData,
      brand: newProductData.brand || classified.brand,
      department: newProductData.department || classified.department,
      loja_id: lojaId,
      id: `prod-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      lastUpdated: new Date().toISOString(),
    };

    saveProductMetaEntry(lojaId, newProduct.id, {
      price: newProduct.price,
      suggestedDiscountPrice: newProduct.suggestedDiscountPrice,
      discountPercentage: newProduct.discountPercentage,
      brand: newProduct.brand,
      department: newProduct.department,
    });

    setProducts(prev => {
      // Se já existir pelo código EAN, atualiza os campos e a quantidade
      const existingIdx = prev.findIndex(p => p.ean === newProduct.ean);
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = {
          ...copy[existingIdx],
          ...newProduct,
          stock: newProduct.stock,
          category: newProduct.category || copy[existingIdx].category,
          brand: newProduct.brand || copy[existingIdx].brand,
          department: newProduct.department || copy[existingIdx].department,
        };
        return copy;
      }
      return [newProduct, ...prev];
    });

    if (!effectiveOnline) {
      setOfflineQueue(prev => [
        ...prev,
        {
          id: crypto.randomUUID(),
          ownerId: currentUser?.id,
          lojaId: currentUser?.loja_id || operator.loja_id,
          type: 'ADD_PRODUCT',
          payload: newProduct,
          timestamp: new Date().toISOString(),
        },
      ]);
    }

    invalidateStockCache(currentUser?.loja_id || operator.loja_id);
    return newProduct;
  };

  /**
   * Importação Segura em Lote por Setor:
   * Quando importar uma planilha do setor X, os produtos do setor Y, Z, etc. NUNCA são substituídos!
   * Apenas os produtos daquele setor específico são adicionados ou atualizados.
   */
  const importProductsBatch = (newItems: SpreadsheetProductItem[], targetSetor: SetorLoja, lojaId: string) => {
    setProducts(prev => {
      // 1. Isola e preserva todos os produtos dos outros setores
      const otherSectors = prev.filter(
        p => (p.category || '').toUpperCase() !== targetSetor.toUpperCase()
      );

      // 2. Setor atual
      const currentSector = prev.filter(
        p => (p.category || '').toUpperCase() === targetSetor.toUpperCase()
      );
      const sectorMap = new Map<string, Product>();
      currentSector.forEach(p => sectorMap.set(p.ean, p));

      newItems.forEach(item => {
        const cleanEan = item.ean.trim();
        const itemName = item.name.trim();
        const existing = sectorMap.get(cleanEan);
        const classified = autoClassifyProduct(
          itemName || existing?.name || '',
          item.department || existing?.department,
          item.brand || existing?.brand
        );
        if (existing) {
          sectorMap.set(cleanEan, {
            ...existing,
            name: itemName || existing.name,
            supplierCode: item.supplierCode?.trim() || existing.supplierCode,
            reducedCode: item.reducedCode?.trim() || existing.reducedCode,
            stock: item.quantity,
            category: targetSetor,
            department: classified.department,
            brand: classified.brand,
            location: `Gôndola - ${targetSetor}`,
            lastUpdated: new Date().toISOString(),
          });
        } else {
          const newProd: Product = {
            id: `prod-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
            name: itemName,
            ean: cleanEan,
            supplierCode: item.supplierCode?.trim() || undefined,
            reducedCode: item.reducedCode?.trim() || undefined,
            category: targetSetor,
            department: classified.department,
            brand: classified.brand,
            stock: item.quantity,
            minStock: 10,
            price: 9.90,
            location: `Gôndola - ${targetSetor}`,
            loja_id: lojaId,
            lastUpdated: new Date().toISOString(),
          };
          sectorMap.set(cleanEan, newProd);
        }
      });

      const updated = [...otherSectors, ...Array.from(sectorMap.values())];
      invalidateStockCache(lojaId);
      return updated;
    });
  };

  const lockProductForEdit = (productId: string, lockedByName: string): boolean => {
    const prod = products.find(p => p.id === productId);
    if (!prod) return false;

    // Se já estiver bloqueado por outro operador (expira após 10 minutos para não travar para sempre)
    if (prod.isLockedForEdit && prod.lockedBy && prod.lockedBy !== lockedByName) {
      if (prod.lockedAt) {
        const lockAgeMs = Date.now() - new Date(prod.lockedAt).getTime();
        if (lockAgeMs < 10 * 60 * 1000) {
          return false;
        }
      } else {
        return false;
      }
    }

    setProducts(prev =>
      prev.map(p =>
        p.id === productId
          ? {
              ...p,
              isLockedForEdit: true,
              lockedBy: lockedByName,
              lockedAt: new Date().toISOString(),
            }
          : p
      )
    );
    lockProductInSupabase(productId, lockedByName, currentUser?.loja_id || operator.loja_id);
    return true;
  };

  const unlockProductForEdit = (productId: string) => {
    setProducts(prev =>
      prev.map(p =>
        p.id === productId
          ? {
              ...p,
              isLockedForEdit: false,
              lockedBy: undefined,
              lockedAt: undefined,
            }
          : p
      )
    );
    unlockProductInSupabase(productId, currentUser?.loja_id || operator.loja_id);
  };

  const updateProductDetails = async (
    productId: string, 
    updates: Partial<Product>
  ): Promise<{ success: boolean; error?: string }> => {
    const targetLoja = currentUser?.loja_id || operator.loja_id || '';
    const existingProd = products.find(p => p.id === productId);
    const classified = autoClassifyProduct(
      updates.name || existingProd?.name || '',
      updates.department ?? existingProd?.department,
      updates.brand ?? existingProd?.brand
    );

    const enrichedUpdates: Partial<Product> = {
      ...updates,
      brand: updates.brand ?? existingProd?.brand ?? classified.brand,
      department: updates.department ?? existingProd?.department ?? classified.department,
    };

    saveProductMetaEntry(targetLoja, productId, {
      ...(enrichedUpdates.price !== undefined ? { price: enrichedUpdates.price } : {}),
      ...(enrichedUpdates.suggestedDiscountPrice !== undefined
        ? { suggestedDiscountPrice: enrichedUpdates.suggestedDiscountPrice }
        : {}),
      ...(enrichedUpdates.discountPercentage !== undefined
        ? { discountPercentage: enrichedUpdates.discountPercentage }
        : {}),
      ...(enrichedUpdates.brand !== undefined ? { brand: enrichedUpdates.brand } : {}),
      ...(enrichedUpdates.department !== undefined ? { department: enrichedUpdates.department } : {}),
      ...(enrichedUpdates.rebaixaStatus !== undefined
        ? { rebaixaStatus: enrichedUpdates.rebaixaStatus }
        : {}),
    });

    setProducts(prev =>
      prev.map(p => {
        if (p.id !== productId) return p;
        return {
          ...p,
          ...enrichedUpdates,
          isLockedForEdit: false,
          lockedBy: undefined,
          lockedAt: undefined,
          lastUpdated: new Date().toISOString(),
        };
      })
    );

    const res = await updateProductInSupabase(productId, enrichedUpdates, targetLoja);
    invalidateStockCache(targetLoja);
    return res;
  };

  const updateProductStock = (id: string, options: { delta?: number; exact?: number }) => {
    setProducts(prev =>
      prev.map(p => {
        if (p.id !== id) return p;
        let newStock = p.stock;
        if (typeof options.exact === 'number') {
          newStock = Math.max(0, options.exact);
        } else if (typeof options.delta === 'number') {
          newStock = Math.max(0, p.stock + options.delta);
        }
        return {
          ...p,
          stock: newStock,
          lastUpdated: new Date().toISOString(),
        };
      })
    );

    invalidateStockCache(currentUser?.loja_id || operator.loja_id);

    if (!effectiveOnline) {
      setOfflineQueue(prev => [
        ...prev,
        {
          id: crypto.randomUUID(),
          ownerId: currentUser?.id,
          lojaId: currentUser?.loja_id || operator.loja_id,
          type: 'UPDATE_STOCK',
          payload: { id, ...options },
          timestamp: new Date().toISOString(),
        },
      ]);
    }
  };

  const setProductRebaixaStatus = (id: string, nextStatus: Product['rebaixaStatus']) => {
    const target = products.find(p => p.id === id);
    if (!target) return;

    const targetLoja = currentUser?.loja_id || operator.loja_id || '';
    saveProductMetaEntry(targetLoja, id, { rebaixaStatus: nextStatus });

    setProducts(prev =>
      prev.map(p =>
        p.id === id
          ? {
              ...p,
              rebaixaStatus: nextStatus,
              lastUpdated: new Date().toISOString(),
            }
          : p
      )
    );

    invalidateStockCache(targetLoja);

    triggerScanBeep(true);
    if (nextStatus === 'confirmed') {
      setNotifications(prev => [
        {
          id: `notif-rebaixa-${id}-${Date.now()}`,
          title: 'Rebaixa Confirmada',
          message: `Rebaixa confirmada para "${target.name}".`,
          type: 'warning',
          timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
          read: false,
        },
        ...prev,
      ]);
    }
  };

  const removeProduct = (id: string) => {
    setProducts(prev => prev.filter(p => p.id !== id));
    invalidateStockCache(currentUser?.loja_id || operator.loja_id);
  };

  const addValidity = (newValidityData: Omit<ValidityItem, 'id'>): ValidityItem => {
    const newValidity: ValidityItem = {
      ...newValidityData,
      id: `val-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    };
    setValidities(prev => [newValidity, ...prev]);
    return newValidity;
  };

  const updateValidityItem = (validityId: string, updates: Partial<ValidityItem>) => {
    setValidities(prev =>
      prev.map(v => (v.id === validityId ? { ...v, ...updates } : v))
    );
  };

  const saveConferredValidity = async (
    productId: string,
    expiresOn: string,
    quantity: number,
    add = false
  ): Promise<boolean> => {
    const lojaId = currentUser?.loja_id || operator.loja_id || '';
    const linked = products.find(p => p.id === productId);
    const expected = linked?.stock ?? quantity;

    if (isSupabaseConfigured() && lojaId) {
      try {
        const ok = await saveValidityCount(lojaId, productId, expiresOn, quantity, expected, add);
        if (ok) return true;
      } catch (err) {
        console.warn('Falha ao gravar validade na auditoria remota, salvando localmente:', err);
      }
    }

    // Fallback local quando offline ou sem Supabase
    const cleanDate = expiresOn.slice(0, 10);
    const diffMs = Date.parse(cleanDate) - Date.now();
    const diffDays = Math.ceil(diffMs / 86400000);
    const status: 'urgent' | 'warning' | 'ok' = diffDays <= 5 ? 'urgent' : diffDays <= 15 ? 'warning' : 'ok';

    const existing = validities.find(
      v => v.productId === productId && v.dueDate.slice(0, 10) === cleanDate
    );
    if (existing) {
      updateValidityItem(existing.id, {
        quantity: add ? existing.quantity + quantity : quantity,
        status,
      });
    } else if (quantity > 0) {
      addValidity({
        productId,
        name: linked?.name || 'Produto em Validade',
        batch: `LOT-${cleanDate.replace(/-/g, '')}`,
        dueDate: cleanDate,
        quantity,
        status,
      });
    }
    return true;
  };

  const applyDiscount = (validityId: string, percentage: number) => {
    setValidities(prev =>
      prev.map(v => (v.id === validityId ? { ...v, discountApplied: true, discountPercentage: percentage } : v))
    );
    const item = validities.find(v => v.id === validityId);
    if (item) {
      setNotifications(prev => [
        {
          id: `notif-${Date.now()}`,
          title: 'Desconto Aplicado',
          message: `${percentage}% de desconto aplicado em "${item.name}" para acelerar saída antes do vencimento.`,
          type: 'info',
          timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
          read: false,
        },
        ...prev,
      ]);
    }
  };

  const addAudit = (auditData: Omit<AuditItem, 'id' | 'date'>): AuditItem => {
    const newAudit: AuditItem = {
      ...auditData,
      id: `audit-${Date.now()}`,
      date: new Date().toISOString(),
    };
    setAudits(prev => [newAudit, ...prev]);
    return newAudit;
  };

  const resetAllData = () => {
    setProducts([]);
    setValidities([]);
    setAudits([]);
    setNotifications([]);
    setOfflineQueue([]);
    localStorage.removeItem(STORAGE_KEYS.PRODUCTS);
    localStorage.removeItem(STORAGE_KEYS.VALIDITIES);
    localStorage.removeItem(STORAGE_KEYS.AUDITS);
    localStorage.removeItem(STORAGE_KEYS.NOTIFICATIONS);
    localStorage.removeItem(STORAGE_KEYS.OFFLINE_QUEUE);
  };

  const updateOperator = (newOperatorData: Partial<Operator>) => {
    setOperator(prev => ({ ...prev, ...newOperatorData }));
  };

  // =========================================================================
  // AVARIAS NO ESTOQUE (PERDAS, QUEBRAS E TROCAS)
  // =========================================================================
  const [avarias, setAvarias] = useState<AvariaItem[]>(() => {
    return getStoredAvarias(operator.loja_id);
  });

  const refreshAvarias = useCallback(async () => {
    const lojaId = operator.loja_id || '';
    const list = await fetchAvariasFromDatabase(lojaId);
    setAvarias(list);
  }, [operator.loja_id]);

  const addAvaria = async (
    avariaData: Omit<AvariaItem, 'id' | 'registrado_em' | 'timestamp'>
  ): Promise<{ success: boolean; data?: AvariaItem; synced: boolean }> => {
    const res = await saveAvariaInDatabase(avariaData);

    if (res.data) {
      setAvarias(prev => [res.data!, ...prev.filter(a => a.id !== res.data!.id)]);

      // A avaria é uma perda real: dá baixa no estoque do produto afetado.
      const target = products.find(
        p => p.ean === res.data!.codigo_barras || p.secondaryEan === res.data!.codigo_barras
      );
      if (target && res.data!.quantidade > 0) {
        updateProductStock(target.id, { delta: -res.data!.quantidade });
      }

      triggerScanBeep(true);
      setNotifications(prev => [
        {
          id: `notif-avaria-${res.data!.id}`,
          title: 'Avaria Registrada',
          message: `${res.data!.quantidade}x "${res.data!.produto_nome}" registrada como ${res.data!.tipo_avaria} (${res.data!.para_troca ? 'Para Troca' : 'Sem Troca'}).`,
          type: 'warning',
          timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
          read: false,
        },
        ...prev,
      ]);
    }

    return { success: res.success, data: res.data, synced: res.synced };
  };

  // Carrega as avarias e assina o canal em tempo real ao autenticar
  useEffect(() => {
    if (!isAuthenticated) return;
    const lojaId = operator.loja_id || '';

    refreshAvarias();

    const unsub = subscribeToAvariasRealtime(lojaId, (newAv) => {
      setAvarias(prev => [newAv, ...prev.filter(a => a.id !== newAv.id)]);
    });

    return () => unsub();
  }, [isAuthenticated, operator.loja_id, refreshAvarias]);

  const processExpiredProductsToAvaria = useCallback(
    async (
      expiredLots: Array<{
        product: Product;
        expiresOn: string;
        quantity: number;
        manualValidityId?: string;
      }>
    ): Promise<number> => {
      const lojaId = currentUser?.loja_id || operator.loja_id || '';
      if (!lojaId || expiredLots.length === 0) return 0;

      const locks = loadProcessedExpiredLocks(lojaId);
      let movedCount = 0;

      for (const lot of expiredLots) {
        const cleanDate = lot.expiresOn.slice(0, 10);
        const qty = Math.max(0, Math.round(lot.quantity));
        if (!cleanDate || qty <= 0) continue;

        const lockKey = buildExpiredLockKey(lot.product.id, cleanDate);
        if (locks.has(lockKey)) continue;

        // Trava adicional contra duplicidade em avarias já registradas no mesmo dia/EAN
        const alreadyInAvarias = avarias.some(
          a =>
            a.loja_id === lojaId &&
            a.tipo_avaria === 'Prazo de validade expirado' &&
            a.codigo_barras === (lot.product.ean || lot.product.id) &&
            a.quantidade === qty &&
            Date.now() - a.timestamp < 7 * 86400000
        );
        if (alreadyInAvarias) {
          markExpiredLotProcessed(lojaId, lockKey);
          locks.add(lockKey);
          continue;
        }

        markExpiredLotProcessed(lojaId, lockKey);
        locks.add(lockKey);

        const res = await saveAvariaInDatabase({
          loja_id: lojaId,
          codigo_barras: lot.product.ean || lot.product.reducedCode || lot.product.id,
          codigo_reduzido: lot.product.reducedCode,
          produto_nome: lot.product.name,
          quantidade: qty,
          tipo_avaria: 'Prazo de validade expirado',
          para_troca: false,
          setor: lot.product.category,
          registrado_por_nome: 'Automático (Validade Expirada)',
          registrado_por_matricula: currentUser?.matricula || operator.matricula || 'SISTEMA',
        });

        if (res.data) {
          setAvarias(prev => [res.data!, ...prev.filter(a => a.id !== res.data!.id)]);

          // Abate estoque do produto afetado
          const nextStock = Math.max(0, (lot.product.stock ?? 0) - qty);
          updateProductStock(lot.product.id, { exact: nextStock });
          if (isSupabaseConfigured()) {
            void updateProductInSupabase(lot.product.id, { stock: nextStock }, lojaId);
          }

          // Zera o lote expirado na origem para sair da lista ativa de validade
          if (lot.manualValidityId) {
            setValidities(prev =>
              prev.map(v =>
                v.id === lot.manualValidityId
                  ? { ...v, quantity: 0, autoAvariaProcessed: true }
                  : v
              )
            );
          } else if (isSupabaseConfigured()) {
            void saveValidityCount(lojaId, lot.product.id, cleanDate, 0, nextStock, false).catch(() => {});
          }

          const brDate = cleanDate.split('-').reverse().join('/');
          const notifId = `notif-expired-avaria-${lockKey}`;
          const timestampLabel = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          const notifTitle = 'Produto Vencido Enviado à Avaria';
          const notifMsg = `${qty}x "${lot.product.name}" venceu em ${brDate}, foi abatido do estoque e enviado automaticamente para Avarias.`;

          saveStoreRoleNotification(lojaId, {
            id: notifId,
            title: notifTitle,
            message: notifMsg,
            type: 'urgent',
            timestamp: timestampLabel,
            readByMatriculas: [],
            targetRoles: ['gerente', 'gestor', 'adm', 'master', 'saas_admin'],
            lojaId,
            createdAt: Date.now(),
          });

          setNotifications(prev => {
            if (prev.some(n => n.id === notifId)) return prev;
            return [
              {
                id: notifId,
                title: notifTitle,
                message: notifMsg,
                type: 'urgent',
                timestamp: timestampLabel,
                read: false,
                targetRoles: ['gerente', 'gestor', 'adm', 'master', 'saas_admin'],
                lojaId,
              },
              ...prev,
            ];
          });

          const userRoleLower = (currentUser?.cargo || operator.role || '').toLowerCase();
          const fullRoleLower = (currentUser?.cargoCompleto || operator.cargoCompleto || '').toLowerCase();
          const isManagerOrGestor =
            ['gerente', 'adm', 'master', 'saas_admin'].includes(userRoleLower) ||
            /gerente|gestor/i.test(fullRoleLower);

          if (isManagerOrGestor) {
            showPWAPushNotification(notifTitle, {
              body: notifMsg,
              tag: notifId,
            });
          }

          movedCount++;
        }
      }

      if (movedCount > 0) {
        invalidateStockCache(lojaId);
      }
      return movedCount;
    },
    [avarias, currentUser?.cargo, currentUser?.cargoCompleto, currentUser?.loja_id, currentUser?.matricula, operator.cargoCompleto, operator.loja_id, operator.matricula, operator.role]
  );

  const notifyExpiringProducts = useCallback(
    (expiringLots: Array<{ productName: string; daysRemaining: number; quantity: number }>) => {
      const lojaId = currentUser?.loja_id || operator.loja_id || '';
      if (!lojaId || expiringLots.length === 0) return;

      const todayKey = new Date().toISOString().slice(0, 10);
      const sessionKey = `superpwa_expiring_alert_${lojaId}_${todayKey}`;
      try {
        if (sessionStorage.getItem(sessionKey) === String(expiringLots.length)) return;
        sessionStorage.setItem(sessionKey, String(expiringLots.length));
      } catch {
        // ignore
      }

      const criticalCount = expiringLots.filter(i => i.daysRemaining <= 5).length;
      const warningCount = expiringLots.filter(i => i.daysRemaining > 5 && i.daysRemaining <= 15).length;
      if (criticalCount === 0 && warningCount === 0) return;

      const firstItem = expiringLots[0];
      const notifId = `notif-expiring-${lojaId}-${todayKey}`;
      const title =
        criticalCount > 0
          ? `${criticalCount} ${criticalCount === 1 ? 'produto vencendo em até 5 dias' : 'produtos vencendo em até 5 dias'}`
          : `${warningCount} ${warningCount === 1 ? 'produto em atenção de validade' : 'produtos em atenção de validade'}`;
      const message =
        expiringLots.length === 1
          ? `"${firstItem.productName}" (${firstItem.quantity} un) vence em ${firstItem.daysRemaining}d. Avalie rebaixa sugerida.`
          : `Destaque: "${firstItem.productName}" (${firstItem.quantity} un · ${firstItem.daysRemaining}d) e mais ${expiringLots.length - 1} itens próximos do vencimento.`;

      setNotifications(prev => {
        const filtered = prev.filter(n => n.id !== notifId);
        return [
          {
            id: notifId,
            title,
            message,
            type: criticalCount > 0 ? 'urgent' : 'warning',
            timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
            read: false,
            lojaId,
          },
          ...filtered,
        ];
      });
    },
    [currentUser?.loja_id, operator.loja_id]
  );

  // Carrega notificações persistidas direcionadas ao cargo (gestor / gerente) ao autenticar
  useEffect(() => {
    if (!isAuthenticated) return;
    const lojaId = currentUser?.loja_id || operator.loja_id || '';
    if (!lojaId) return;
    const myMatricula = currentUser?.matricula || operator.matricula || '';
    const stored = loadStoreRoleNotifications(lojaId);
    if (stored.length === 0) return;

    setNotifications(prev => {
      const existingIds = new Set(prev.map(n => n.id));
      const additions: NotificationItem[] = stored
        .filter(s => !existingIds.has(s.id))
        .map(s => ({
          id: s.id,
          title: s.title,
          message: s.message,
          type: s.type,
          timestamp: s.timestamp,
          read: (s.readByMatriculas || []).includes(myMatricula),
          targetRoles: s.targetRoles,
          lojaId: s.lojaId,
        }));
      return additions.length > 0 ? [...additions, ...prev] : prev;
    });
  }, [isAuthenticated, currentUser?.loja_id, currentUser?.matricula, operator.loja_id, operator.matricula]);

  const isNotificationVisibleForUser = useCallback(
    (notif: NotificationItem): boolean => {
      const lojaId = currentUser?.loja_id || operator.loja_id || '';
      if (notif.lojaId && lojaId && notif.lojaId !== lojaId) return false;
      if (!notif.targetRoles || notif.targetRoles.length === 0) return true;

      const userRole = (currentUser?.cargo || operator.role || '').toLowerCase();
      const userFullRole = (currentUser?.cargoCompleto || operator.cargoCompleto || '').toLowerCase();

      return notif.targetRoles.some(target => {
        const t = target.toLowerCase();
        return userRole === t || userFullRole.includes(t);
      });
    },
    [currentUser?.cargo, currentUser?.cargoCompleto, currentUser?.loja_id, operator.cargoCompleto, operator.loja_id, operator.role]
  );

  const visibleNotifications = notifications.filter(isNotificationVisibleForUser);

  const markNotificationAsRead = (id: string) => {
    const lojaId = currentUser?.loja_id || operator.loja_id || '';
    const myMatricula = currentUser?.matricula || operator.matricula || '';
    if (lojaId) markStoreRoleNotificationRead(lojaId, id, myMatricula);
    setNotifications(prev => prev.map(n => (n.id === id ? { ...n, read: true } : n)));
  };

  const markAllNotificationsAsRead = () => {
    const lojaId = currentUser?.loja_id || operator.loja_id || '';
    const myMatricula = currentUser?.matricula || operator.matricula || '';
    if (lojaId) markStoreRoleNotificationRead(lojaId, '*', myMatricula);
    setNotifications(prev =>
      prev.map(n => (isNotificationVisibleForUser(n) ? { ...n, read: true } : n))
    );
  };

  const unreadCount = visibleNotifications.filter(n => !n.read).length;

  // Scanner modal global state
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [scannerCallback, setScannerCallback] = useState<((barcode: string) => void) | null>(null);
  const [scannerCameraOnly, setScannerCameraOnly] = useState(false);

  const openScanner = (cb?: (barcode: string) => void, options?: { cameraOnly?: boolean }) => {
    if (cb) {
      setScannerCallback(() => cb);
    } else {
      setScannerCallback(null);
    }
    setScannerCameraOnly(Boolean(options?.cameraOnly));
    setIsScannerOpen(true);
  };

  const closeScanner = () => {
    setIsScannerOpen(false);
    setScannerCallback(null);
    setScannerCameraOnly(false);
  };

  // =========================================================================
  // SISTEMA DE CHAT OPERACIONAL (GRUPO DA LOJA E CONVERSAS COM LÍDERES)
  // =========================================================================
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(() => {
    if (isSupabaseConfigured()) {
      clearObsoleteChatCache();
      return [];
    }
    return getStoredChatMessages(operator.loja_id);
  });
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [directLeaderMatricula, setDirectLeaderMatricula] = useState<string | undefined>(undefined);
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  const openChat = (targetLeaderMatricula?: string) => {
    setDirectLeaderMatricula(targetLeaderMatricula);
    setIsChatOpen(true);
    setUnreadChatCount(0);
    const lojaId = operator.loja_id || '';
    if (lojaId) {
      fetchChatMessagesFromSupabase(lojaId).then((msgs) => {
        if (msgs !== null) setChatMessages(msgs);
      });
    }
  };

  const closeChat = () => {
    setIsChatOpen(false);
    setDirectLeaderMatricula(undefined);
  };

  const sendChatMessage = async (msgData: {
    canal_tipo: 'grupo' | 'direto_lider';
    destinatario_id?: string;
    destinatario_nome?: string;
    conteudo: string;
    is_anonimo: boolean;
  }) => {
    const senderMatricula = operator.code || operator.matricula || '';
    const fullCargo = resolveFullRoleLabel(
      operator.cargoCompleto || operator.role,
      senderMatricula,
      employees
    );
    const filteredContent = censorProfanity(msgData.conteudo.trim());

    const res = await sendChatMessageToSupabase({
      loja_id: operator.loja_id || '',
      canal_tipo: msgData.canal_tipo,
      destinatario_id: msgData.destinatario_id,
      destinatario_nome: msgData.destinatario_nome,
      remetente_matricula: senderMatricula,
      remetente_nome: msgData.is_anonimo ? 'Operador Anônimo' : (operator.name || 'Operador'),
      remetente_cargo: msgData.is_anonimo ? 'Sigilo Operacional' : fullCargo,
      is_anonimo: msgData.is_anonimo,
      conteudo: filteredContent,
    });

    if (res.data) {
      setChatMessages(prev => {
        const filtered = prev.filter(m => m.id !== res.data!.id);
        return [...filtered, res.data!];
      });
      triggerScanBeep(true);
    }
  };

  // Refs mantêm a assinatura do canal ESTÁVEL durante toda a sessão.
  // Sem elas, abrir/fechar o chat recriaria a assinatura a cada vez,
  // derrubando e reconstruindo o WebSocket desnecessariamente.
  const isChatOpenRef = useRef(isChatOpen);
  useEffect(() => {
    isChatOpenRef.current = isChatOpen;
  }, [isChatOpen]);

  const chatOwnerRef = useRef<string>(operator.code || operator.matricula || '');
  useEffect(() => {
    chatOwnerRef.current = operator.code || operator.matricula || '';
  }, [operator.code, operator.matricula]);

  const operatorRef = useRef(operator);
  useEffect(() => {
    operatorRef.current = operator;
  }, [operator]);

  const employeesRef = useRef(employees);
  useEffect(() => {
    employeesRef.current = employees;
  }, [employees]);

  // Abre o chat automaticamente ao clicar em uma notificação PWA
  useEffect(() => {
    const onOpenChatEvent = () => setIsChatOpen(true);
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'OPEN_CHAT_FROM_NOTIFICATION') {
        setIsChatOpen(true);
        setUnreadChatCount(0);
      }
    };
    window.addEventListener('superpwa:open-chat', onOpenChatEvent);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }
    return () => {
      window.removeEventListener('superpwa:open-chat', onOpenChatEvent);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, []);

  // Carregar mensagens do chat e registrar canal em tempo real
  useEffect(() => {
    if (!isAuthenticated) return;
    const lojaId = operator.loja_id || '';

    const syncFromDatabase = (msgs: ChatMessage[] | null) => {
      if (msgs === null) return;
      setChatMessages(msgs);
    };

    fetchChatMessagesFromSupabase(lojaId).then(syncFromDatabase);

    const unsubscribe = subscribeToChatRealtime(
      lojaId,
      (newMsg) => {
        setChatMessages(prev => {
          const idx = prev.findIndex(m => m.id === newMsg.id);
          if (idx !== -1) {
            const copy = [...prev];
            copy[idx] = newMsg;
            return copy;
          }
          return [...prev, newMsg];
        });

        if (newMsg.remetente_matricula === 'SISTEMA') {
          if (!isChatOpenRef.current) {
            setUnreadChatCount(c => c + 1);
          }
          return;
        }

        const myMatricula = chatOwnerRef.current;
        const isFromMe = newMsg.remetente_matricula === myMatricula;

        if (!isFromMe) {
          const targetEval = evaluateMessageNotificationTarget(
            newMsg,
            {
              matricula: myMatricula,
              name: operatorRef.current.name,
              sector: operatorRef.current.setor_restrito,
            },
            employeesRef.current
          );

          // Quando há menção direcionada (@setor ou @usuario) ou canal privado,
          // apenas os usuários-alvo recebem alerta/notificação push
          if (!targetEval.shouldNotify) {
            return;
          }

          if (!isChatOpenRef.current) {
            setUnreadChatCount(c => c + 1);
          }

          // Toca o alerta sonoro de mensagem
          const isSoundEnabled = localStorage.getItem('superpwa_sound_enabled') !== 'false';
          if (isSoundEnabled) {
            triggerScanBeep(true);
          }

          const mentionPrefix = targetEval.isDirectMentionToMe
            ? '🔔 Menção direta'
            : targetEval.isSectorMentionToMe
            ? `🏷️ Setor ${targetEval.mentionedSectors.join(', ')}`
            : null;

          const notifTitle =
            newMsg.canal_tipo === 'direto_lider'
              ? `🔒 Falar com Líderes (${newMsg.remetente_nome})`
              : mentionPrefix
              ? `${mentionPrefix} • ${newMsg.remetente_nome}`
              : `💬 Grupo (${newMsg.remetente_nome})`;

          const cleanBody = censorProfanity(newMsg.conteudo);

          // Adiciona notificação formal na central de notificações
          setNotifications(prev => [
            {
              id: `notif-chat-${newMsg.id}-${Date.now()}`,
              title: notifTitle,
              message: cleanBody,
              type: targetEval.isDirectMentionToMe || targetEval.isSectorMentionToMe ? 'urgent' : 'info',
              timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
              read: false,
            },
            ...prev,
          ]);

          // Dispara Notificação Push PWA via Service Worker (mobile + desktop)
          showPWAPushNotification(notifTitle, {
            body: cleanBody,
            tag: `chat-${newMsg.canal_tipo}-${newMsg.id}`,
            data: { messageId: newMsg.id, canal: newMsg.canal_tipo },
          });
        }
      },
      (deletedId) => {
        setChatMessages(prev => prev.filter(m => m.id !== deletedId));
      }
    );

    const handleWindowFocus = () => {
      fetchChatMessagesFromSupabase(lojaId).then(syncFromDatabase);
    };
    window.addEventListener('focus', handleWindowFocus);

    // Rede de segurança: o Realtime é efêmero (não há replay). Se o app ficou
    // offline ou o canal caiu, o polling reconcilia inclusões e exclusões do banco.
    const pollTimer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      fetchChatMessagesFromSupabase(lojaId).then(syncFromDatabase);
    }, 20000);

    return () => {
      clearInterval(pollTimer);
      window.removeEventListener('focus', handleWindowFocus);
      unsubscribe();
    };
  }, [isAuthenticated, operator.loja_id]);

  return (
    <AppContext.Provider
      value={{
        activeTab,
        setActiveTab,
        isInventoryLocked,
        setIsInventoryLocked,
        darkMode,
        isDesktop,
        storeName,
        storeColor,
        updateStoreSettings,

        isOnline: browserOnline,
        effectiveOnline,
        offlineQueue: offlineQueue.filter(action => Boolean(currentUser?.id) && action.ownerId === currentUser?.id && action.lojaId === (currentUser?.loja_id || operator.loja_id)),
        syncOfflineQueue,
        clearOfflineQueue,

        products,
        validities,
        audits,
        operator,
        updateOperator,

        isAuthenticated,
        currentUser,
        isSaasAdmin,
        isGerente,
        login,
        loginWithPasskey,
        loginWithGoogle,
        logout,
        disconnectedMessage,
        clearDisconnectedMessage,
        updateUserPassword,

        stores,
        refreshStores,
        addStore,
        deleteStore,
        updateStoreUserLimit,
        employees,
        refreshEmployees,
        addOrUpdateEmployee,
        deleteEmployee,
        toggleEmployeeStatus,
        roles,
        refreshRoles,
        addOrUpdateRole,

        addProduct,
        importProductsBatch,
        updateProductStock,
        setProductRebaixaStatus,
        removeProduct,
        lockProductForEdit,
        unlockProductForEdit,
        updateProductDetails,
        addValidity,
        updateValidityItem,
        saveConferredValidity,
        applyDiscount,
        processExpiredProductsToAvaria,
        notifyExpiringProducts,
        addAudit,
        updateAudit,
        refreshAuditsFromDatabase,
        resetAllData,

        avarias,
        addAvaria,
        refreshAvarias,

        notifications: visibleNotifications,
        unreadCount,
        markNotificationAsRead,
        markAllNotificationsAsRead,

        isScannerOpen,
        scannerCameraOnly,
        openScanner,
        closeScanner,
        scannerCallback,

        chatMessages,
        isChatOpen,
        openChat,
        closeChat,
        directLeaderMatricula,
        sendChatMessage,
        unreadChatCount,

        isSyncingWithDatabase,
        lastDatabaseSyncTime,
        refreshProductsFromDatabase,
        dashboardSummary,
        isLoadingDashboardSummary,
        refreshDashboardSummary,
        mergeProductsInMemory,
        hydrateProductsByIds,
        lookupProductByCode,
        loadProductsForSector,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
