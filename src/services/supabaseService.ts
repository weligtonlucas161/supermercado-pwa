import { SupabaseClient, RealtimeChannel } from '@supabase/supabase-js';
import { 
  Product, 
  ValidityItem, 
  AuditItem, 
  SpreadsheetProductItem, 
  LoginResult, 
  AuthUser, 
  OfflineAction,
  Store,
  StoreEmployee,
  StoreRole,
  ChatMessage,
  AvariaItem,
  SETORES_DISPONIVEIS,
  TIPOS_AVARIA
} from '../types';
import { decryptSingleField, encryptSingleField, isEncrypted } from '../utils/encryptionUtils';
import { hashEan, hashEanBatch } from '../utils/productHash';
import {
  loadProductIndex,
  loadCatalogIndex,
  invalidateProductIndex,
  invalidateCatalogIndex,
} from './db/productIndex';
import { upsertProductRows, upsertCatalogRows, ProductWriteRow } from './db/productWrite';
import {
  sanitizeText,
  sanitizeIdentifier,
  sanitizeBarcode,
  validatePositiveInt,
  validateEnum,
  validateHexColor,
} from '../utils/security';
import { invalidateStockCache } from '../utils/encryptedCache';
import {
  normalizeDescription,
  type CategoryRules,
  type ProductCategory,
} from '../utils/productCategorizer';
import {
  compileSearchEntry,
  normalizeSearchCode,
  scoreProductSearchMatch,
  stripLeadingZeros,
  type CompiledSearchEntry,
} from '../utils/productSearch';
import {
  SUPABASE_STORAGE_KEYS,
  getDbClient,
  getDbConfig,
  isDbConfigured,
  setCustomDbConfig,
  clearCustomDbConfig,
} from './db/client';

export { SUPABASE_STORAGE_KEYS };

/**
 * Cliente do banco (singleton centralizado em ./db/client).
 * Retorna null quando o banco não está configurado — nenhuma credencial
 * padrão é embarcada no bundle do front-end.
 */
let client: SupabaseClient | null = getDbClient();

/** Re-sincroniza o espelho local do cliente após troca de configuração. */
function syncClient(): void {
  client = getDbClient();
}

export function isSupabaseConfigured(): boolean {
  return isDbConfigured();
}

export function getSupabaseConfigInfo() {
  const cfg = getDbConfig();
  return {
    isConfigured: cfg.isConfigured,
    url: cfg.url,
    source: cfg.source,
  };
}

/**
 * Permite configurar o banco dinamicamente via interface (armazenado em localStorage)
 */
export function setCustomSupabaseConfig(url: string, key: string): { success: boolean; message: string } {
  const result = setCustomDbConfig(url, key);
  syncClient();
  return result;
}

/**
 * Remove a configuração customizada do banco
 */
export function clearCustomSupabaseConfig() {
  clearCustomDbConfig();
  syncClient();
}

const LOCAL_STORAGE_STORES_KEY = 'superpwa_stores_data';
const LOCAL_STORAGE_EMPLOYEES_KEY = 'superpwa_employees_data';
const LOCAL_STORAGE_ROLES_KEY = 'superpwa_roles_data';

// Obter lojas locais
export function getStoredStores(): Store[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_STORES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Erro ao ler lojas locais:', e);
  }

  const defaultStores: Store[] = [
    {
      id: 'loja-01',
      nome_loja: 'Minha Loja',
      limite_usuarios: 50,
      ativa: true,
      cor_primaria: '#059669',
      created_at: new Date().toISOString(),
    },
  ];

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(LOCAL_STORAGE_STORES_KEY, JSON.stringify(defaultStores));
    } catch {
      // ignore
    }
  }

  return defaultStores;
}

// Obter funcionários locais
export function getStoredEmployees(): StoreEmployee[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_EMPLOYEES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    // Remoção progressiva das senhas legadas já gravadas em navegadores existentes.
    if (!Array.isArray(parsed)) return [];
    const sanitized = parsed.map((employee: StoreEmployee) => ({ ...employee, senha: '' }));
    if (parsed.some((employee: StoreEmployee) => Boolean(employee?.senha))) {
      localStorage.setItem(LOCAL_STORAGE_EMPLOYEES_KEY, JSON.stringify(sanitized));
    }
    return sanitized;
  } catch {
    return [];
  }
}

// Obter cargos da loja
export function getStoredRoles(): StoreRole[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_ROLES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return [];
}

/**
 * Altera a senha do usuário e marca primeiro_login como false.
 *
 * O usuário pode existir APENAS no Supabase (criado pelo Gerente em outro
 * dispositivo). Por isso, quando a matrícula não é encontrada no cache local,
 * consultamos a tabela `usuarios` antes de concluir que ela não existe.
 */
export async function changeUserPassword(
  matricula: string,
  newPassword: string,
  newEmail?: string
): Promise<{ success: boolean; message?: string }> {
  if (!client || !isSupabaseConfigured() || newPassword.length < 12 || newPassword.length > 128) {
    return { success: false, message: 'Conexão necessária e senha de 12 a 128 caracteres.' };
  }
  const { data: identity, error: identityError } = await client.auth.getUser();
  if (identityError || !identity.user) {
    return { success: false, message: 'Entre na sua conta para alterar a senha.' };
  }
  const { data: employee, error: employeeError } = await client.from('usuarios')
    .select('matricula').eq('auth_user_id', identity.user.id).eq('ativo', true).maybeSingle();
  if (employeeError || !employee ||
      String(employee.matricula).toLowerCase().replace(/^@/, '') !== matricula.trim().toLowerCase().replace(/^@/, '')) {
    return { success: false, message: 'Não é permitido alterar a senha de outra conta.' };
  }
  if (newEmail?.trim()) {
    const emailChange = await requestAccountEmailChange(newEmail);
    if (!emailChange.success) return emailChange;
  }
  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) return { success: false, message: 'Não foi possível atualizar a senha no Supabase Auth.' };
  await client.from('usuarios').update({ primeiro_login: false }).eq('auth_user_id', identity.user.id);
  return { success: true, message: newEmail ? 'Senha atualizada. Confirme o novo e-mail pela mensagem recebida para concluir a substituição.' : 'Senha alterada com sucesso!' };
}

export async function requestAccountEmailChange(address: string): Promise<{ success: boolean; message: string }> {
  if (!client || !isSupabaseConfigured()) return { success: false, message: 'Conecte-se para alterar o e-mail.' };
  const email = address.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.endsWith('@superpwa.app')) {
    return { success: false, message: 'Informe um e-mail pessoal válido.' };
  }
  const { error } = await client.auth.updateUser({ email });
  if (!error) return { success: true, message: 'Solicitação registrada. Siga as instruções de confirmação enviadas pelo serviço de e-mail.' };
  if (error.code === 'email_exists' || error.code === 'user_already_exists') {
    return { success: false, message: 'Este e-mail já está associado a outra conta.' };
  }
  if (error.code === 'over_email_send_rate_limit') {
    return { success: false, message: 'O limite de envio foi atingido. Aguarde para tentar novamente.' };
  }
  if (error.code === 'email_address_not_authorized' || error.code === 'email_address_invalid') {
    return { success: false, message: 'O serviço de confirmação recusou um dos endereços da troca. Se você está no primeiro acesso, pode continuar apenas com a nova senha.' };
  }
  return { success: false, message: 'Não foi possível solicitar a confirmação do e-mail. Tente novamente mais tarde.' };
}

export function verifyUserStillActive(matricula: string, lojaId?: string): { active: boolean; companyName?: string } {
  const cleanMatricula = sanitizeIdentifier(matricula, 64);
  if (!cleanMatricula) return { active: false, companyName: 'Sua Loja' };

  const emps = getStoredEmployees();
  if (emps.length === 0) {
    return { active: true };
  }

  const emp = emps.find(e => e.matricula.toLowerCase() === cleanMatricula.toLowerCase());

  // Se o usuário foi encontrado e está explicitamente inativo
  if (emp && emp.ativo === false) {
    const stores = getStoredStores();
    const store = stores.find(s => s.id === (lojaId || emp?.loja_id));
    return {
      active: false,
      companyName: store ? store.nome_loja : 'Sua Loja',
    };
  }

  // Se a lista de funcionários tem registros mas este foi removido e estamos estritamente offline
  if (!emp && (!client || !isSupabaseConfigured())) {
    const stores = getStoredStores();
    const store = stores.find(s => s.id === lojaId);
    return {
      active: false,
      companyName: store ? store.nome_loja : 'Sua Loja',
    };
  }

  return { active: true };
}

/**
 * Verificação remota direta no banco Supabase: desconecta instantaneamente se o usuário
 * for excluído da tabela 'usuarios' ou tiver 'ativo = false'.
 */
export async function verifyUserStillActiveRemote(
  matricula: string,
  lojaId?: string
): Promise<{ active: boolean; companyName?: string }> {
  const cleanMatricula = sanitizeIdentifier(matricula, 64);
  if (!cleanMatricula) return { active: false, companyName: 'Sua Loja' };

  // 1. Consulta remota no Supabase via RPC com SECURITY DEFINER (imune a restrições de RLS anônimo)
  if (client && isSupabaseConfigured()) {
    try {
      const { data, error } = await client.rpc('rpc_verify_usuario_ativo', {
        p_matricula: cleanMatricula,
      });

      if (!error && data) {
        const res = data as { exists?: boolean; active?: boolean; company_name?: string };
        if (res.exists === false || res.active === false) {
          return {
            active: false,
            companyName: res.company_name || 'Sua Loja',
          };
        }
        return { active: true };
      }

      // Se ocorreu erro de comunicação/timeout, NÃO desloga por falso positivo
      if (error) {
        console.warn('Aviso de verificação remota no Supabase:', error.message);
        return { active: true };
      }
    } catch (err) {
      console.warn('Aviso de rede ao consultar status do usuário:', err);
      return { active: true };
    }
  }

  // 2. Fallback de verificação local
  return verifyUserStillActive(matricula, lojaId);
}

/**
 * Assina o canal Realtime da tabela 'usuarios' para desconectar o usuário
 * instantaneamente no milissegundo em que ele for deletado ou desativado.
 */
export function subscribeToUserStatusRealtime(
  matricula: string,
  onDeactivated: (companyName?: string) => void
): () => void {
  if (!client || !isSupabaseConfigured()) return () => {};

  try {
    const cleanMatricula = sanitizeIdentifier(matricula, 64).toLowerCase();
    if (!cleanMatricula) return () => {};
    const channel = client
      .channel(`realtime_watchdog_user_${cleanMatricula}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'usuarios' },
        (payload) => {
          const oldRec = payload.old as Record<string, unknown> | null;
          const newRec = payload.new as Record<string, unknown> | null;
          const targetMatricula = String(newRec?.matricula || oldRec?.matricula || '').trim().toLowerCase();

          if (targetMatricula === cleanMatricula) {
            if (payload.eventType === 'DELETE' || (newRec && newRec.ativo === false)) {
              const stores = getStoredStores();
              const storeId = String(newRec?.loja_id || oldRec?.loja_id || '');
              const store = stores.find(s => s.id === storeId);
              onDeactivated(store ? store.nome_loja : 'Sua Loja');
            }
          }
        }
      )
      .subscribe();

    return () => {
      client?.removeChannel(channel);
    };
  } catch (err) {
    console.warn('Aviso ao registrar canal realtime de watchdog do usuário:', err);
    return () => {};
  }
}

/**
 * Assina o canal Realtime para detectar exclusão ou encerramento imediato da loja do usuário
 * (via postgres_changes na tabela 'lojas' / 'sessoes_ativas' e via broadcast instantâneo).
 */
export function subscribeToStoreDeletionRealtime(
  lojaId: string | undefined,
  matricula: string | undefined,
  onStoreDeleted: (storeName?: string) => void
): () => void {
  if (!client || !isSupabaseConfigured()) return () => {};
  const cleanLojaId = lojaId ? sanitizeIdentifier(lojaId, 64) : '';
  const cleanMatricula = matricula ? sanitizeIdentifier(matricula, 64).toLowerCase() : '';
  if (!cleanLojaId) return () => {};

  const supabaseClient = client;

  try {
    const channel = supabaseClient
      .channel(`realtime_store_lifecycle_${cleanLojaId}`)
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'lojas' },
        (payload) => {
          const oldRec = payload.old as Record<string, unknown> | null;
          if (oldRec && String(oldRec.id || '') === cleanLojaId) {
            onStoreDeleted(oldRec.nome_loja ? String(oldRec.nome_loja) : 'Sua Loja');
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'lojas' },
        (payload) => {
          const newRec = payload.new as Record<string, unknown> | null;
          if (newRec && String(newRec.id || '') === cleanLojaId && newRec.ativa === false) {
            onStoreDeleted(newRec.nome_loja ? String(newRec.nome_loja) : 'Sua Loja');
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'sessoes_ativas' },
        (payload) => {
          const oldRec = payload.old as Record<string, unknown> | null;
          if (!oldRec) return;
          const rowLoja = String(oldRec.loja_id || '');
          const rowMat = String(oldRec.matricula || '').trim().toLowerCase();
          if ((rowLoja && rowLoja === cleanLojaId) || (cleanMatricula && rowMat === cleanMatricula)) {
            onStoreDeleted('Sua Loja');
          }
        }
      )
      .on('broadcast', { event: 'store_deleted' }, (payload: { payload?: { lojaId?: string; lojaNome?: string } }) => {
        if (payload?.payload?.lojaId === cleanLojaId) {
          onStoreDeleted(payload.payload.lojaNome || 'Sua Loja');
        }
      })
      .subscribe();

    return () => {
      try {
        supabaseClient.removeChannel(channel);
      } catch {
        // ignore
      }
    };
  } catch (err) {
    console.warn('Aviso ao registrar canal realtime de ciclo de vida da loja:', err);
    return () => {};
  }
}

/**
 * Autenticação Segura por Matrícula e Senha (Script 03 & SaaS Admin)
 */
export async function loginUser(matricula: string, senha: string): Promise<LoginResult> {
  const cleanMatricula = sanitizeIdentifier(matricula, 64);
  if (!cleanMatricula || !senha || !client || !isSupabaseConfigured()) {
    return { success: false, message: 'Informe matrícula e senha. É necessária conexão com o servidor.' };
  }
  try {
    // O resolvedor só retorna o endereço de contas ativas já provisionadas.
    const { data: email, error: resolveError } = await client.rpc('resolve_login_email', {
      p_matricula: cleanMatricula,
    });
    if (resolveError || typeof email !== 'string' || !email) {
      return { success: false, message: 'Matrícula ou senha incorreta.' };
    }
    const { data: authData, error: authError } = await client.auth.signInWithPassword({
      email, password: senha,
    });
    if (authError || !authData.session || !authData.user) {
      return { success: false, message: 'Matrícula ou senha incorreta.' };
    }
    return await loadAuthenticatedUser(authData.session, cleanMatricula);
  } catch (error) {
    console.warn('Falha ao autenticar no Supabase Auth:', error);
    return { success: false, message: 'Não foi possível autenticar. Verifique a conexão.' };
  }
}

export async function loadAuthenticatedUser(
  session: import('@supabase/supabase-js').Session,
  cleanMatricula?: string,
): Promise<LoginResult> {
  if (!client) return { success: false, message: 'Servidor indisponível.' };
  const { data: userData, error: userError } = await client.from('usuarios')
    .select('id,matricula,nome,cargo,setor,loja_id,ativo,primeiro_login,codigo_fornecedor,auth_user_id')
    .eq('auth_user_id', session.user.id).eq('ativo', true).maybeSingle();
  if (userError || !userData ||
      (cleanMatricula && String(userData.matricula).toLowerCase().replace(/^@/, '') !== cleanMatricula.toLowerCase().replace(/^@/, ''))) {
    await client.auth.signOut({ scope: 'local' });
    return { success: false, message: 'Acesso não autorizado para esta matrícula.' };
  }
  const dbCargo = String(userData.cargo || 'operador').toLowerCase();
  const mappedCargo = dbCargo === 'saas_admin' ? 'saas_admin' :
    dbCargo.includes('gerente') ? 'gerente' :
    dbCargo.trim() === 'promotor' ? 'promotor' : 'operador';
  return {
    success: true,
    token: session.access_token,
    user: {
      id: String(userData.id),
      matricula: String(userData.matricula),
      nome: decryptSingleField(String(userData.nome || '')),
      cargo: mappedCargo,
      codigo_fornecedor: mappedCargo === 'promotor' ? String(userData.codigo_fornecedor || '') : undefined,
      cargoCompleto: sanitizeText(userData.cargo || 'Operador de Loja', 64),
      setor: sanitizeText(userData.setor || 'Geral', 64),
      loja_id: String(userData.loja_id || ''),
      loja_nome: mappedCargo === 'saas_admin' ? 'Servidor Central SaaS' : '',
      primeiro_login: Boolean(userData.primeiro_login),
    },
  };
}

export async function logoutUser(): Promise<void> {
  if (client) {
    try {
      await client.auth.signOut();
    } catch (err) {
      console.warn('Erro ao deslogar do Supabase Auth:', err);
    }
  }
}

/**
 * Operações do Administrador de SaaS: Gestão de Lojas & Limites
 */
export async function fetchStoresFromDatabase(): Promise<Store[]> {
  const localStores = getStoredStores();
  if (!client) return localStores;

  try {
    const { data, error } = await client
      .from('lojas')
      .select('*')
      .order('nome_loja', { ascending: true });

    if (!error && data) {
      const mapped: Store[] = data.map((d: Record<string, unknown>) => ({
        id: sanitizeIdentifier(d.id),
        nome_loja: sanitizeText(d.nome_loja || 'Loja', 120),
        cnpj: d.cnpj ? decryptSingleField(String(d.cnpj)) : undefined,
        endereco: d.endereco ? decryptSingleField(String(d.endereco)) : undefined,
        telefone: d.telefone ? decryptSingleField(String(d.telefone)) : undefined,
        limite_usuarios: validatePositiveInt(d.limite_usuarios, 15, 10000),
        ativa: Boolean(d.ativa ?? true),
        cor_primaria: validateHexColor(d.cor_borda || d.cor_primaria, '#059669'),
        created_at: String(d.created_at || new Date().toISOString()),
      }));
      if (typeof window !== 'undefined') {
        localStorage.setItem(LOCAL_STORAGE_STORES_KEY, JSON.stringify(mapped));
      }
      return mapped;
    }
  } catch (err) {
    console.debug('Aviso ao consultar lojas no banco:', err);
  }

  return localStores;
}

export async function createStoreInDatabase(store: Store): Promise<{ success: boolean; error?: string }> {
  const cleanStore: Store = {
    ...store,
    id: sanitizeIdentifier(store.id, 64),
    nome_loja: sanitizeText(store.nome_loja, 120),
    cnpj: store.cnpj ? sanitizeText(store.cnpj, 32) : undefined,
    endereco: store.endereco ? sanitizeText(store.endereco, 200) : undefined,
    telefone: store.telefone ? sanitizeText(store.telefone, 32) : undefined,
    limite_usuarios: validatePositiveInt(store.limite_usuarios, 15, 10000),
    ativa: Boolean(store.ativa),
    cor_primaria: validateHexColor(store.cor_primaria, '#059669'),
  };

  if (!cleanStore.id || !cleanStore.nome_loja) {
    return { success: false, error: 'Dados da loja inválidos.' };
  }

  const localStores = getStoredStores();
  const updated = [cleanStore, ...localStores.filter(s => s.id !== cleanStore.id)];
  if (typeof window !== 'undefined') {
    localStorage.setItem(LOCAL_STORAGE_STORES_KEY, JSON.stringify(updated));
  }

  if (client) {
    try {
      const { error } = await client.from('lojas').upsert({
        id: cleanStore.id,
        nome_loja: cleanStore.nome_loja,
        cnpj: cleanStore.cnpj ? encryptSingleField(cleanStore.cnpj) : null,
        endereco: cleanStore.endereco ? encryptSingleField(cleanStore.endereco) : null,
        telefone: cleanStore.telefone ? encryptSingleField(cleanStore.telefone) : null,
        limite_usuarios: cleanStore.limite_usuarios,
        ativa: cleanStore.ativa,
        cor_borda: cleanStore.cor_primaria || '#059669',
      });
      if (error) {
        console.warn('Aviso upsert loja:', error.message);
        return { success: false, error: error.message };
      }
    } catch (err: any) {
      console.warn('Erro ao salvar loja no banco:', err);
      return { success: false, error: err?.message || 'Erro ao salvar loja no banco.' };
    }
  }

  return { success: true };
}

/**
 * Atualiza o nome e a cor de identidade visual da loja no banco e localmente
 */
export async function updateStoreSettingsInDatabase(
  storeId: string,
  updates: { nome_loja?: string; cor_primaria?: string }
): Promise<{ success: boolean; error?: string }> {
  const cleanStoreId = sanitizeIdentifier(storeId, 64);
  if (!cleanStoreId) return { success: false, error: 'Loja inválida.' };

  const safeNome = updates.nome_loja !== undefined ? sanitizeText(updates.nome_loja, 120) : undefined;
  const safeColor = updates.cor_primaria !== undefined ? validateHexColor(updates.cor_primaria, '#059669') : undefined;

  const localStores = getStoredStores();
  const index = localStores.findIndex(s => s.id === cleanStoreId);
  if (index !== -1) {
    if (safeNome !== undefined) localStores[index].nome_loja = safeNome;
    if (safeColor !== undefined) localStores[index].cor_primaria = safeColor;
    if (typeof window !== 'undefined') {
      localStorage.setItem(LOCAL_STORAGE_STORES_KEY, JSON.stringify(localStores));
    }
  }

  if (client && cleanStoreId) {
    try {
      const payload: Record<string, unknown> = {};
      if (safeNome !== undefined) payload.nome_loja = safeNome;
      if (safeColor !== undefined) payload.cor_borda = safeColor;

      const { error } = await client
        .from('lojas')
        .update(payload)
        .eq('id', cleanStoreId);

      if (error) {
        console.warn('Erro ao atualizar configurações da loja no banco:', error.message);
        return { success: false, error: error.message };
      }
    } catch (err: any) {
      console.warn('Erro de conexão ao atualizar loja:', err);
      return { success: false, error: err?.message || 'Falha de conexão com o banco.' };
    }
  }

  return { success: true };
}

/**
 * Atualiza o limite de usuários de uma loja diretamente no banco e localmente
 */
export async function updateStoreUserLimitInDatabase(
  storeId: string, 
  newLimit: number
): Promise<{ success: boolean; error?: string }> {
  const cleanStoreId = sanitizeIdentifier(storeId, 64);
  const safeLimit = validatePositiveInt(newLimit, 15, 10000);
  if (!cleanStoreId) return { success: false, error: 'Loja inválida.' };

  const localStores = getStoredStores();
  const index = localStores.findIndex(s => s.id === cleanStoreId);
  if (index !== -1) {
    localStores[index].limite_usuarios = safeLimit;
    if (typeof window !== 'undefined') {
      localStorage.setItem(LOCAL_STORAGE_STORES_KEY, JSON.stringify(localStores));
    }
  }

  if (client) {
    try {
      const { error } = await client
        .from('lojas')
        .update({ limite_usuarios: safeLimit })
        .eq('id', cleanStoreId);

      if (error) {
        console.error('Erro ao atualizar limite de usuários na loja:', error.message);
        return { success: false, error: error.message };
      }
    } catch (err: any) {
      console.error('Erro de conexão ao atualizar limite:', err);
      return { success: false, error: err?.message || 'Falha de conexão com o banco.' };
    }
  }

  return { success: true };
}

/**
 * Exclui definitivamente uma loja no banco de dados Supabase e localmente,
 * removendo usuários, produtos, auditorias e encerrando todas as sessões ativas da unidade.
 */
export async function deleteStoreFromDatabase(
  storeId: string,
  solicitanteMatricula?: string
): Promise<{ success: boolean; message?: string; lojaNome?: string }> {
  const cleanStoreId = sanitizeIdentifier(storeId, 64);
  if (!cleanStoreId) {
    return { success: false, message: 'ID da loja inválido.' };
  }

  let deletedStoreName = '';

  // 1. Executa exclusão atômica via RPC no Supabase
  if (client && isSupabaseConfigured()) {
    try {
      const { data, error } = await client.rpc('rpc_excluir_loja', {
        p_loja_id: cleanStoreId,
        p_solicitante_matricula: solicitanteMatricula ? sanitizeIdentifier(solicitanteMatricula, 64) : null,
      });

      if (error) {
        console.error('Erro ao excluir loja via RPC:', error.message);
        return { success: false, message: error.message };
      }

      const res = data as { success?: boolean; message?: string; loja_nome?: string } | null;
      if (res && res.success === false) {
        return { success: false, message: res.message || 'Falha ao excluir loja no servidor.' };
      }

      deletedStoreName = res?.loja_nome || '';

      // 2. Emite broadcast instantâneo para desconectar abas e dispositivos conectados nessa loja
      try {
        const broadcastChannel = client.channel(`realtime_store_lifecycle_${cleanStoreId}`);
        await broadcastChannel.subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            try {
              await broadcastChannel.send({
                type: 'broadcast',
                event: 'store_deleted',
                payload: { lojaId: cleanStoreId, lojaNome: deletedStoreName },
              });
            } catch {
              // ignore
            } finally {
              client?.removeChannel(broadcastChannel);
            }
          }
        });
      } catch {
        // ignore broadcast errors
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, message: msg || 'Falha de conexão com o banco.' };
    }
  }

  // 3. Limpeza completa do cache local (lojas, funcionários, produtos, avarias, chats)
  if (typeof window !== 'undefined') {
    try {
      const localStores = getStoredStores();
      const targetStore = localStores.find(s => s.id === cleanStoreId);
      if (!deletedStoreName && targetStore) {
        deletedStoreName = targetStore.nome_loja;
      }
      const remainingStores = localStores.filter(s => s.id !== cleanStoreId);
      localStorage.setItem(LOCAL_STORAGE_STORES_KEY, JSON.stringify(remainingStores));

      const localEmployees = getStoredEmployees();
      const remainingEmployees = localEmployees.filter(e => e.loja_id !== cleanStoreId);
      localStorage.setItem(LOCAL_STORAGE_EMPLOYEES_KEY, JSON.stringify(remainingEmployees));

      localStorage.removeItem(`superpwa_products_${cleanStoreId}`);
      const rawProducts = localStorage.getItem('superpwa_products_v1');
      if (rawProducts) {
        const parsed = JSON.parse(rawProducts);
        if (Array.isArray(parsed)) {
          const filtered = parsed.filter((p: { loja_id?: string }) => p.loja_id !== cleanStoreId);
          localStorage.setItem('superpwa_products_v1', JSON.stringify(filtered));
        }
      }

      const rawAuth = localStorage.getItem('superpwa_auth_user_v1');
      if (rawAuth) {
        const authUser = JSON.parse(rawAuth) as { loja_id?: string };
        if (authUser?.loja_id === cleanStoreId) {
          localStorage.removeItem('superpwa_auth_user_v1');
          localStorage.removeItem('superpwa_auth_token_v1');
        }
      }
    } catch (err) {
      console.warn('Aviso ao limpar cache local da loja excluída:', err);
    }
  }

  invalidateProductIndex();

  return {
    success: true,
    lojaNome: deletedStoreName || cleanStoreId,
  };
}

export interface SaasTelemetryData {
  server: {
    total_stores: number;
    active_stores: number;
    total_users: number;
    total_products: number;
    active_sessions: number;
    total_logs: number;
  };
  stores: Record<string, {
    users_count: number;
    products_count: number;
    logs_count: number;
    sessions_count: number;
  }>;
}

/**
 * Consulta telemetria agregada de uso geral do servidor e consumo individual por loja
 */
export async function fetchSaasTelemetry(): Promise<SaasTelemetryData> {
  const defaultTelemetry: SaasTelemetryData = {
    server: {
      total_stores: 0,
      active_stores: 0,
      total_users: 0,
      total_products: 0,
      active_sessions: 0,
      total_logs: 0,
    },
    stores: {},
  };

  if (!client) {
    const localStores = getStoredStores();
    const localEmps = getStoredEmployees();
    defaultTelemetry.server.total_stores = localStores.length;
    defaultTelemetry.server.active_stores = localStores.filter(s => s.ativa).length;
    defaultTelemetry.server.total_users = localEmps.length;
    localStores.forEach(s => {
      const emps = localEmps.filter(e => e.loja_id === s.id);
      defaultTelemetry.stores[s.id] = {
        users_count: emps.length,
        products_count: 0,
        logs_count: 0,
        sessions_count: 0,
      };
    });
    return defaultTelemetry;
  }

  try {
    const { data, error } = await client.rpc('rpc_get_saas_telemetry');
    if (!error && data) {
      return data as SaasTelemetryData;
    }
  } catch (err) {
    console.debug('Aviso rpc_get_saas_telemetry fallback:', err);
  }

  // Fallback via queries diretas no Supabase
  try {
    const [storesRes, usersRes, prodsRes, sessRes, logsRes] = await Promise.allSettled([
      client.from('lojas').select('id, ativa, limite_usuarios'),
      client.from('usuarios').select('id, loja_id').neq('cargo', 'saas_admin'),
      client.from('produtos').select('id, loja_id'),
      client.from('sessoes_ativas').select('matricula, loja_id').eq('status', 'ATIVA'),
      client.from('app_logs').select('id, loja_id'),
    ]);

    const stores = storesRes.status === 'fulfilled' && storesRes.value.data ? storesRes.value.data : [];
    const users = usersRes.status === 'fulfilled' && usersRes.value.data ? usersRes.value.data : [];
    const products = prodsRes.status === 'fulfilled' && prodsRes.value.data ? prodsRes.value.data : [];
    const sessions = sessRes.status === 'fulfilled' && sessRes.value.data ? sessRes.value.data : [];
    const logs = logsRes.status === 'fulfilled' && logsRes.value.data ? logsRes.value.data : [];

    const storeMetrics: Record<string, { users_count: number; products_count: number; logs_count: number; sessions_count: number }> = {};
    stores.forEach((s: any) => {
      storeMetrics[s.id] = {
        users_count: users.filter((u: any) => u.loja_id === s.id).length,
        products_count: products.filter((p: any) => p.loja_id === s.id).length,
        logs_count: logs.filter((l: any) => l.loja_id === s.id).length,
        sessions_count: sessions.filter((sess: any) => sess.loja_id === s.id).length,
      };
    });

    return {
      server: {
        total_stores: stores.length,
        active_stores: stores.filter((s: any) => s.ativa).length,
        total_users: users.length,
        total_products: products.length,
        active_sessions: sessions.length,
        total_logs: logs.length,
      },
      stores: storeMetrics,
    };
  } catch (e) {
    console.warn('Erro ao consolidar telemetria:', e);
    return defaultTelemetry;
  }
}

export interface ActiveSession {
  matricula: string;
  usuario_nome?: string;
  loja_id: string;
  timestamp?: number;
  last_seen?: number;
  status: string;
  updated_at?: string;
}

/**
 * Consulta sessões ativas da tabela 'sessoes_ativas' no Supabase
 */
export async function fetchStoreActiveSessions(lojaId?: string): Promise<ActiveSession[]> {
  if (!client) return [];

  try {
    const cleanLojaId = lojaId && lojaId !== 'todas' ? sanitizeIdentifier(lojaId, 64) : '';
    let query = client
      .from('sessoes_ativas')
      .select('matricula, usuario_nome, loja_id, timestamp, last_seen, status, updated_at')
      .eq('status', 'ATIVA')
      .order('last_seen', { ascending: false });

    if (cleanLojaId) {
      query = query.eq('loja_id', cleanLojaId);
    }

    const { data, error } = await query;
    if (!error && data) {
      return (data as ActiveSession[]).map(s => ({
        ...s,
        usuario_nome: s.usuario_nome ? decryptSingleField(s.usuario_nome) : undefined,
      }));
    }
  } catch (err) {
    console.debug('Aviso ao consultar sessões ativas no Supabase:', err);
  }

  return [];
}

/**
 * Operações do Gerente de Loja: Gestão de Funcionários & Permissões de Setor
 */
export async function fetchStoreEmployees(lojaId?: string): Promise<StoreEmployee[]> {
  const cleanLojaId = lojaId && lojaId !== 'todas' ? sanitizeIdentifier(lojaId, 64) : lojaId;
  const allEmps = getStoredEmployees().map(e => ({
    ...e,
    nome: decryptSingleField(e.nome),
    senha: '', // Senhas não devem ser recuperadas do cache local.
  }));
  const filtered = allEmps.filter(e => !cleanLojaId || e.loja_id === cleanLojaId || cleanLojaId === 'todas');

  if (!client) return filtered;

  try {
    let query = client
      .from('usuarios')
      .select('id,matricula,nome,cargo,setor,loja_id,ativo,created_at,codigo_fornecedor,permissoes')
      .neq('cargo', 'saas_admin')
      .order('nome', { ascending: true });

    if (cleanLojaId && cleanLojaId !== 'todas') {
      query = query.eq('loja_id', cleanLojaId);
    }

    const { data, error } = await query;

    if (!error && data) {
      const mapped: StoreEmployee[] = data.map((u: Record<string, unknown>) => ({
        id: sanitizeIdentifier(u.id, 64),
        matricula: sanitizeIdentifier(u.matricula, 64),
        nome: decryptSingleField(String(u.nome || '')),
        senha: '', // Credenciais nunca são recuperadas pela listagem de funcionários.
        cargo: sanitizeText(u.cargo || 'Operador', 64),
        codigo_fornecedor: typeof u.codigo_fornecedor === 'string' ? sanitizeIdentifier(u.codigo_fornecedor, 64) : undefined,
        setor_restrito: u.setor ? sanitizeText(u.setor, 64) : 'TODOS',
        loja_id: sanitizeIdentifier(u.loja_id || cleanLojaId || '', 64),
        permissoes: u.permissoes as StoreEmployee['permissoes'],
        ativo: Boolean(u.ativo ?? true),
        created_at: String(u.created_at || new Date().toISOString()),
      }));
      return mapped;
    }
  } catch (err) {
    console.debug('Aviso ao consultar funcionários da loja:', err);
  }

  return filtered;
}

export async function saveStoreEmployee(emp: StoreEmployee, create = false): Promise<{ success: boolean; error?: string }> {
  const cleanEmp: StoreEmployee = {
    ...emp,
    id: sanitizeIdentifier(emp.id, 64),
    matricula: sanitizeIdentifier(emp.matricula, 64),
    nome: sanitizeText(emp.nome, 120),
    senha: typeof emp.senha === 'string' ? emp.senha.trim() : '',
    cargo: sanitizeText(emp.cargo || 'Operador', 64),
    codigo_fornecedor: typeof emp.codigo_fornecedor === 'string' ? sanitizeIdentifier(emp.codigo_fornecedor.trim(), 64) : undefined,
    setor_restrito: sanitizeText(emp.setor_restrito || 'TODOS', 64),
    loja_id: sanitizeIdentifier(emp.loja_id, 64),
    ativo: Boolean(emp.ativo),
  };

  if (!cleanEmp.id || !cleanEmp.matricula || !cleanEmp.nome) {
    return { success: false, error: 'Dados do funcionário inválidos. Matrícula e nome são obrigatórios.' };
  }

  if (!cleanEmp.loja_id) {
    return { success: false, error: 'Selecione uma loja válida para vincular o perfil.' };
  }

  if (cleanEmp.cargo.trim().toLowerCase() === 'promotor' && !cleanEmp.codigo_fornecedor) {
    return { success: false, error: 'O código do fornecedor é obrigatório para o cargo Promotor.' };
  }

  const encryptedNome = encryptSingleField(cleanEmp.nome);
  if (create) {
    if (!client || !isSupabaseConfigured()) {
      return { success: false, error: 'Conecte-se ao Supabase para criar o acesso.' };
    }
    const { data, error } = await client.functions.invoke('create-store-user', {
      body: {
        nome: cleanEmp.nome,
        nome_cifrado: encryptedNome,
        matricula: cleanEmp.matricula,
        password: cleanEmp.senha,
        cargo: cleanEmp.cargo,
        codigo_fornecedor: cleanEmp.codigo_fornecedor ?? null,
        setor: cleanEmp.setor_restrito,
        loja_id: cleanEmp.loja_id,
        ativo: cleanEmp.ativo,
      },
    });
    if (error || data?.success !== true || !data.user_id) {
      return { success: false, error: 'Não foi possível criar a conta. Confira a matrícula, a senha e a cota da loja.' };
    }
    return { success: true };
  }

  if (client && isSupabaseConfigured()) {
    const { data, error } = await client.from('usuarios').update({
      matricula: cleanEmp.matricula,
      nome: encryptedNome,
      cargo: cleanEmp.cargo,
      codigo_fornecedor: cleanEmp.cargo.toLowerCase() === 'promotor' ? cleanEmp.codigo_fornecedor : null,
      setor: cleanEmp.setor_restrito,
      loja_id: cleanEmp.loja_id,
      ativo: cleanEmp.ativo,
      ...(cleanEmp.permissoes && { permissoes: cleanEmp.permissoes }),
    }).eq('id', cleanEmp.id).select('id').maybeSingle();
    if (error || !data) return { success: false, error: 'Não foi possível atualizar o perfil existente.' };
  }

  // Atualização no armazenamento local (cache / offline)
  const allEmps = getStoredEmployees();
  if (!client && !allEmps.some(employee => employee.id === cleanEmp.id)) {
    return { success: false, error: 'Perfil existente não encontrado no dispositivo.' };
  }
  const storedRecord: StoreEmployee = {
    ...cleanEmp,
    nome: encryptedNome,
    senha: '',
  };
  const updated = [storedRecord, ...allEmps.filter(e => e.id !== cleanEmp.id && e.matricula !== cleanEmp.matricula)];
  if (typeof window !== 'undefined') {
    localStorage.setItem(LOCAL_STORAGE_EMPLOYEES_KEY, JSON.stringify(updated));
  }

  return { success: true };
}

export async function deleteStoreEmployee(empId: string, matricula?: string): Promise<{ success: boolean; error?: string }> {
  const cleanId = sanitizeIdentifier(empId, 64);
  if (!cleanId) return { success: false, error: 'ID de usuário inválido.' };

  if (client && isSupabaseConfigured()) {
    try {
      const { data, error } = await client.functions.invoke('delete-store-user', {
        body: { employeeId: cleanId },
      });
      if (error || data?.success !== true) {
        const details = error?.context instanceof Response ? await error.context.json().catch(() => null) : data;
        const messages: Record<string, string> = {
          forbidden: 'Você não tem permissão para excluir usuários.',
          forbidden_target: 'Este perfil está fora da sua loja ou é protegido contra exclusão.',
          user_not_found: 'O perfil não existe mais. Atualize a lista.',
          auth_delete_failed: 'Não foi possível remover o acesso no Supabase Auth.',
          profile_delete_failed: 'Não foi possível concluir a exclusão do perfil. Tente novamente.',
        };
        return { success: false, error: messages[details?.error] || 'Não foi possível excluir o usuário.' };
      }
    } catch {
      return { success: false, error: 'Falha de comunicação com o servidor ao excluir o usuário.' };
    }
  }

  const updated = getStoredEmployees().filter(e => e.id !== cleanId && (!matricula || e.matricula !== matricula));
  if (typeof window !== 'undefined') {
    localStorage.setItem(LOCAL_STORAGE_EMPLOYEES_KEY, JSON.stringify(updated));
  }

  return { success: true };
}

export async function toggleStoreEmployeeActive(empId: string, active: boolean): Promise<boolean> {
  const cleanEmpId = sanitizeIdentifier(empId, 64);
  if (!cleanEmpId) return false;

  const allEmps = getStoredEmployees();
  const updated = allEmps.map(e => e.id === cleanEmpId ? { ...e, ativo: Boolean(active) } : e);
  if (typeof window !== 'undefined') {
    localStorage.setItem(LOCAL_STORAGE_EMPLOYEES_KEY, JSON.stringify(updated));
  }

  if (client) {
    try {
      await client.from('usuarios').update({ ativo: Boolean(active) }).eq('id', cleanEmpId);
    } catch (err) {
      console.warn('Erro ao alterar status de funcionário:', err);
    }
  }

  return true;
}

export async function fetchStoreRoles(lojaId: string, restoreLocal: boolean): Promise<StoreRole[] | null> {
  if (!lojaId || !client || !isSupabaseConfigured()) return null;
  const { data, error } = await client.from('cargos_loja')
    .select('id,loja_id,nome,descricao,permissoes').eq('loja_id', lojaId).eq('ativo', true).order('nome');
  if (error || !data) return null;
  const remote = data as StoreRole[];
  if (!restoreLocal) return remote;
  const names = new Set(remote.map(role => role.nome.trim().toLowerCase()));
  const ids = new Set(remote.map(role => role.id));
  const legacy = getStoredRoles().filter(role => role.loja_id === lojaId && !ids.has(role.id) &&
    role.nome?.trim() && !names.has(role.nome.trim().toLowerCase()));
  if (!legacy.length) return remote;
  const { data: restored, error: restoreError } = await client.from('cargos_loja')
    .upsert(legacy.map(role => ({
      id: role.id, loja_id: lojaId, nome: role.nome, descricao: role.descricao || null, permissoes: role.permissoes,
    })), { onConflict: 'id', ignoreDuplicates: true }).select('id,loja_id,nome,descricao,permissoes');
  if (restoreError || !restored) return remote;
  return [...remote, ...restored as StoreRole[]].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

export async function saveStoreRole(role: StoreRole): Promise<boolean> {
  if (!client || !isSupabaseConfigured() || !role.loja_id || !role.nome.trim()) return false;
  const { data, error } = await client.from('cargos_loja').upsert({
    id: role.id, loja_id: role.loja_id, nome: role.nome.trim(), descricao: role.descricao || null, permissoes: role.permissoes,
  }, { onConflict: 'id' }).select('id').maybeSingle();
  return !error && Boolean(data);
}

/**
 * Valida a conexão com o banco de dados oficial Synk (tabela lojas ou produtos)
 */
export async function testSupabaseConnection(): Promise<{ success: boolean; message: string }> {
  if (!client || !isSupabaseConfigured()) {
    return {
      success: false,
      message: 'Supabase operando em modo local/offline. Configure a URL e a Anon Key nas configurações para conectar seu banco de dados na nuvem.',
    };
  }

  try {
    // 1. Tenta buscar lojas
    const { data: lojasData, error: lojasError } = await client
      .from('lojas')
      .select('id, nome_loja')
      .limit(1);

    if (lojasError) {
      // Se a tabela lojas não existir ou der RLS error, tenta produtos
      const { error: prodError } = await client.from('produtos').select('id').limit(1);
      if (prodError) {
        throw new Error(`Falha ao acessar tabelas: ${lojasError.message || prodError.message}`);
      }
    }

    const storeName = lojasData && lojasData[0] ? lojasData[0].nome_loja : 'Synk 2026.1';
    return {
      success: true,
      message: `Conexão bem-sucedida com o Supabase! Banco pronto para gravação (${storeName}).`,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      message: `Erro na conexão com as tabelas do Supabase: ${msg}`,
    };
  }
}

/**
 * Garante que a loja padrão exista na tabela 'lojas' para não quebrar a chave estrangeira
 */
async function ensureStoreExists(lojaId: string): Promise<void> {
  if (!client || !lojaId) return;
  try {
    const { data, error } = await client
      .from('lojas')
      .select('id')
      .eq('id', lojaId)
      .maybeSingle();

    if (!data && !error) {
      await client.from('lojas').insert({
        id: lojaId,
        nome_loja: `Loja ${lojaId}`,
        cor_borda: '#e11d48',
        ativa: true,
        limite_usuarios: 15,
      });
    }
  } catch (err) {
    console.debug('Aviso verificação de loja:', err);
  }
}

/**
 * Upload em Realtime dos Produtos Criptografados ajustado à estrutura oficial Synk 2026.1:
 * - Alimenta tabela 'produtos' (isolada por loja_id com setor especificado)
 * - Alimenta tabela 'produtos_catalogo_universal' (compartilhada universalmente)
 * - Registra log em 'app_logs' para auditoria e rastreabilidade
 */
export async function uploadEncryptedProductsRealtime(
  items: Array<{
    original: SpreadsheetProductItem;
    encrypted: { ciphertext: string; iv: string };
  }>,
  onRealtimeProgress?: (uploadedCount: number, total: number, percent: number) => void,
  options?: {
    lojaId?: string;
    operatorMatricula?: string;
    operatorNome?: string;
  }
): Promise<{ success: boolean; totalUploaded: number; isLocalOnly?: boolean; error?: string }> {
  const total = items.length;
  const lojaId = sanitizeIdentifier(options?.lojaId || '', 64);
  const matricula = sanitizeIdentifier(options?.operatorMatricula || 'SISTEMA', 64);
  const nomeOperador = sanitizeText(options?.operatorNome || 'Operador', 120);

  // Se o Supabase não estiver configurado, persiste diretamente no banco local
  if (!client || !isSupabaseConfigured()) {
    console.log('[uploadEncryptedProductsRealtime] Banco local ativo. Persistindo produtos localmente.');
    // Simula o progresso visual para fluidez da UI
    for (let i = 0; i < total; i++) {
      if (onRealtimeProgress && (i % 2 === 0 || i === total - 1)) {
        const cur = i + 1;
        onRealtimeProgress(cur, total, Math.round((cur / total) * 100));
        await new Promise(r => setTimeout(r, 6));
      }
    }

    if (typeof window !== 'undefined') {
      try {
        const scopedKey = `superpwa_products_${lojaId || 'default'}`;
        const rawProds = localStorage.getItem(scopedKey);
        const existing: Product[] = rawProds ? JSON.parse(rawProds) : [];
        const existingMap = new Map<string, Product>();
        existing.forEach(p => existingMap.set(p.ean, p));

        items.forEach(({ original }) => {
          const cleanEan = sanitizeBarcode(original.ean, 32);
          const cleanName = sanitizeText(original.name, 200);
          const cleanReduced = original.reducedCode ? sanitizeIdentifier(original.reducedCode, 32) : undefined;
          const cleanSupplier = original.supplierCode ? sanitizeIdentifier(original.supplierCode, 32) : undefined;
          const cleanSetor = validateEnum(original.setor || original.sector, SETORES_DISPONIVEIS, 'MERCEARIA');
          const cleanQty = validatePositiveInt(original.quantity, 0);
          const cleanDepartment = original.department ? sanitizeText(original.department, 80) : undefined;

          const cur = existingMap.get(cleanEan);
          if (cur) {
            existingMap.set(cleanEan, {
              ...cur,
              name: cleanName || cur.name,
              stock: cleanQty,
              category: cleanSetor,
              department: cleanDepartment || cur.department,
              reducedCode: cleanReduced || cur.reducedCode,
              supplierCode: cleanSupplier || cur.supplierCode,
              loja_id: lojaId,
              lastUpdated: new Date().toISOString(),
            });
          } else {
            existingMap.set(cleanEan, {
              id: `prod-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
              name: cleanName,
              ean: cleanEan,
              reducedCode: cleanReduced,
              supplierCode: cleanSupplier,
              stock: cleanQty,
              minStock: 10,
              price: 9.90,
              category: cleanSetor,
              department: cleanDepartment,
              location: `Gôndola - ${cleanSetor}`,
              loja_id: lojaId,
              lastUpdated: new Date().toISOString(),
            });
          }
        });

        const merged = Array.from(existingMap.values());
        localStorage.setItem(scopedKey, JSON.stringify(merged));
        localStorage.setItem('superpwa_products_v1', JSON.stringify(merged));
      } catch (err) {
        console.warn('Erro ao gravar produtos no banco local:', err);
      }
    }

    return {
      success: true,
      totalUploaded: total,
      isLocalOnly: true,
    };
  }

  try {
    // 0. Garante que a loja exista no banco para satisfazer a FK
    await ensureStoreExists(lojaId);

    // 1. Índice determinístico da loja (EAN -> id) construído a partir do
    //    `ean_hash`. Evita decifrar a tabela inteira a cada importação.
    const index = await loadProductIndex(client, lojaId, { force: true });
    const catalogHashes = await loadCatalogIndex(client);

    const batchSize = 500;
    let uploaded = 0;
    const defaultDueDate = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    // Pré-calcula os hashes de todos os itens do lote em paralelo.
    const prepared = items.map(c => {
      const cleanEan = sanitizeBarcode(c.original.ean, 32);
      const cleanName = sanitizeText(c.original.name, 200);
      const cleanReduced = c.original.reducedCode ? sanitizeIdentifier(c.original.reducedCode, 32) : '';
      const cleanSupplier = c.original.supplierCode ? sanitizeIdentifier(c.original.supplierCode, 32) : '';
      const cleanSetor = validateEnum(c.original.setor || c.original.sector, SETORES_DISPONIVEIS, 'MERCEARIA');
      const cleanQty = validatePositiveInt(c.original.quantity, 0);
      const cleanDepartment = c.original.department ? sanitizeText(c.original.department, 80) : '';

      return {
        cleanEan,
        cleanName,
        dbRow: {
          loja_id: lojaId,
          codigo_barras: encryptSingleField(cleanEan),
          nome: encryptSingleField(cleanName),
          plu: cleanReduced ? encryptSingleField(cleanReduced) : null,
          codigo_fornecedor: cleanSupplier ? encryptSingleField(cleanSupplier) : null,
          setor: cleanSetor,
          departamento: cleanDepartment || null,
          quantidade: cleanQty,
          data_vencimento: defaultDueDate,
          is_encrypted: true,
          ciphertext: c.encrypted.ciphertext,
          iv: c.encrypted.iv,
          criado_em: Date.now(),
        },
      };
    });

    const hashes = await hashEanBatch(prepared.map(p => p.cleanEan));

    for (let i = 0; i < total; i += batchSize) {
      const chunk = prepared.slice(i, i + batchSize);
      const chunkHashes = hashes.slice(i, i + batchSize);

      // 2. Uma única requisição de upsert por lote.
      //    Linhas com `id` são atualizadas; linhas sem `id` são inseridas.
      const rows: ProductWriteRow[] = [];
      const seenIds = new Set<string>();
      const seenHashes = new Set<string>();
      const newCatalogRows: Array<{ codigo_barras: string; nome: string; ean_hash: string }> = [];
      const newCatalogHashes: string[] = [];

      for (let j = 0; j < chunk.length; j++) {
        const entry = chunk[j];
        const eanHash = chunkHashes[j];
        if (!entry.cleanEan || !entry.cleanName || !eanHash) continue;

        // EAN repetido dentro do mesmo lote: mantém apenas a primeira
        // ocorrência (evita conflito de ON CONFLICT e produtos duplicados).
        if (seenHashes.has(eanHash)) continue;
        seenHashes.add(eanHash);

        const existingId = index.hashToId.get(eanHash);
        const row: ProductWriteRow = { ...entry.dbRow, ean_hash: eanHash };
        if (existingId && !seenIds.has(existingId)) {
          row.id = existingId;
          seenIds.add(existingId);
        }
        rows.push(row);

        // Catálogo universal: só entra o que ainda não existe.
        if (!catalogHashes.has(eanHash)) {
          newCatalogRows.push({
            codigo_barras: encryptSingleField(entry.cleanEan),
            nome: encryptSingleField(entry.cleanName),
            ean_hash: eanHash,
          });
          newCatalogHashes.push(eanHash);
        }
      }

      if (rows.length > 0) {
        const savedRows = await upsertProductRows(client, rows);

        // Atualiza o índice com os ids gerados para os produtos novos.
        savedRows.forEach(saved => {
          if (!saved?.id || !saved.ean_hash) return;
          if (!index.hashToId.has(saved.ean_hash)) {
            index.hashToId.set(saved.ean_hash, saved.id);
          }
          index.idToHash.set(saved.id, saved.ean_hash);
        });
      }

      if (newCatalogRows.length > 0) {
        try {
          await upsertCatalogRows(client, newCatalogRows as Array<{ codigo_barras: string; nome: string; ean_hash: string }>);
          newCatalogHashes.forEach(hash => catalogHashes.add(hash));
        } catch (catErr) {
          console.debug('Aviso catálogo universal:', catErr);
        }
      }

      uploaded += chunk.length;
      if (onRealtimeProgress) {
        const pct = Math.round((uploaded / total) * 100);
        onRealtimeProgress(uploaded, total, pct);
      }
    }

    invalidateStoreSearchIndex(lojaId);

    // 3. Registrar auditoria criptografada em 'app_logs' (Script 06)
    try {
      await client.from('app_logs').insert({
        usuario_matricula: matricula,
        usuario_nome: encryptSingleField(nomeOperador),
        loja_id: lojaId,
        acao: 'IMPORTACAO_PLANILHA_ESTOQUE',
        detalhes: encryptSingleField(`Importação de ${total} produtos criptografados gravados no banco com sucesso.`),
        timestamp: Date.now(),
      });
    } catch (logErr) {
      console.debug('Log de auditoria local:', logErr);
    }

    return { success: true, totalUploaded: uploaded };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Falha real no upload para o Supabase:', msg);
    return { success: false, totalUploaded: 0, error: msg };
  }
}

/**
 * Consulta de produtos no banco Synk com conversão para o modelo do aplicativo
 * e suporte completo a múltiplas sessões (Session A -> Session B).
 * Se os dados estiverem criptografados no banco (Zero-Knowledge AES),
 * descriptografa temporariamente em RAM para exibição correta em todas as sessões.
 */
/**
 * Leitura paginada em blocos: mantém a resposta da API limitada (memória e
 * latência estáveis) mesmo com dezenas de milhares de registros, sem alterar
 * o resultado final para o usuário.
 */
const PAGE_SIZE = 1000;
const FALLBACK_PRODUCT_LIMIT = 2000;

async function fetchPaginated(
  db: SupabaseClient,
  table: string,
  columns: string,
  lojaId: string
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let from = 0;

  for (;;) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await db
      .from(table)
      .select(columns)
      .eq('loja_id', lojaId)
      .order('criado_em', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to);

    if (error) {
      console.warn(`[db] Falha ao paginar ${table}:`, error.message);
      throw new Error(`Falha na paginação de ${table}: ${error.message}`);
    }

    const page = (data || []) as unknown as Record<string, unknown>[];
    rows.push(...page);

    if (page.length < PAGE_SIZE) break;
    from = to + 1;
  }

  return rows;
}

/**
 * Converte uma linha da tabela `produtos` no modelo de domínio.
 * Compartilhado entre a leitura completa e o delta do Realtime para que
 * os dois caminhos nunca produzam formatos divergentes.
 */
export function mapProductRow(
  row: Record<string, unknown>,
  fallbackLojaId = ''
): Product {
  const rawNome = String(row.nome || '');
  const rawEan = String(row.codigo_barras || '');
  const rawPlu = String(row.plu || '');
  const rawForn = String(row.codigo_fornecedor || '');

  const isEnc = Boolean(row.is_encrypted || isEncrypted(rawNome) || isEncrypted(rawEan));

  return {
    id: sanitizeIdentifier(row.id || `prod-${Math.random().toString(36).substring(2, 9)}`, 64),
    ean: sanitizeBarcode(decryptSingleField(rawEan)),
    secondaryEan: row.codigo_barras_secundario
      ? sanitizeBarcode(decryptSingleField(String(row.codigo_barras_secundario)))
      : undefined,
    name: decryptSingleField(rawNome) || 'Produto Cadastrado',
    supplierCode: decryptSingleField(rawForn),
    reducedCode: decryptSingleField(rawPlu),
    category: sanitizeText(row.setor || 'MERCEARIA', 64),
    department: row.departamento ? sanitizeText(String(row.departamento), 80) : undefined,
    stock: validatePositiveInt(row.quantidade, 0),
    originalDescription: row.catalog_original ? decryptSingleField(String(row.catalog_original)) : undefined,
    sourceCode: row.catalog_source_code ? String(row.catalog_source_code) : undefined,
    brand: row.catalog_brand ? decryptSingleField(String(row.catalog_brand)) : undefined,
    expiryReview: (row.expiry_review || undefined) as Product['expiryReview'],
    lastStockImport: (row.last_stock_import || undefined) as Product['lastStockImport'],
    minStock: 10,
    price: 0,
    location: `Gôndola - ${sanitizeText(row.setor || 'Estoque', 64)}`,
    loja_id: sanitizeIdentifier(row.loja_id || fallbackLojaId || '', 64),
    data_vencimento: sanitizeText(row.data_vencimento || '', 20),
    isLockedForEdit: Boolean(row.is_locked_for_edit),
    lockedBy: row.locked_by ? decryptSingleField(String(row.locked_by)) : undefined,
    lockedAt: row.locked_at ? String(row.locked_at) : undefined,
    isEncryptedInStorage: isEnc,
    encryptedPayload: row.ciphertext
      ? {
          ciphertext: String(row.ciphertext),
          iv: String(row.iv || ''),
        }
      : undefined,
    lastUpdated: new Date().toISOString(),
  };
}

export async function fetchProductsFromSupabase(lojaId?: string): Promise<Product[] | null> {
  const cleanLojaId = lojaId ? sanitizeIdentifier(lojaId, 64) : '';
  if (!cleanLojaId) {
    return [];
  }

  if (!client || !isSupabaseConfigured()) {
    if (typeof window !== 'undefined') {
      try {
        const scopedKey = `superpwa_products_${cleanLojaId}`;
        const raw = localStorage.getItem(scopedKey) || localStorage.getItem('superpwa_products_v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            return parsed.filter((p: { loja_id?: string }) => p.loja_id === cleanLojaId);
          }
        }
      } catch {
        // ignore
      }
    }
    return null;
  }

  try {
    // Projeção explícita: evita trafegar colunas desnecessárias (o payload
    // encolhe de forma significativa em catálogos grandes).
    const PRODUCT_COLUMNS =
      'id, nome, codigo_barras, codigo_barras_secundario, plu, codigo_fornecedor, setor, departamento, quantidade, data_vencimento, loja_id, is_encrypted, ciphertext, iv, is_locked_for_edit, locked_by, locked_at, criado_em, expiry_review, last_stock_import, catalog_brand, catalog_original, catalog_source_code';

    // Processa cada página antes de buscar a próxima: não mantém uma segunda
    // cópia de todas as linhas brutas (cifradas) na memória do celular.
    // A ordenação estável mantém o mesmo resultado da leitura anterior.
    const mapped: Product[] = [];
    const pageSize = 500;
    let from = 0;
    for (;;) {
      const { data, error } = await client.from('produtos')
        .select(PRODUCT_COLUMNS)
        .eq('loja_id', cleanLojaId)
        .order('criado_em', { ascending: false })
        .order('id', { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) throw new Error(`Falha ao consultar estoque: ${error.message}`);
      const rows = data || [];
      for (let offset = 0; offset < rows.length; offset += 100) {
        const batch = rows.slice(offset, offset + 100);
        for (const row of batch) mapped.push(mapProductRow(row as Record<string, unknown>, cleanLojaId));
        if (typeof window !== 'undefined') {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
      }
      if (rows.length < pageSize) break;
      from += rows.length;
    }
    return mapped;
  } catch (err) {
    console.warn('Erro ao consultar produtos no Supabase:', err);
    return null;
  }
}

export interface FetchStockPaginatedParams {
  lojaId: string;
  codigoFornecedor?: string;
  nomeFornecedor?: string;
  page: number; // 0-based
  pageSize?: number; // padrão 50
  searchTerm?: string;
  category?: string;
  department?: string;
  sortBy?: 'default' | 'qtd-desc' | 'qtd-asc' | 'name-asc' | 'name-desc' | 'forn-asc';
  onlyRuptures?: boolean;
  signal?: AbortSignal;
}

export interface FetchStockPaginatedResult {
  items: Product[];
  totalCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

interface StoreSearchIndex {
  lojaId: string;
  loadedAt: number;
  entries: Array<{ product: Product; compiled: CompiledSearchEntry }>;
  byEan: Map<string, Product>;
  bySecondaryEan: Map<string, Product>;
  byPlu: Map<string, Product>;
  bySupplier: Map<string, Product>;
}

const STORE_SEARCH_INDEX_TTL_MS = 120_000;
const storeSearchIndexCache = new Map<string, StoreSearchIndex>();
const inFlightStoreSearchLoads = new Map<string, Promise<StoreSearchIndex>>();

export function invalidateStoreSearchIndex(lojaId?: string): void {
  if (!lojaId) {
    storeSearchIndexCache.clear();
    return;
  }
  const cleanLojaId = sanitizeIdentifier(lojaId, 64);
  if (cleanLojaId) {
    storeSearchIndexCache.delete(cleanLojaId);
  }
}

function buildStoreSearchIndex(lojaId: string, products: Product[]): StoreSearchIndex {
  const entries: Array<{ product: Product; compiled: CompiledSearchEntry }> = [];
  const byEan = new Map<string, Product>();
  const bySecondaryEan = new Map<string, Product>();
  const byPlu = new Map<string, Product>();
  const bySupplier = new Map<string, Product>();

  for (const product of products) {
    const compiled = compileSearchEntry(product);
    entries.push({ product, compiled });

    if (compiled.normEan) {
      if (!byEan.has(compiled.normEan)) byEan.set(compiled.normEan, product);
      if (compiled.trimEan && !byEan.has(compiled.trimEan)) byEan.set(compiled.trimEan, product);
    }
    if (compiled.normSecEan) {
      if (!bySecondaryEan.has(compiled.normSecEan)) bySecondaryEan.set(compiled.normSecEan, product);
      const trimSec = stripLeadingZeros(compiled.normSecEan);
      if (trimSec && !bySecondaryEan.has(trimSec)) bySecondaryEan.set(trimSec, product);
    }
    if (compiled.normPlu) {
      if (!byPlu.has(compiled.normPlu)) byPlu.set(compiled.normPlu, product);
      if (compiled.trimPlu && !byPlu.has(compiled.trimPlu)) byPlu.set(compiled.trimPlu, product);
    }
    if (compiled.normSupplier) {
      if (!bySupplier.has(compiled.normSupplier)) bySupplier.set(compiled.normSupplier, product);
      if (compiled.trimSupplier && !bySupplier.has(compiled.trimSupplier)) bySupplier.set(compiled.trimSupplier, product);
    }
  }

  return {
    lojaId,
    loadedAt: Date.now(),
    entries,
    byEan,
    bySecondaryEan,
    byPlu,
    bySupplier,
  };
}

async function getOrLoadStoreSearchIndex(
  cleanLojaId: string,
  signal?: AbortSignal
): Promise<StoreSearchIndex> {
  signal?.throwIfAborted();
  const cached = storeSearchIndexCache.get(cleanLojaId);
  if (cached && Date.now() - cached.loadedAt <= STORE_SEARCH_INDEX_TTL_MS) {
    return cached;
  }

  let loader = inFlightStoreSearchLoads.get(cleanLojaId);
  if (!loader) {
    loader = (async () => {
      if (!client || !isSupabaseConfigured()) {
        return buildStoreSearchIndex(cleanLojaId, []);
      }

      const PRODUCT_COLUMNS =
        'id, nome, codigo_barras, codigo_barras_secundario, plu, codigo_fornecedor, setor, departamento, quantidade, data_vencimento, loja_id, is_encrypted, ciphertext, iv, is_locked_for_edit, locked_by, locked_at, criado_em, expiry_review, last_stock_import, catalog_brand, catalog_original, catalog_source_code';
      const loaded: Product[] = [];
      const chunkSize = 500;
      let lastId: string | undefined;

      while (true) {
        let chunkQuery = client
          .from('produtos')
          .select(PRODUCT_COLUMNS)
          .eq('loja_id', cleanLojaId)
          .order('id', { ascending: true })
          .limit(chunkSize);
        if (lastId !== undefined) chunkQuery = chunkQuery.gt('id', lastId);
        const { data: chunk, error: chunkError } = await chunkQuery;
        if (chunkError) {
          console.warn('Erro ao indexar catálogo da loja:', chunkError.message);
          throw new Error('Falha ao consultar o estoque filtrado; dados anteriores preservados.');
        }
        const rows = (chunk || []) as Record<string, unknown>[];
        for (const row of rows) {
          loaded.push(mapProductRow(row, cleanLojaId));
        }
        if (rows.length < chunkSize) break;
        lastId = String(rows[rows.length - 1].id || '');
        if (typeof window !== 'undefined') {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
      }

      const built = buildStoreSearchIndex(cleanLojaId, loaded);
      storeSearchIndexCache.set(cleanLojaId, built);
      return built;
    })().finally(() => {
      if (inFlightStoreSearchLoads.get(cleanLojaId) === loader) {
        inFlightStoreSearchLoads.delete(cleanLojaId);
      }
    });
    inFlightStoreSearchLoads.set(cleanLojaId, loader);
  }

  const index = await loader;
  signal?.throwIfAborted();
  return index;
}

/**
 * Consulta o estoque com paginação (.range), projeção estrita de colunas
 * e filtros aplicados diretamente no Supabase / PostgreSQL.
 */
export async function fetchStockPaginatedFromSupabase(
  params: FetchStockPaginatedParams
): Promise<FetchStockPaginatedResult> {
  params.signal?.throwIfAborted();
  const cleanLojaId = params.lojaId ? sanitizeIdentifier(params.lojaId, 64) : '';
  const pageSize = Math.max(1, Math.min(100, params.pageSize || 50));
  const page = Math.max(0, params.page || 0);
  const codigoFornecedor = params.codigoFornecedor?.trim();
  const nomeFornecedor = params.nomeFornecedor?.trim().toLocaleLowerCase('pt-BR') || '';

  if (!cleanLojaId) {
    return { items: [], totalCount: 0, page, pageSize, hasMore: false };
  }

  // Fallback offline / local
  if (!client || !isSupabaseConfigured()) {
    if (typeof window !== 'undefined') {
      try {
        const scopedKey = `superpwa_products_${cleanLojaId}`;
        const raw = localStorage.getItem(scopedKey) || localStorage.getItem('superpwa_products_v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            let filtered = parsed.filter((p: any) => (p.loja_id === cleanLojaId));
            if (params.codigoFornecedor !== undefined) {
              filtered = filtered.filter((p: any) =>
                (Boolean(codigoFornecedor) && String(p.supplierCode || p.codigo_fornecedor || '').trim() === codigoFornecedor) ||
                (Boolean(nomeFornecedor) && String(p.name || p.nome || '').toLocaleLowerCase('pt-BR').includes(nomeFornecedor))
              );
            }
            if (params.category && params.category !== 'all') {
              filtered = filtered.filter((p: any) => (p.category || p.setor) === params.category);
            }
            if (params.department && params.department !== 'all') {
              filtered = filtered.filter((p: any) => {
                const dep = p.department || p.departamento || 'Outros';
                return params.department === 'Outros'
                  ? !dep || dep === 'Outros'
                  : dep === params.department;
              });
            }
            if (params.onlyRuptures) {
              filtered = filtered.filter((p: any) => (p.stock ?? p.quantidade ?? 0) <= (p.minStock ?? 10));
            }
            if (params.searchTerm && params.searchTerm.trim()) {
              const q = params.searchTerm.trim();
              filtered = filtered
                .map((p: any) => ({ p, score: scoreProductSearchMatch(p, q) }))
                .filter((entry: { score: number }) => entry.score > 0)
                .sort((a: { score: number }, b: { score: number }) => b.score - a.score)
                .map((entry: { p: any }) => entry.p);
            }
            // Sort
            if (params.sortBy === 'qtd-desc') {
              filtered.sort((a: any, b: any) => (b.stock ?? b.quantidade ?? 0) - (a.stock ?? a.quantidade ?? 0));
            } else if (params.sortBy === 'qtd-asc') {
              filtered.sort((a: any, b: any) => (a.stock ?? a.quantidade ?? 0) - (b.stock ?? b.quantidade ?? 0));
            } else if (params.sortBy === 'name-asc') {
              filtered.sort((a: any, b: any) => String(a.name || a.nome || '').localeCompare(String(b.name || b.nome || ''), 'pt-BR'));
            } else if (params.sortBy === 'name-desc') {
              filtered.sort((a: any, b: any) => String(b.name || b.nome || '').localeCompare(String(a.name || a.nome || ''), 'pt-BR'));
            } else if (params.sortBy === 'forn-asc') {
              filtered.sort((a: any, b: any) => String(a.supplierCode || a.codigo_fornecedor || '').localeCompare(String(b.supplierCode || b.codigo_fornecedor || ''), 'pt-BR'));
            }

            const totalCount = filtered.length;
            const from = page * pageSize;
            const sliced = filtered.slice(from, from + pageSize);
            const items = sliced.map((p: any) => (p.stock !== undefined ? p : mapProductRow(p, cleanLojaId)));
            return {
              items,
              totalCount,
              page,
              pageSize,
              hasMore: from + sliced.length < totalCount,
            };
          }
        }
      } catch {
        // ignore
      }
    }
    return { items: [], totalCount: 0, page, pageSize, hasMore: false };
  }

  const PRODUCT_COLUMNS =
    'id, nome, codigo_barras, codigo_barras_secundario, plu, codigo_fornecedor, setor, departamento, quantidade, data_vencimento, loja_id, is_encrypted, ciphertext, iv, is_locked_for_edit, locked_by, locked_at, criado_em, expiry_review, last_stock_import, catalog_brand, catalog_original, catalog_source_code';

  // Atalho O(1) via ean_hash quando a busca é exclusivamente por código de barras numérico
  const trimmedSearch = params.searchTerm?.trim() || '';
  const cleanBarcodeSearch = trimmedSearch.replace(/[^0-9]/g, '');
  const isPureExactBarcodeQuery =
    Boolean(cleanBarcodeSearch) &&
    cleanBarcodeSearch.length >= 8 &&
    cleanBarcodeSearch === trimmedSearch &&
    params.codigoFornecedor === undefined &&
    !nomeFornecedor &&
    (!params.category || params.category === 'all') &&
    (!params.department || params.department === 'all');

  if (isPureExactBarcodeQuery && page === 0) {
    const hash = await hashEan(cleanBarcodeSearch);
    if (hash) {
      let hashQuery = client
        .from('produtos')
        .select(PRODUCT_COLUMNS)
        .eq('loja_id', cleanLojaId)
        .eq('ean_hash', hash)
        .limit(10);
      if (params.onlyRuptures) hashQuery = hashQuery.lte('quantidade', 10);
      if (params.signal) hashQuery = hashQuery.abortSignal(params.signal);
      const { data: exactRows, error: exactErr } = await hashQuery;
      params.signal?.throwIfAborted();
      if (!exactErr && exactRows && exactRows.length > 0) {
        const mappedExact = exactRows.map(r => mapProductRow(r as Record<string, unknown>, cleanLojaId));
        return {
          items: mappedExact,
          totalCount: mappedExact.length,
          page: 0,
          pageSize,
          hasMore: false,
        };
      }
    }
  }

  // Campos de produto são cifrados com IV aleatório. SQL não pode comparar
  // codigo_fornecedor/plu/nome cifrados diretamente. Usamos índice em memória com TTL
  // por loja (carregado uma única vez e invalidado em qualquer alteração),
  // garantindo buscas instantâneas por nome, EAN, 2º EAN, código reduzido e fornecedor.
  const from = page * pageSize;
  const needsDecryptedFiltering = Boolean(
    params.codigoFornecedor !== undefined ||
    Boolean(nomeFornecedor) ||
    (params.searchTerm && params.searchTerm.trim()) ||
    (params.category && params.category !== 'all') ||
    (params.department && params.department !== 'all') ||
    (params.sortBy && !['default', 'qtd-asc', 'qtd-desc'].includes(params.sortBy))
  );
  if (needsDecryptedFiltering) {
    const index = await getOrLoadStoreSearchIndex(cleanLojaId, params.signal);
    const term = params.searchTerm?.trim() || '';
    const scoredMatches: Array<{ product: Product; score: number }> = [];

    for (const entry of index.entries) {
      const p = entry.product;
      if (params.onlyRuptures && p.stock > 10) continue;
      if (params.codigoFornecedor !== undefined &&
          !((Boolean(codigoFornecedor) && String(p.supplierCode || '').trim() === codigoFornecedor) ||
            (Boolean(nomeFornecedor) && String(p.name || '').toLocaleLowerCase('pt-BR').includes(nomeFornecedor)))) continue;
      if (params.category && params.category !== 'all' && p.category !== params.category) continue;
      if (params.department && params.department !== 'all') {
        const dep = p.department || 'Outros';
        if (params.department === 'Outros' ? dep !== 'Outros' : dep !== params.department) continue;
      }

      const score = term ? scoreProductSearchMatch(p, term, entry.compiled) : 1;
      if (score <= 0) continue;
      scoredMatches.push({ product: p, score });
    }

    if (params.sortBy === 'qtd-desc') {
      scoredMatches.sort((a, b) => b.product.stock - a.product.stock);
    } else if (params.sortBy === 'qtd-asc') {
      scoredMatches.sort((a, b) => a.product.stock - b.product.stock);
    } else if (params.sortBy === 'name-asc') {
      scoredMatches.sort((a, b) => a.product.name.localeCompare(b.product.name, 'pt-BR'));
    } else if (params.sortBy === 'name-desc') {
      scoredMatches.sort((a, b) => b.product.name.localeCompare(a.product.name, 'pt-BR'));
    } else if (params.sortBy === 'forn-asc') {
      scoredMatches.sort((a, b) => (a.product.supplierCode || '').localeCompare(b.product.supplierCode || '', 'pt-BR'));
    } else if (term) {
      scoredMatches.sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name, 'pt-BR'));
    }

    const totalMatches = scoredMatches.length;
    const pageItems = scoredMatches.slice(from, from + pageSize).map(m => m.product);
    return {
      items: pageItems,
      totalCount: totalMatches,
      page,
      pageSize,
      hasMore: from + pageSize < totalMatches,
    };
  }

  let query = client
    .from('produtos')
    .select(PRODUCT_COLUMNS, { count: 'exact' })
    .eq('loja_id', cleanLojaId);
  if (params.onlyRuptures) query = query.lte('quantidade', 10);

  switch (params.sortBy) {
    case 'qtd-desc':
      query = query.order('quantidade', { ascending: false }).order('id', { ascending: true });
      break;
    case 'qtd-asc':
      query = query.order('quantidade', { ascending: true }).order('id', { ascending: true });
      break;
    case 'default':
    default:
      if (!params.onlyRuptures) query = query.order('criado_em', { ascending: false });
      query = query.order('id', { ascending: true });
      break;
  }

  const to = from + pageSize - 1;

  query = query.range(from, to);

  if (params.signal) query = query.abortSignal(params.signal);
  const { data, count, error } = await query;
  params.signal?.throwIfAborted();

  if (error) {
    console.warn('Erro ao consultar estoque paginado no Supabase:', error.message);
    throw new Error('Falha ao consultar a página do estoque; tente novamente.');
  }

  const rows = (data || []) as Record<string, unknown>[];
  const items = rows.map(r => mapProductRow(r, cleanLojaId));
  const totalCount = typeof count === 'number' ? count : items.length;
  const hasMore = from + items.length < totalCount;

  return {
    items,
    totalCount,
    page,
    pageSize,
    hasMore,
  };
}

const ON_DEMAND_PRODUCT_COLUMNS =
  'id, nome, codigo_barras, codigo_barras_secundario, plu, codigo_fornecedor, setor, departamento, quantidade, data_vencimento, loja_id, is_encrypted, ciphertext, iv, is_locked_for_edit, locked_by, locked_at, criado_em, expiry_review, last_stock_import, catalog_brand, catalog_original, catalog_source_code';

/**
 * Busca apenas os produtos específicos por ID (usado sob demanda pela aba Validade).
 */
export async function fetchProductsByIdsFromSupabase(
  lojaId: string,
  ids: string[],
  signal?: AbortSignal
): Promise<Product[]> {
  const cleanLojaId = lojaId ? sanitizeIdentifier(lojaId, 64) : '';
  const uniqueIds = Array.from(new Set(ids.map(id => sanitizeIdentifier(id, 64)).filter(Boolean)));
  if (!cleanLojaId || uniqueIds.length === 0) return [];

  if (!client || !isSupabaseConfigured()) {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(`superpwa_products_${cleanLojaId}`) || localStorage.getItem('superpwa_products_v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const wanted = new Set(uniqueIds);
            return parsed.filter((p: { id?: string; loja_id?: string }) => p.loja_id === cleanLojaId && p.id && wanted.has(p.id));
          }
        }
      } catch {
        // ignore
      }
    }
    return [];
  }

  const results: Product[] = [];
  const chunkSize = 100;
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    signal?.throwIfAborted();
    const chunk = uniqueIds.slice(i, i + chunkSize);
    let q = client
      .from('produtos')
      .select(ON_DEMAND_PRODUCT_COLUMNS)
      .eq('loja_id', cleanLojaId)
      .in('id', chunk);
    if (signal) q = q.abortSignal(signal);
    const { data, error } = await q;
    signal?.throwIfAborted();
    if (error) throw new Error(`Falha ao consultar produtos por ID: ${error.message}`);
    for (const row of (data || []) as Record<string, unknown>[]) {
      results.push(mapProductRow(row, cleanLojaId));
    }
  }
  return results;
}

/**
 * Busca pontual e rápida de produto por código de barras (via ean_hash indexado) ou texto.
 */
export async function findProductByCodeFromSupabase(
  lojaId: string,
  code: string,
  signal?: AbortSignal
): Promise<Product | null> {
  const cleanLojaId = lojaId ? sanitizeIdentifier(lojaId, 64) : '';
  const rawTerm = code.trim();
  if (!cleanLojaId || !rawTerm) return null;

  const cleanCode = sanitizeBarcode(rawTerm, 32);

  if (!client || !isSupabaseConfigured()) {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(`superpwa_products_${cleanLojaId}`) || localStorage.getItem('superpwa_products_v1');
        if (raw) {
          const parsed = JSON.parse(raw) as Product[];
          if (Array.isArray(parsed)) {
            const scoped = parsed.filter(p => p.loja_id === cleanLojaId);
            const ranked = scoped
              .map(p => ({ p, score: scoreProductSearchMatch(p, rawTerm) }))
              .filter(entry => entry.score > 0)
              .sort((a, b) => b.score - a.score);
            return ranked[0]?.p || null;
          }
        }
      } catch {
        // ignore
      }
    }
    return null;
  }

  // 1. Lookup O(1) via ean_hash indexado
  if (cleanCode) {
    const hash = await hashEan(cleanCode);
    if (hash) {
      signal?.throwIfAborted();
      let q = client
        .from('produtos')
        .select(ON_DEMAND_PRODUCT_COLUMNS)
        .eq('loja_id', cleanLojaId)
        .eq('ean_hash', hash)
        .limit(1);
      if (signal) q = q.abortSignal(signal);
      const { data, error } = await q.maybeSingle();
      signal?.throwIfAborted();
      if (!error && data) {
        return mapProductRow(data as Record<string, unknown>, cleanLojaId);
      }
    }
  }

  // 2. Lookup O(1) via índice em memória (EAN, 2º EAN, Reduzido/PLU, Fornecedor) + busca ranqueada por nome
  const index = await getOrLoadStoreSearchIndex(cleanLojaId, signal);
  const normCode = normalizeSearchCode(rawTerm);
  const trimCode = stripLeadingZeros(normCode);
  if (normCode) {
    const exactMatch =
      index.byEan.get(normCode) ||
      (trimCode ? index.byEan.get(trimCode) : undefined) ||
      index.bySecondaryEan.get(normCode) ||
      (trimCode ? index.bySecondaryEan.get(trimCode) : undefined) ||
      index.byPlu.get(normCode) ||
      (trimCode ? index.byPlu.get(trimCode) : undefined) ||
      index.bySupplier.get(normCode) ||
      (trimCode ? index.bySupplier.get(trimCode) : undefined);
    if (exactMatch) return exactMatch;
  }

  let bestProduct: Product | null = null;
  let bestScore = 0;
  for (const entry of index.entries) {
    const score = scoreProductSearchMatch(entry.product, rawTerm, entry.compiled);
    if (score > bestScore) {
      bestScore = score;
      bestProduct = entry.product;
    }
  }
  return bestProduct;
}

export interface DashboardStockSummary {
  totalProductsCount: number;
  ruptureCount: number;
  zeroStockCount: number;
  ruptureSample: Product[];
  expiredSample: Product[];
  sectorCounts: Record<string, number>;
}

/**
 * Carregamento leve de métricas e amostras críticas para o Início, Barra Inferior e Auditoria
 * sem baixar nem decifrar o catálogo inteiro após o login.
 */
export async function fetchDashboardStockSummaryFromSupabase(
  lojaId: string,
  options?: { supplierCode?: string; signal?: AbortSignal }
): Promise<DashboardStockSummary> {
  const cleanLojaId = lojaId ? sanitizeIdentifier(lojaId, 64) : '';
  const empty: DashboardStockSummary = {
    totalProductsCount: 0,
    ruptureCount: 0,
    zeroStockCount: 0,
    ruptureSample: [],
    expiredSample: [],
    sectorCounts: {},
  };
  if (!cleanLojaId || !client || !isSupabaseConfigured()) return empty;

  const signal = options?.signal;
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  let totalReq = client.from('produtos').select('id', { count: 'exact', head: true }).eq('loja_id', cleanLojaId);
  let ruptureReq = client
    .from('produtos')
    .select(ON_DEMAND_PRODUCT_COLUMNS, { count: 'exact' })
    .eq('loja_id', cleanLojaId)
    .lte('quantidade', 10)
    .order('quantidade', { ascending: true })
    .range(0, 29);
  let zeroReq = client.from('produtos').select('id', { count: 'exact', head: true }).eq('loja_id', cleanLojaId).lte('quantidade', 0);
  let expiredReq = client
    .from('produtos')
    .select(ON_DEMAND_PRODUCT_COLUMNS)
    .eq('loja_id', cleanLojaId)
    .neq('data_vencimento', '')
    .lte('data_vencimento', todayStr)
    .order('data_vencimento', { ascending: true })
    .range(0, 29);

  if (signal) {
    totalReq = totalReq.abortSignal(signal);
    ruptureReq = ruptureReq.abortSignal(signal);
    zeroReq = zeroReq.abortSignal(signal);
    expiredReq = expiredReq.abortSignal(signal);
  }

  const [totalRes, ruptureRes, zeroRes, expiredRes, sectorCounts] = await Promise.all([
    totalReq,
    ruptureReq,
    zeroReq,
    expiredReq,
    fetchSectorCountsFromSupabase(cleanLojaId, signal),
  ]);

  const supplierCode = options?.supplierCode?.trim();
  const filterSupplier = (items: Product[]) =>
    supplierCode ? items.filter(p => p.supplierCode?.trim() === supplierCode) : items;

  const ruptureSample = filterSupplier(
    ((ruptureRes.data || []) as Record<string, unknown>[]).map(r => mapProductRow(r, cleanLojaId))
  );
  const expiredSample = filterSupplier(
    ((expiredRes.data || []) as Record<string, unknown>[]).map(r => mapProductRow(r, cleanLojaId))
  );

  return {
    totalProductsCount: typeof totalRes.count === 'number' ? totalRes.count : 0,
    ruptureCount: supplierCode ? ruptureSample.length : (typeof ruptureRes.count === 'number' ? ruptureRes.count : ruptureSample.length),
    zeroStockCount: supplierCode ? ruptureSample.filter(p => p.stock <= 0).length : (typeof zeroRes.count === 'number' ? zeroRes.count : 0),
    ruptureSample,
    expiredSample,
    sectorCounts,
  };
}

/**
 * Contagem leve de produtos por setor (lê apenas a coluna `setor`, sem decifrar nomes/EANs).
 */
export async function fetchSectorCountsFromSupabase(
  lojaId: string,
  signal?: AbortSignal
): Promise<Record<string, number>> {
  const cleanLojaId = lojaId ? sanitizeIdentifier(lojaId, 64) : '';
  const counts: Record<string, number> = {};
  if (!cleanLojaId || !client || !isSupabaseConfigured()) return counts;

  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    signal?.throwIfAborted();
    let q = client
      .from('produtos')
      .select('setor')
      .eq('loja_id', cleanLojaId)
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (signal) q = q.abortSignal(signal);
    const { data, error } = await q;
    signal?.throwIfAborted();
    if (error || !data) break;
    for (const row of data as Array<{ setor?: string | null }>) {
      const key = String(row.setor || 'MERCEARIA').trim().toUpperCase();
      counts[key] = (counts[key] || 0) + 1;
    }
    if (data.length < pageSize) break;
  }
  return counts;
}

/**
 * Carrega sob demanda apenas os produtos de um setor específico (Auditoria / Painel de Validade).
 */
export async function fetchProductsBySectorFromSupabase(
  lojaId: string,
  sector?: string,
  signal?: AbortSignal
): Promise<Product[]> {
  const cleanLojaId = lojaId ? sanitizeIdentifier(lojaId, 64) : '';
  if (!cleanLojaId) return [];

  if (!client || !isSupabaseConfigured()) {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(`superpwa_products_${cleanLojaId}`) || localStorage.getItem('superpwa_products_v1');
        if (raw) {
          const parsed = JSON.parse(raw) as Product[];
          if (Array.isArray(parsed)) {
            return parsed.filter(p => p.loja_id === cleanLojaId && (!sector || p.category?.toUpperCase() === sector.toUpperCase()));
          }
        }
      } catch {
        // ignore
      }
    }
    return [];
  }

  const mapped: Product[] = [];
  const pageSize = 500;
  const cleanSector = sector?.trim().toUpperCase();
  for (let from = 0; ; from += pageSize) {
    signal?.throwIfAborted();
    let q = client
      .from('produtos')
      .select(ON_DEMAND_PRODUCT_COLUMNS)
      .eq('loja_id', cleanLojaId)
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (cleanSector && cleanSector !== 'TODOS' && cleanSector !== 'ALL') {
      q = q.ilike('setor', cleanSector);
    }
    if (signal) q = q.abortSignal(signal);
    const { data, error } = await q;
    signal?.throwIfAborted();
    if (error) throw new Error(`Falha ao carregar produtos do setor: ${error.message}`);
    const rows = (data || []) as Record<string, unknown>[];
    for (const row of rows) {
      mapped.push(mapProductRow(row, cleanLojaId));
    }
    if (rows.length < pageSize) break;
    if (typeof window !== 'undefined') {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
  }
  return mapped;
}

/**
 * Carrega sob demanda apenas produtos em ruptura (quantidade <= 10) para a sub-aba Rupturas.
 */
export async function fetchRuptureProductsFromSupabase(
  lojaId: string,
  signal?: AbortSignal
): Promise<Product[]> {
  const cleanLojaId = lojaId ? sanitizeIdentifier(lojaId, 64) : '';
  if (!cleanLojaId) return [];

  if (!client || !isSupabaseConfigured()) {
    return [];
  }

  const mapped: Product[] = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    signal?.throwIfAborted();
    let q = client
      .from('produtos')
      .select(ON_DEMAND_PRODUCT_COLUMNS)
      .eq('loja_id', cleanLojaId)
      .lte('quantidade', 10)
      .order('quantidade', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (signal) q = q.abortSignal(signal);
    const { data, error } = await q;
    signal?.throwIfAborted();
    if (error) throw new Error(`Falha ao consultar rupturas: ${error.message}`);
    const rows = (data || []) as Record<string, unknown>[];
    for (const row of rows) {
      mapped.push(mapProductRow(row, cleanLojaId));
    }
    if (rows.length < pageSize) break;
  }
  return mapped;
}

/**
 * Evento de alteração na tabela `produtos` emitido pelo Realtime.
 * Permite aplicar apenas o delta na tela, em vez de recarregar a loja inteira.
 */
export interface ProductRealtimeEvent {
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  row: Record<string, unknown> | null;
  oldRow: Record<string, unknown> | null;
}

/**
 * Inscreve no canal Realtime do Supabase para atualizar todas as sessões conectadas
 * daquela loja específica assim que um produto for criado, alterado ou excluído.
 */
export function subscribeToProductsRealtime(
  lojaId: string | undefined,
  onChanged: (event: ProductRealtimeEvent) => void,
  onReconnected?: () => void
): () => void {
  if (!client) return () => {};
  const cleanLojaId = lojaId ? sanitizeIdentifier(lojaId, 64) : '';
  if (!cleanLojaId) return () => {};

  try {
    let subscribed = false;
    const channel = client
      .channel(`realtime_produtos_sync_${cleanLojaId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'produtos',
          filter: `loja_id=eq.${cleanLojaId}`,
        },
        (payload: { eventType: string; new: Record<string, unknown>; old: Record<string, unknown> }) => {
          // O índice determinístico e o catálogo podem ter mudado: invalida
          // para que a próxima importação use dados frescos.
          invalidateProductIndex(cleanLojaId);
          invalidateCatalogIndex();
          invalidateStockCache(cleanLojaId);
          invalidateStoreSearchIndex(cleanLojaId);

          const type = (
            payload.eventType === 'DELETE'
              ? 'DELETE'
              : payload.eventType === 'INSERT'
                ? 'INSERT'
                : 'UPDATE'
          ) as ProductRealtimeEvent['type'];

          onChanged({
            type,
            row: type === 'DELETE' ? null : payload.new,
            oldRow: type === 'DELETE' ? payload.old : null,
          });
        }
      )
      .subscribe(status => {
        if (status !== 'SUBSCRIBED') return;
        if (subscribed) onReconnected?.();
        subscribed = true;
      });

    return () => {
      client?.removeChannel(channel);
    };
  } catch (err) {
    console.warn('Aviso ao registrar canal realtime de produtos:', err);
    return () => {};
  }
}

/**
 * Sincroniza a fila de ações offline com o Supabase quando restabelecida a internet
 */
export async function syncOfflineQueueToSupabase(
  actions: OfflineAction[], lojaId: string, ownerId: string
): Promise<string[]> {
  const completed: string[] = [];
  if (!client || !lojaId || !ownerId) return completed;

  for (const action of actions) {
    if (action.ownerId !== ownerId || action.lojaId !== lojaId) break;
    try {
      if (action.type === 'UPDATE_STOCK') {
        const payload = action.payload as { id: string; exact?: number; delta?: number };
        if (!payload?.id || (!Number.isInteger(payload.exact) && !Number.isInteger(payload.delta))) break;
        const exact = Number.isInteger(payload.exact) ? payload.exact : null;
        const { error } = await client.rpc('apply_offline_stock_change', {
          p_operation_id: action.id,
          p_owner_id: ownerId,
          p_loja_id: lojaId,
          p_product_id: payload.id,
          p_exact: exact,
          p_delta: exact === null ? payload.delta : null,
        });
        if (error) throw error;
      } else if (action.type === 'ADD_PRODUCT') {
        const product = action.payload as Product;
        const ean = sanitizeBarcode(product?.ean, 32);
        const name = sanitizeText(product?.name, 200);
        if (!product?.id || !ean || !name) break;
        const { error } = await client.from('produtos').upsert({
          id: product.id,
          loja_id: lojaId,
          codigo_barras: encryptSingleField(ean),
          nome: encryptSingleField(name),
          plu: product.reducedCode ? encryptSingleField(sanitizeIdentifier(product.reducedCode, 32)) : null,
          codigo_fornecedor: product.supplierCode ? encryptSingleField(sanitizeIdentifier(product.supplierCode, 32)) : null,
          setor: sanitizeText(product.category || 'MERCEARIA', 64),
          quantidade: validatePositiveInt(product.stock, 0),
          is_encrypted: true,
          ciphertext: product.encryptedPayload?.ciphertext || null,
          iv: product.encryptedPayload?.iv || null,
          ean_hash: await hashEan(ean),
        }, { onConflict: 'id', ignoreDuplicates: true });
        if (error) throw error;
        const { data: persisted, error: readError } = await client.from('produtos').select('id')
          .eq('id', product.id).eq('loja_id', lojaId).maybeSingle();
        if (readError || !persisted) break;
      } else {
        break;
      }
      completed.push(action.id);
    } catch (error) {
      console.warn('Sincronização offline interrompida. As ações pendentes foram mantidas.', error);
      break;
    }
  }

  if (completed.length) {
    invalidateProductIndex(lojaId);
    invalidateCatalogIndex();
    invalidateStockCache(lojaId);
    invalidateStoreSearchIndex(lojaId);
  }
  return completed;
}

// ============================================================================
// GESTÃO EM TEMPO REAL DAS 4 TABELAS DE AUDITORIA (MULTI-USUÁRIOS / REALTIME)
// 1. auditoria_presenca_sessoes (sessões ativas no setor - Presença e Inventário)
// 2. auditoria_presenca_bips (produtos bipados ao vivo por cada membro)
// 3. produtos (produtos do setor a serem conferidos)
// 4. auditorias_finalizadas & auditoria_produtos (histórico permanente e relatórios)
// ============================================================================

export type AuditSessionTipo = 'PRESENCA' | 'INVENTARIO' | 'VALIDADE';

export interface DbActiveAuditSession {
  id: string;
  loja_id: string;
  setor: string;
  tipo?: AuditSessionTipo;
  iniciada_por_nome: string;
  iniciada_por_matricula: string;
  status: 'ATIVA' | 'PAUSADA' | 'CONCLUIDA';
  retomada?: boolean;
  produto_ids?: string[] | null;
  data_auditoria?: string;
  hora_auditoria?: string;
  chave_auditoria?: string;
  timestamp: number;
  created_at?: string;
}

export interface DbAuditBip {
  id: string;
  sessao_id: string;
  loja_id: string;
  produto_id: string;
  codigo_barras: string;
  produto_nome: string;
  setor: string;
  quantidade_fisica?: number | null;
  operador_matricula: string;
  operador_nome: string;
  data_auditoria?: string;
  hora_auditoria?: string;
  chave_auditoria?: string;
  timestamp: number;
}

export function buildAuditCompositeParts(lojaId: string, setor: string, timestampMs: number) {
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const dataAuditoria = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const horaAuditoria = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const cleanLoja = (lojaId || 'sem_loja').replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanSetor = (setor || 'GERAL').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const chaveAuditoria = `${cleanLoja}__${cleanSetor}__${dataAuditoria}__${horaAuditoria.replace(/:/g, '-')}`;
  return { dataAuditoria, horaAuditoria, chaveAuditoria };
}

const LOCAL_ACTIVE_SESSIONS_KEY = 'superpwa_active_audit_sessions';
const LOCAL_AUDIT_BIPS_KEY = 'superpwa_audit_bips_';
export const AUDIT_SESSION_MAX_INACTIVITY_MS = 5 * 60 * 60 * 1000; // 5 horas

/**
 * Consulta sessões ativas de auditoria (isoladas por loja, ordenadas cronologicamente)
 */
export async function fetchActiveAuditSessions(lojaId: string): Promise<DbActiveAuditSession[]> {
  const cleanLojaId = sanitizeIdentifier(lojaId, 64);
  if (!cleanLojaId) return [];
  const now = Date.now();
  const isNotExpired = (s: DbActiveAuditSession) => (now - Number(s.timestamp || 0)) < AUDIT_SESSION_MAX_INACTIVITY_MS;

  if (client && isSupabaseConfigured()) {
    try {
      const { data, error } = await client
        .from('auditoria_presenca_sessoes')
        .select('*')
        .eq('loja_id', cleanLojaId)
        .eq('status', 'ATIVA')
        .order('data_auditoria', { ascending: false })
        .order('hora_auditoria', { ascending: false })
        .order('timestamp', { ascending: false });

      if (!error && data) {
        const sessions = (data as DbActiveAuditSession[]).map(s => ({
          ...s,
          iniciada_por_nome: decryptSingleField(s.iniciada_por_nome),
        }));
        const expiredIds = sessions.filter(s => !isNotExpired(s)).map(s => s.id);
        if (expiredIds.length > 0) {
          client
            .from('auditoria_presenca_sessoes')
            .update({ status: 'CONCLUIDA' })
            .in('id', expiredIds)
            .then(() => {});
        }
        const active = sessions.filter(isNotExpired);
        if (typeof window !== 'undefined') {
          localStorage.setItem(LOCAL_ACTIVE_SESSIONS_KEY, JSON.stringify(active));
        }
        return active;
      }
    } catch (err) {
      console.debug('Aviso ao consultar sessões ativas no banco:', err);
    }
  }

  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(LOCAL_ACTIVE_SESSIONS_KEY);
      if (raw) {
        const parsed: DbActiveAuditSession[] = JSON.parse(raw);
        return parsed.filter(s => s.loja_id === cleanLojaId && isNotExpired(s));
      }
    } catch {
      // ignore
    }
  }
  return [];
}

/**
 * Verifica o status atual de uma sessão específica para detectar encerramento do anfitrião
 */
export async function checkAuditSessionStatus(
  sessaoId: string,
  lojaId: string
): Promise<'ATIVA' | 'PAUSADA' | 'CONCLUIDA' | null> {
  const cleanSessaoId = sanitizeIdentifier(sessaoId, 128);
  const cleanLojaId = sanitizeIdentifier(lojaId, 64);
  if (!client || !isSupabaseConfigured() || !cleanSessaoId || !cleanLojaId) return null;
  try {
    const { data, error } = await client
      .from('auditoria_presenca_sessoes')
      .select('status')
      .eq('id', cleanSessaoId)
      .eq('loja_id', cleanLojaId)
      .maybeSingle();
    if (error || !data) return null;
    return (data.status as 'ATIVA' | 'PAUSADA' | 'CONCLUIDA') || null;
  } catch {
    return null;
  }
}

/**
 * Inicia uma nova sessão de auditoria com chave composta (loja + setor + data + hora)
 */
export async function resumeAuditReport(sessionId: string, storeId: string): Promise<DbActiveAuditSession> {
  if (!client || !isSupabaseConfigured()) throw new Error('Conecte-se para continuar a auditoria.');
  const { data, error } = await client.rpc('resume_audit_report', { p_session: sessionId, p_store: storeId });
  if (error || !data) throw new Error('Não foi possível retomar. Verifique se a auditoria já está ativa e se você possui acesso.');
  const session = data as DbActiveAuditSession;
  return { ...session, iniciada_por_nome: decryptSingleField(session.iniciada_por_nome) };
}

export async function startAuditSessionInDatabase(data: {
  lojaId: string;
  setor: string;
  tipo?: AuditSessionTipo;
  matricula: string;
  nome: string;
  selectedProductIds?: string[];
}): Promise<{ success: boolean; session?: DbActiveAuditSession; error?: string }> {
  const cleanLojaId = sanitizeIdentifier(data.lojaId, 64);
  const cleanSetor = sanitizeText(data.setor || 'GERAL', 64);
  const cleanMatricula = sanitizeIdentifier(data.matricula, 64);
  const cleanNome = sanitizeText(data.nome, 120);
  const nowMs = Date.now();
  const tipo: AuditSessionTipo = validateEnum(data.tipo, ['PRESENCA', 'INVENTARIO', 'VALIDADE'] as const, 'PRESENCA');
  const { dataAuditoria, horaAuditoria, chaveAuditoria } = buildAuditCompositeParts(cleanLojaId, cleanSetor, nowMs);
  const sessaoId = `${chaveAuditoria}__${tipo.toLowerCase()}_${Math.random().toString(36).substring(2, 6)}`;

  if (data.selectedProductIds && (!client || !isSupabaseConfigured() || !data.selectedProductIds.length)) {
    return { success: false, error: 'Seleção de produtos indisponível.' };
  }
  const newSession: DbActiveAuditSession = {
    id: sessaoId,
    loja_id: cleanLojaId,
    setor: cleanSetor,
    tipo,
    ...(data.selectedProductIds ? { produto_ids: [...new Set(data.selectedProductIds)] } : {}),
    iniciada_por_nome: cleanNome,
    iniciada_por_matricula: cleanMatricula,
    status: 'ATIVA',
    data_auditoria: dataAuditoria,
    hora_auditoria: horaAuditoria,
    chave_auditoria: chaveAuditoria,
    timestamp: nowMs,
    created_at: new Date(nowMs).toISOString(),
  };

  if (client && isSupabaseConfigured()) {
    try {
      await ensureStoreExists(cleanLojaId);
      const { error } = await client.from('auditoria_presenca_sessoes').insert({
        id: newSession.id,
        loja_id: newSession.loja_id,
        setor: newSession.setor,
        tipo: newSession.tipo,
        iniciada_por_nome: encryptSingleField(cleanNome),
        iniciada_por_matricula: newSession.iniciada_por_matricula,
        status: newSession.status,
        data_auditoria: newSession.data_auditoria,
        hora_auditoria: newSession.hora_auditoria,
        chave_auditoria: newSession.chave_auditoria,
        timestamp: newSession.timestamp,
        ...(newSession.produto_ids ? { produto_ids: newSession.produto_ids } : {}),
      });

      if (error) {
        if (data.selectedProductIds) return { success: false, error: error.message };
        console.warn('Aviso insert sessao auditoria:', error.message);
      }
    } catch (err) {
      if (data.selectedProductIds) return { success: false, error: 'Não foi possível salvar os produtos selecionados.' };
      console.warn('Erro ao salvar sessão de auditoria no Supabase:', err);
    }
  }

  if (typeof window !== 'undefined') {
    try {
      const active = await fetchActiveAuditSessions(cleanLojaId);
      const updated = [newSession, ...active.filter(s => s.id !== newSession.id)];
      localStorage.setItem(LOCAL_ACTIVE_SESSIONS_KEY, JSON.stringify(updated));
    } catch {
      // A falha de cache não invalida uma sessão já persistida no servidor.
    }
  }

  return { success: true, session: newSession };
}

/**
 * Consulta todos os bips em tempo real de uma sessão ativa
 */
export async function fetchSessionBipsFromDatabase(sessaoId: string): Promise<DbAuditBip[]> {
  const cleanSessaoId = sanitizeIdentifier(sessaoId, 128);
  if (!cleanSessaoId) return [];

  if (client && isSupabaseConfigured()) {
    try {
      const allBips: DbAuditBip[] = [];
      const pageSize = 500;
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await client
          .from('auditoria_presenca_bips')
          .select('*')
          .eq('sessao_id', cleanSessaoId)
          .order('timestamp', { ascending: false })
          .order('id', { ascending: false })
          .range(from, from + pageSize - 1);
        if (error || !data) throw error || new Error('Bips indisponíveis');
        allBips.push(...data as DbAuditBip[]);
        if (data.length < pageSize) break;
      }
      {
        const decrypted = allBips.map(b => ({
          ...b,
          codigo_barras: sanitizeBarcode(decryptSingleField(b.codigo_barras)),
          produto_nome: decryptSingleField(b.produto_nome),
          operador_nome: decryptSingleField(b.operador_nome),
        }));
        if (typeof window !== 'undefined') {
          localStorage.setItem(LOCAL_AUDIT_BIPS_KEY + cleanSessaoId, JSON.stringify(decrypted));
        }
        return decrypted;
      }
    } catch (err) {
      console.debug('Aviso ao consultar bips no banco:', err);
    }
  }

  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(LOCAL_AUDIT_BIPS_KEY + cleanSessaoId);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
  }
  return [];
}

/**
 * Grava um bip no banco Supabase em tempo real (com chave composta loja/setor/data/hora)
 */
export async function insertAuditBipInDatabase(bip: DbAuditBip): Promise<{ success: boolean; error?: string }> {
  const cleanLojaId = sanitizeIdentifier(bip.loja_id, 64);
  const cleanSessaoId = sanitizeIdentifier(bip.sessao_id, 128);
  const cleanSetor = sanitizeText(bip.setor, 64);
  const cleanEan = sanitizeBarcode(bip.codigo_barras, 32);
  const cleanProdName = sanitizeText(bip.produto_nome, 200);
  const cleanOpName = sanitizeText(bip.operador_nome, 120);
  const cleanOpMatricula = sanitizeIdentifier(bip.operador_matricula, 64);

  const { dataAuditoria, horaAuditoria, chaveAuditoria } = buildAuditCompositeParts(
    cleanLojaId,
    cleanSetor,
    bip.timestamp || Date.now()
  );
  const enrichedBip: DbAuditBip = {
    ...bip,
    id: sanitizeIdentifier(bip.id, 160),
    sessao_id: cleanSessaoId,
    loja_id: cleanLojaId,
    produto_id: sanitizeIdentifier(bip.produto_id, 64),
    codigo_barras: cleanEan,
    produto_nome: cleanProdName,
    setor: cleanSetor,
    quantidade_fisica: bip.quantidade_fisica !== undefined && bip.quantidade_fisica !== null
      ? validatePositiveInt(bip.quantidade_fisica, 0)
      : null,
    operador_matricula: cleanOpMatricula,
    operador_nome: cleanOpName,
    data_auditoria: bip.data_auditoria || dataAuditoria,
    hora_auditoria: bip.hora_auditoria || horaAuditoria,
    chave_auditoria: bip.chave_auditoria || chaveAuditoria,
  };

  if (client && isSupabaseConfigured()) {
    try {
      await ensureStoreExists(enrichedBip.loja_id);
      const { error } = await client.from('auditoria_presenca_bips').upsert({
        id: enrichedBip.id,
        sessao_id: enrichedBip.sessao_id,
        loja_id: enrichedBip.loja_id,
        produto_id: enrichedBip.produto_id,
        codigo_barras: encryptSingleField(enrichedBip.codigo_barras),
        produto_nome: encryptSingleField(enrichedBip.produto_nome),
        setor: enrichedBip.setor,
        quantidade_fisica: enrichedBip.quantidade_fisica ?? null,
        operador_matricula: enrichedBip.operador_matricula,
        operador_nome: encryptSingleField(enrichedBip.operador_nome),
        data_auditoria: enrichedBip.data_auditoria,
        hora_auditoria: enrichedBip.hora_auditoria,
        chave_auditoria: enrichedBip.chave_auditoria,
        timestamp: enrichedBip.timestamp,
      });

      if (error) {
        console.warn('Aviso upsert bip auditoria:', error.message);
      }
    } catch (err) {
      console.warn('Erro ao inserir bip de auditoria no Supabase:', err);
    }
  }

  if (typeof window !== 'undefined') {
    try {
      const key = LOCAL_AUDIT_BIPS_KEY + enrichedBip.sessao_id;
      const raw = localStorage.getItem(key);
      const currentBips: DbAuditBip[] = raw ? JSON.parse(raw) : [];
      const updated = [enrichedBip, ...currentBips.filter(b => b.id !== enrichedBip.id)];
      localStorage.setItem(key, JSON.stringify(updated));
    } catch {
      // ignore
    }
  }

  return { success: true };
}

/**
 * Finaliza a sessão no Supabase, transmite fechamento automático e arquiva o relatório na nuvem
 */
export async function finalizeAuditSessionInDatabase(data: {
  sessaoId: string;
  lojaId: string;
  setor: string;
  tipo?: AuditSessionTipo;
  iniciadaPorNome: string;
  iniciadaPorMatricula: string;
  finalizadaPorNome: string;
  finalizadaPorMatricula: string;
  totalEsperado: number;
  totalAuditado: number;
  totalDivergentes: number;
  iniciadaEm: number;
  finalizadaEm: number;
  participants?: string[];
  durationLabel?: string;
  cameraScansCount?: number;
  dataAuditoria?: string;
  horaAuditoria?: string;
  chaveAuditoria?: string;
  confirmedItems: Array<{
    productId?: string;
    name: string;
    ean: string;
    reducedCode?: string;
    supplierCode?: string;
    scannedAt: string;
    scannedBy?: string;
    physicalQuantity?: number;
    systemQuantity?: number;
  }>;
  pendingItems: Array<{
    productId?: string;
    name: string;
    ean: string;
    reducedCode?: string;
    supplierCode?: string;
    stock?: number;
    minStock?: number;
  }>;
  ruptureItems: Array<{ name: string; ean: string; stock: number; minStock: number }>;
}): Promise<{ success: boolean; error?: string }> {
  const composite = buildAuditCompositeParts(data.lojaId, data.setor, data.iniciadaEm || data.finalizadaEm);
  const dataAuditoria = data.dataAuditoria || composite.dataAuditoria;
  const horaAuditoria = data.horaAuditoria || composite.horaAuditoria;
  const chaveAuditoria = data.chaveAuditoria || composite.chaveAuditoria;
  const tipo: AuditSessionTipo = data.tipo || 'PRESENCA';

  if (client && isSupabaseConfigured()) {
    try {
      // 1. Marca status como 'CONCLUIDA' na tabela auditoria_presenca_sessoes
      await client
        .from('auditoria_presenca_sessoes')
        .update({ status: 'CONCLUIDA' })
        .eq('id', data.sessaoId)
        .eq('loja_id', data.lojaId);

      // 1.1 Notifica imediatamente via Broadcast todos os participantes conectados para fechamento automático
      if (activeAuditChannelRef && activeAuditChannelRef.lojaId === data.lojaId) {
        try {
          await activeAuditChannelRef.ready;
          await activeAuditChannelRef.channel.send({
            type: 'broadcast',
            event: 'session_closed',
            payload: {
              sessaoId: data.sessaoId,
              lojaId: data.lojaId,
              setor: data.setor,
              tipo,
              finalizadaPorNome: data.finalizadaPorNome,
            },
          });
        } catch {
          // fallback via postgres_changes UPDATE e polling
        }
      }

      // 2. Grava na tabela auditorias_finalizadas (fonte única de verdade — sem armazenamento local)
      const { error: reportError } = await client.from('auditorias_finalizadas').upsert({
        id: sanitizeIdentifier(data.sessaoId, 128),
        loja_id: sanitizeIdentifier(data.lojaId, 64),
        setor: sanitizeText(data.setor, 64),
        tipo,
        iniciada_por_nome: encryptSingleField(sanitizeText(data.iniciadaPorNome, 120)),
        iniciada_por_matricula: sanitizeIdentifier(data.iniciadaPorMatricula, 64),
        finalizada_por_nome: encryptSingleField(sanitizeText(data.finalizadaPorNome, 120)),
        finalizada_por_matricula: sanitizeIdentifier(data.finalizadaPorMatricula, 64),
        total_esperado: validatePositiveInt(data.totalEsperado, 0),
        total_auditado: validatePositiveInt(data.totalAuditado, 0),
        total_divergentes: validatePositiveInt(data.totalDivergentes, 0),
        iniciada_em: data.iniciadaEm,
        finalizada_em: data.finalizadaEm,
        data_auditoria: dataAuditoria,
        hora_auditoria: horaAuditoria,
        chave_auditoria: chaveAuditoria,
        participantes: (data.participants || []).map(p => sanitizeText(p, 120)),
        duracao_label: data.durationLabel ? sanitizeText(data.durationLabel, 64) : null,
        camera_scans_count: validatePositiveInt(data.cameraScansCount ?? data.confirmedItems.length, 0),
        status: 'CONCLUIDA',
        encerrada_por_tempo: false,
      });

      if (reportError) throw reportError;

      // 3. Grava itens individuais em auditoria_produtos com isolamento direto por loja_id + chave composta
      const cleanSessaoId = sanitizeIdentifier(data.sessaoId, 128);
      const cleanLojaId = sanitizeIdentifier(data.lojaId, 64);
      const cleanSetor = sanitizeText(data.setor, 64);
      const cleanFinNome = sanitizeText(data.finalizadaPorNome, 120);
      const cleanFinMat = sanitizeIdentifier(data.finalizadaPorMatricula, 64);

      const produtosPayload = [
        ...data.confirmedItems.map(c => {
          const cleanEan = sanitizeBarcode(c.ean, 32);
          const cleanName = sanitizeText(c.name, 200);
          const cleanPlu = c.reducedCode ? sanitizeIdentifier(c.reducedCode, 32) : '';
          const qtdSistema = validatePositiveInt(c.systemQuantity ?? 0, 0);
          const qtdFisica = tipo === 'INVENTARIO' ? validatePositiveInt(c.physicalQuantity ?? 0, 0) : null;
          const divergencia = tipo === 'INVENTARIO' && qtdFisica !== null ? qtdFisica - qtdSistema : null;
          return {
            id: c.productId ? `${cleanSessaoId}:scope:${c.productId}` : `${chaveAuditoria}_${cleanEan}`,
            sessao_id: cleanSessaoId,
            loja_id: cleanLojaId,
            produto_id: c.productId || cleanEan,
            codigo_barras: encryptSingleField(cleanEan),
            plu: cleanPlu ? encryptSingleField(cleanPlu) : null,
            nome: encryptSingleField(cleanName),
            setor: cleanSetor,
            quantidade_sistema: qtdSistema,
            quantidade_fisica: qtdFisica,
            divergencia,
            status_presenca: 'CONFIRMADO',
            operador_nome: encryptSingleField(sanitizeText(c.scannedBy || cleanFinNome, 120)),
            operador_matricula: cleanFinMat,
            data_auditoria: dataAuditoria,
            hora_auditoria: horaAuditoria,
            chave_auditoria: chaveAuditoria,
            auditado_em: data.finalizadaEm,
          };
        }),
        ...data.pendingItems.map(p => {
          const cleanEan = sanitizeBarcode(p.ean, 32);
          const cleanName = sanitizeText(p.name, 200);
          const cleanPlu = p.reducedCode ? sanitizeIdentifier(p.reducedCode, 32) : '';
          const qtdSistema = validatePositiveInt(p.stock ?? 0, 0);
          const qtdFisica = tipo === 'INVENTARIO' ? 0 : null;
          const divergencia = tipo === 'INVENTARIO' ? -qtdSistema : null;
          return {
            id: p.productId ? `${cleanSessaoId}:scope:${p.productId}` : `${chaveAuditoria}_${cleanEan}`,
            sessao_id: cleanSessaoId,
            loja_id: cleanLojaId,
            produto_id: p.productId || cleanEan,
            codigo_barras: encryptSingleField(cleanEan),
            plu: cleanPlu ? encryptSingleField(cleanPlu) : null,
            nome: encryptSingleField(cleanName),
            setor: cleanSetor,
            quantidade_sistema: qtdSistema,
            quantidade_fisica: qtdFisica,
            divergencia,
            status_presenca: 'AUSENTE',
            operador_nome: null,
            operador_matricula: null,
            data_auditoria: dataAuditoria,
            hora_auditoria: horaAuditoria,
            chave_auditoria: chaveAuditoria,
            auditado_em: data.finalizadaEm,
          };
        }),
      ];

      if (produtosPayload.length > 0) {
        const { error: itemsError } = await client.from('auditoria_produtos').upsert(produtosPayload);
        if (itemsError) throw itemsError;
        const { error: cleanupError } = await client.from('auditoria_produtos').delete()
          .eq('sessao_id', cleanSessaoId).eq('loja_id', cleanLojaId)
          .neq('chave_auditoria', chaveAuditoria);
        if (cleanupError) throw cleanupError;
      }
    } catch (err) {
      console.warn('Erro ao finalizar auditoria no Supabase:', err);
    }
  }

  // Persistência local do relatório de auditoria (banco local)
  const localAuditReport: AuditItem = {
    id: data.sessaoId,
    lojaId: data.lojaId,
    title: `${tipo === 'INVENTARIO' ? 'Inventário Cego' : 'Auditoria de Presença'} - ${data.setor}`,
    date: new Date(data.iniciadaEm || Date.now()).toLocaleDateString('pt-BR'),
    dataAuditoria,
    horaAuditoria,
    chaveAuditoria,
    itemsCount: data.totalAuditado,
    status: data.totalDivergentes === 0 ? 'Concluída' : 'Pendente',
    auditor: data.finalizadaPorNome,
    department: data.setor,
    discrepanciesCount: data.totalDivergentes,
    type: tipo,
    totalItems: data.totalEsperado,
    confirmedItems: data.totalAuditado,
    pendingItems: data.totalDivergentes,
    presenceRate: data.totalEsperado > 0 ? `${Math.round((data.totalAuditado / data.totalEsperado) * 100)}%` : '0%',
    startedBy: data.iniciadaPorNome,
    participants: data.participants,
    startedAtMs: data.iniciadaEm,
    finishedAtMs: data.finalizadaEm,
    durationLabel: data.durationLabel,
    cameraScansCount: data.cameraScansCount,
    confirmedList: data.confirmedItems.map(c => ({
      name: c.name,
      ean: c.ean,
      reducedCode: c.reducedCode,
      scannedAt: c.scannedAt,
      scannedBy: c.scannedBy || data.finalizadaPorNome,
      scanMethod: 'camera' as const,
      physicalQuantity: c.physicalQuantity,
      systemQuantity: c.systemQuantity,
      divergence: c.physicalQuantity !== undefined && c.systemQuantity !== undefined ? c.physicalQuantity - c.systemQuantity : undefined,
    })),
    pendingList: data.pendingItems.map(p => ({
      name: p.name,
      ean: p.ean,
      reducedCode: p.reducedCode,
      stock: p.stock,
      systemQuantity: p.stock,
      physicalQuantity: 0,
      divergence: p.stock !== undefined ? -p.stock : undefined,
    })),
    ruptureList: data.ruptureItems,
  };

  if (typeof window !== 'undefined') {
    try {
      const rawAudits = localStorage.getItem('superpwa_audits_v1');
      const auditsList: AuditItem[] = rawAudits ? JSON.parse(rawAudits) : [];
      const updatedList = [localAuditReport, ...auditsList.filter(a => a.id !== data.sessaoId)];
      localStorage.setItem('superpwa_audits_v1', JSON.stringify(updatedList));
    } catch (e) {
      console.warn('Erro ao salvar auditoria no banco local:', e);
    }
  }

  // Remove caches temporários da sessão encerrada
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(LOCAL_ACTIVE_SESSIONS_KEY);
      if (raw) {
        const active: DbActiveAuditSession[] = JSON.parse(raw);
        localStorage.setItem(LOCAL_ACTIVE_SESSIONS_KEY, JSON.stringify(active.filter(s => s.id !== data.sessaoId)));
      }
      localStorage.removeItem(LOCAL_AUDIT_BIPS_KEY + data.sessaoId);
    } catch {
      // ignore
    }
  }

  return { success: true };
}

/**
 * Carrega relatórios de auditoria diretamente do Supabase (sem armazenamento local),
 * com isolamento por loja, ordenação cronológica e restrição de setor para não-gerentes.
 */
export async function fetchAuditReportsFromDatabase(
  lojaId: string,
  options: { isManager: boolean; userSector?: string; auditId?: string; signal?: AbortSignal }
): Promise<AuditItem[] | null> {
  const auditId = options.auditId;
  if (auditId && sanitizeIdentifier(auditId, 128) !== auditId) return null;
  const cleanLojaId = sanitizeIdentifier(lojaId, 64);
  if (!client || !isSupabaseConfigured() || !cleanLojaId) {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem('superpwa_audits_v1');
        if (raw) {
          let list: AuditItem[] = JSON.parse(raw);
          if (Array.isArray(list)) {
            if (cleanLojaId) {
              list = list.filter(a => a.lojaId === cleanLojaId);
            }
            if (
              !options.isManager &&
              options.userSector &&
              options.userSector.toUpperCase() !== 'TODOS' &&
              options.userSector.toUpperCase() !== 'GERAL'
            ) {
              list = list.filter(a => (a.department || '').toUpperCase() === options.userSector!.toUpperCase());
            }
            return auditId ? list.filter(a => a.id === auditId) : list;
          }
        }
      } catch (e) {
        console.warn('Erro ao ler auditorias do banco local:', e);
      }
    }
    return [];
  }

  try {
    // Projeção explícita: somente as colunas realmente consumidas.
    let query = client
      .from('auditorias_finalizadas')
      .select('id, loja_id, setor, tipo, data_auditoria, hora_auditoria, iniciada_em, finalizada_em, chave_auditoria, total_esperado, total_auditado, total_divergentes, iniciada_por_nome, iniciada_por_matricula, finalizada_por_nome, finalizada_por_matricula, participantes, duracao_label, camera_scans_count, encerrada_por_tempo')
      .eq('loja_id', cleanLojaId)
      .order('data_auditoria', { ascending: false })
      .order('hora_auditoria', { ascending: false })
      .order('finalizada_em', { ascending: false })
      .order('id', { ascending: false })
      .limit(auditId ? 1 : 100);
    if (auditId) query = query.eq('id', auditId);
    if (options.signal) query = query.abortSignal(options.signal);

    const sectorFilter = sanitizeText(options.userSector || '', 64);
    if (
      !options.isManager &&
      sectorFilter &&
      sectorFilter.toUpperCase() !== 'TODOS' &&
      sectorFilter.toUpperCase() !== 'GERAL'
    ) {
      query = query.ilike('setor', sectorFilter);
    }

    const { data: rows, error } = await query;
    if (error || !rows) {
      console.warn('[Relatórios] Erro ao buscar auditorias finalizadas:', error?.message);
      return null;
    }

    if (rows.length === 0) return [];

    const prodsBySession = new Map<string, Array<Record<string, unknown>>>();
    const detailIds = rows.filter(row => auditId || row.total_esperado == null ||
      row.total_auditado == null || row.total_divergentes == null).map(row => String(row.id));
    if (detailIds.length) {
      const pageSize = 500;
      let cursor: string | undefined;
      for (;;) {
        options.signal?.throwIfAborted();
        let details = client.from('auditoria_produtos')
          .select('id, sessao_id, produto_id, status_presenca, nome, codigo_barras, plu, auditado_em, operador_nome, quantidade_fisica, quantidade_sistema, divergencia')
          .eq('loja_id', cleanLojaId).in('sessao_id', detailIds)
          .order('id', { ascending: true }).limit(pageSize);
        if (cursor !== undefined) details = details.gt('id', cursor);
        if (options.signal) details = details.abortSignal(options.signal);
        const { data: page, error: detailsError } = await details;
        if (detailsError || !page) return null;
        for (const product of page) {
          const id = String(product.sessao_id);
          const items = prodsBySession.get(id);
          if (items) items.push(product);
          else prodsBySession.set(id, [product]);
        }
        if (page.length < pageSize) break;
        cursor = String(page[page.length - 1].id);
      }
    }

    return rows.map((row: Record<string, unknown>) => {
      const sid = String(row.id);
      const setor = sanitizeText(row.setor || 'GERAL', 64);
      const tipo = ((row.tipo as string) || 'PRESENCA') as 'PRESENCA' | 'INVENTARIO' | 'VALIDADE';
      const items = prodsBySession.get(sid) || [];

      const confirmedList = items
        .filter(it => String(it.status_presenca) === 'CONFIRMADO')
        .map(it => ({
          productId: String(it.produto_id || ''),
          name: decryptSingleField(String(it.nome || '')),
          ean: sanitizeBarcode(decryptSingleField(String(it.codigo_barras || ''))),
          reducedCode: it.plu ? decryptSingleField(String(it.plu)) : undefined,
          scannedAt: it.auditado_em
            ? new Date(Number(it.auditado_em)).toLocaleTimeString('pt-BR')
            : String(row.hora_auditoria || ''),
          scannedBy: it.operador_nome ? decryptSingleField(String(it.operador_nome)) : undefined,
          scanMethod: 'camera' as const,
          physicalQuantity: it.quantidade_fisica !== null && it.quantidade_fisica !== undefined ? Number(it.quantidade_fisica) : undefined,
          systemQuantity: it.quantidade_sistema !== null && it.quantidade_sistema !== undefined ? Number(it.quantidade_sistema) : undefined,
          divergence: it.divergencia !== null && it.divergencia !== undefined ? Number(it.divergencia) : undefined,
        }));

      const pendingList = items
        .filter(it => String(it.status_presenca) !== 'CONFIRMADO')
        .map(it => ({
          productId: String(it.produto_id || ''),
          name: decryptSingleField(String(it.nome || '')),
          ean: sanitizeBarcode(decryptSingleField(String(it.codigo_barras || ''))),
          reducedCode: it.plu ? decryptSingleField(String(it.plu)) : undefined,
          stock: it.quantidade_sistema !== null && it.quantidade_sistema !== undefined ? Number(it.quantidade_sistema) : undefined,
          systemQuantity: it.quantidade_sistema !== null && it.quantidade_sistema !== undefined ? Number(it.quantidade_sistema) : undefined,
          physicalQuantity: it.quantidade_fisica !== null && it.quantidade_fisica !== undefined ? Number(it.quantidade_fisica) : undefined,
          divergence: it.divergencia !== null && it.divergencia !== undefined ? Number(it.divergencia) : undefined,
        }));

      const totalEsperado = Number(row.total_esperado ?? (confirmedList.length + pendingList.length));
      const totalAuditado = Number(row.total_auditado ?? confirmedList.length);
      const totalDivergentes = Number(row.total_divergentes ?? pendingList.length);
      const rate = totalEsperado > 0 ? `${Math.round((totalAuditado / totalEsperado) * 100)}%` : '0%';
      const startedMs = Number(row.iniciada_em) || Date.now();
      const finishedMs = Number(row.finalizada_em) || startedMs;
      const dataAuditoria = row.data_auditoria ? String(row.data_auditoria) : new Date(startedMs).toISOString().slice(0, 10);
      const horaAuditoria = row.hora_auditoria ? String(row.hora_auditoria) : new Date(startedMs).toTimeString().slice(0, 8);

      const titlePrefix = tipo === 'INVENTARIO' ? 'Inventário Cego' : 'Auditoria de Presença';
      const decFinalizadaPor = decryptSingleField(String(row.finalizada_por_nome || 'Operador'));
      const decIniciadaPor = decryptSingleField(String(row.iniciada_por_nome || ''));

      return {
        id: sid,
        lojaId: String(row.loja_id),
        title: `${titlePrefix} - ${setor}`,
        date: `${dataAuditoria} ${horaAuditoria}`,
        dataAuditoria,
        horaAuditoria,
        chaveAuditoria: row.chave_auditoria ? String(row.chave_auditoria) : sid,
        itemsCount: totalAuditado,
        status: 'Concluída',
        auditor: row.finalizada_por_matricula
          ? `${decFinalizadaPor} (${row.finalizada_por_matricula})`
          : decFinalizadaPor,
        department: setor,
        type: tipo,
        totalItems: totalEsperado,
        confirmedItems: totalAuditado,
        pendingItems: totalDivergentes,
        presenceRate: rate,
        startedByRegistration: String(row.iniciada_por_matricula || ''),
        closedByTimeout: row.encerrada_por_tempo === true,
        startedBy: row.iniciada_por_matricula
          ? `${decIniciadaPor} (${row.iniciada_por_matricula})`
          : decIniciadaPor,
        participants: Array.isArray(row.participantes) ? (row.participantes as string[]) : [],
        startedAtMs: startedMs,
        finishedAtMs: finishedMs,
        durationLabel: row.duracao_label ? String(row.duracao_label) : undefined,
        cameraScansCount: Number(row.camera_scans_count ?? totalAuditado),
        manualScansCount: 0,
        ...(detailIds.includes(sid) ? { confirmedList, pendingList } : {}),
      } satisfies AuditItem;
    });
  } catch (err) {
    console.warn('[Relatórios] Falha ao carregar relatórios da nuvem:', err);
    return null;
  }
}

/**
 * Atualiza item bipado pós-auditoria no relatório (somente via câmera) diretamente no banco
 */
export async function confirmMissingAuditProductInDatabase(data: {
  sessaoId: string;
  lojaId: string;
  ean: string;
  productId?: string;
  operadorNome: string;
  operadorMatricula: string;
  newConfirmedCount: number;
  newPendingCount: number;
  newCameraScansCount: number;
}): Promise<void> {
  const cleanLojaId = sanitizeIdentifier(data.lojaId, 64);
  const cleanSessaoId = sanitizeIdentifier(data.sessaoId, 128);
  const cleanEan = sanitizeBarcode(data.ean, 32);
  if (!client || !isSupabaseConfigured() || !cleanLojaId || !cleanSessaoId || !cleanEan) return;
  try {
    await client
      .from('auditoria_produtos')
      .update({
        status_presenca: 'CONFIRMADO',
        operador_nome: encryptSingleField(sanitizeText(data.operadorNome, 120)),
        operador_matricula: sanitizeIdentifier(data.operadorMatricula, 64),
        auditado_em: Date.now(),
      })
      .eq('sessao_id', cleanSessaoId)
      .eq('loja_id', cleanLojaId)
      .eq('produto_id', data.productId || cleanEan);

    await client
      .from('auditorias_finalizadas')
      .update({
        total_auditado: validatePositiveInt(data.newConfirmedCount, 0),
        total_divergentes: validatePositiveInt(data.newPendingCount, 0),
        camera_scans_count: validatePositiveInt(data.newCameraScansCount, 0),
      })
      .eq('id', cleanSessaoId)
      .eq('loja_id', cleanLojaId);
  } catch (err) {
    console.warn('[Relatórios] Erro ao atualizar bip pós-auditoria:', err);
  }
}

let activeAuditChannelRef: { lojaId: string; channel: ReturnType<NonNullable<typeof client>['channel']>; ready: Promise<void> } | null = null;

/**
 * Notifica via Broadcast que um operador entrou em uma sessão de auditoria ativa
 */
export async function notifySessionJoinRealtime(data: {
  lojaId: string;
  sessaoId: string;
  nome: string;
  matricula: string;
}): Promise<boolean> {
  if (!client || !isSupabaseConfigured()) return false;
  try {
    if (activeAuditChannelRef && activeAuditChannelRef.lojaId === data.lojaId) {
      await activeAuditChannelRef.ready;
      const res = await activeAuditChannelRef.channel.send({
        type: 'broadcast',
        event: 'session_user_joined',
        payload: data,
      });
      return res === 'ok';
    }
    return false;
  } catch (err) {
    console.warn('Aviso ao notificar entrada na sessão:', err);
    return false;
  }
}

/**
 * Assina as alterações em tempo real de auditoria (isolada por loja_id)
 */
export function subscribeToAuditRealtime(
  lojaId: string,
  onEvent: () => void,
  onNewBip?: (bip: DbAuditBip) => void,
  operatorPresence?: { matricula: string; nome: string },
  onUserOffline?: (userName: string) => void,
  onUserJoinedSession?: (userName: string, sessaoId: string, matricula?: string) => void,
  onSessionClosed?: (sessaoId: string, closedByName?: string, tipo?: string) => void
): () => void {
  const cleanLojaId = sanitizeIdentifier(lojaId, 64);
  if (!client || !isSupabaseConfigured() || !cleanLojaId) return () => {};

  try {
    const channelName = `realtime_auditoria_${cleanLojaId}`;
    const channel = client.channel(channelName, {
      config: {
        broadcast: { self: false },
        ...(operatorPresence ? { presence: { key: sanitizeIdentifier(operatorPresence.matricula, 64) } } : {}),
      },
    });

    let resolveReady: () => void = () => {};
    const ready = new Promise<void>((res) => {
      resolveReady = res;
    });
    activeAuditChannelRef = { lojaId: cleanLojaId, channel, ready };

    channel
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'auditoria_presenca_sessoes', filter: `loja_id=eq.${cleanLojaId}` },
        (payload) => {
          const row = payload.new as Record<string, unknown> | undefined;
          if (payload.eventType === 'UPDATE' && row && row.status === 'CONCLUIDA' && onSessionClosed) {
            onSessionClosed(
              String(row.id || ''),
              row.iniciada_por_nome ? decryptSingleField(String(row.iniciada_por_nome)) : undefined,
              row.tipo ? String(row.tipo) : undefined
            );
          }
          onEvent();
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'auditoria_presenca_bips', filter: `loja_id=eq.${cleanLojaId}` },
        (payload) => {
          if (payload.new && onNewBip) {
            const rawBip = payload.new as DbAuditBip;
            onNewBip({
              ...rawBip,
              codigo_barras: sanitizeBarcode(decryptSingleField(rawBip.codigo_barras)),
              produto_nome: decryptSingleField(rawBip.produto_nome),
              operador_nome: decryptSingleField(rawBip.operador_nome),
            });
          }
          onEvent();
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'auditoria_presenca_bips', filter: `loja_id=eq.${cleanLojaId}` },
        () => {
          onEvent();
        }
      )
      .on('broadcast', { event: 'session_user_joined' }, ({ payload }) => {
        if (payload && onUserJoinedSession) {
          const p = payload as { nome?: string; sessaoId?: string; matricula?: string };
          if (p.nome && p.sessaoId) {
            onUserJoinedSession(p.nome, p.sessaoId, p.matricula);
          }
        }
      })
      .on('broadcast', { event: 'session_closed' }, ({ payload }) => {
        if (payload && onSessionClosed) {
          const p = payload as { sessaoId?: string; finalizadaPorNome?: string; tipo?: string };
          if (p.sessaoId) {
            onSessionClosed(p.sessaoId, p.finalizadaPorNome, p.tipo);
          }
        }
      });

    if (operatorPresence && onUserOffline) {
      channel.on('presence', { event: 'leave' }, ({ leftPresences }) => {
        if (Array.isArray(leftPresences)) {
          leftPresences.forEach((p: Record<string, unknown>) => {
            const userName = String(p.nome || p.user || p.matricula || '');
            const userMatricula = String(p.matricula || '');
            if (userName && userMatricula !== operatorPresence.matricula) {
              onUserOffline(userName);
            }
          });
        }
      });
    }

    channel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        resolveReady();
        if (operatorPresence) {
          try {
            await channel.track({
              matricula: operatorPresence.matricula,
              nome: operatorPresence.nome,
              online_at: Date.now(),
            });
          } catch (e) {
            console.warn('[Presence] Erro ao registrar presença:', e);
          }
        }
      }
    });

    return () => {
      if (activeAuditChannelRef?.channel === channel) {
        activeAuditChannelRef = null;
      }
      client?.removeChannel(channel);
    };
  } catch (err) {
    console.warn('Aviso ao registrar canal realtime de auditoria:', err);
    return () => {};
  }
}

// ============================================================================
// 12. SISTEMA DE CHAT OPERACIONAL (GRUPO DA LOJA E CANAL DIRETO COM LÍDERES)
// ============================================================================

export const LOCAL_STORAGE_CHAT_KEY = 'superpwa_chat_messages_v1';

export function clearObsoleteChatCache(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(LOCAL_STORAGE_CHAT_KEY);
  } catch {
    // ignore
  }
}

export function getStoredChatMessages(lojaId?: string): ChatMessage[] {
  if (typeof window === 'undefined') return [];
  if (isSupabaseConfigured()) {
    clearObsoleteChatCache();
    return [];
  }
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_CHAT_KEY);
    if (!raw) return [];
    const list: ChatMessage[] = JSON.parse(raw);
    if (lojaId) {
      return list.filter(m => m.loja_id === lojaId);
    }
    return list;
  } catch (e) {
    console.warn('[Chat] Erro ao ler mensagens locais:', e);
    return [];
  }
}

export function saveStoredChatMessage(message: ChatMessage): void {
  if (typeof window === 'undefined' || isSupabaseConfigured()) return;
  try {
    const current = getStoredChatMessages();
    const exists = current.some(m => m.id === message.id);
    if (!exists) {
      const updated = [...current, message];
      localStorage.setItem(LOCAL_STORAGE_CHAT_KEY, JSON.stringify(updated));
    }
  } catch (e) {
    console.warn('[Chat] Erro ao salvar mensagem local:', e);
  }
}

/**
 * Consulta mensagens de chat diretamente no banco de dados (fonte única de verdade).
 * Retorna `null` somente em caso de falha de rede/consulta; quando retorna `[]`,
 * significa que o banco está vazio e a interface deve refletir isso imediatamente.
 */
export async function fetchChatMessagesFromSupabase(lojaId: string): Promise<ChatMessage[] | null> {
  const cleanLojaId = sanitizeIdentifier(lojaId, 64);
  if (!client || !isSupabaseConfigured()) {
    return getStoredChatMessages(cleanLojaId);
  }

  // Elimina qualquer cache local obsoleto para evitar ressuscitar mensagens excluídas
  clearObsoleteChatCache();

  try {
    const { data, error } = await client
      .from('chat_mensagens')
      .select('*')
      .eq('loja_id', cleanLojaId)
      .order('timestamp', { ascending: true })
      .limit(200);

    if (error) {
      console.warn('[Chat] Erro na consulta do Supabase:', error.message);
      return null;
    }

    const mapped: ChatMessage[] = (data || []).map(row => mapChatRow(row as Record<string, unknown>));
    return mapped;
  } catch (err) {
    console.warn('[Chat] Erro ao carregar mensagens:', err);
    return null;
  }
}

/**
 * Nome ESTÁVEL do canal Realtime do chat da loja.
 */
export const getChatChannelName = (lojaId: string): string => `realtime_chat_${sanitizeIdentifier(lojaId, 64)}`;

/**
 * Converte uma linha da tabela `chat_mensagens` no modelo da aplicação (descriptografando em RAM).
 */
function mapChatRow(row: Record<string, unknown>): ChatMessage {
  return {
    id: sanitizeIdentifier(row.id, 80),
    loja_id: sanitizeIdentifier(row.loja_id, 64),
    canal_tipo: validateEnum(row.canal_tipo, ['grupo', 'direto_lider'] as const, 'grupo'),
    destinatario_id: row.destinatario_id ? sanitizeIdentifier(row.destinatario_id, 64) : undefined,
    destinatario_nome: row.destinatario_nome ? decryptSingleField(String(row.destinatario_nome)) : undefined,
    remetente_matricula: sanitizeIdentifier(row.remetente_matricula, 64),
    remetente_nome: decryptSingleField(String(row.remetente_nome || '')),
    remetente_cargo: row.remetente_cargo ? sanitizeText(row.remetente_cargo, 80) : undefined,
    is_anonimo: Boolean(row.is_anonimo),
    conteudo: decryptSingleField(String(row.conteudo || '')),
    timestamp: Number(row.timestamp) || Date.now(),
    created_at: row.created_at ? String(row.created_at) : undefined,
  };
}

/**
 * Registro de canais de chat abertos, indexado pelo nome estável do canal.
 * Mantém UM único canal por loja para que todos os dispositivos (enviar e
 * receber) compartilhem o mesmo endereço.
 */
interface ChatChannelEntry {
  channel: RealtimeChannel;
  listeners: Set<(msg: ChatMessage) => void>;
  deleteListeners: Set<(deletedId: string) => void>;
  ready: Promise<void>;
}

const chatChannelRegistry = new Map<string, ChatChannelEntry>();

function getOrCreateChatChannel(lojaId: string): ChatChannelEntry {
  const cleanLojaId = sanitizeIdentifier(lojaId, 64);
  const name = getChatChannelName(cleanLojaId);
  const existing = chatChannelRegistry.get(name);
  if (existing) return existing;

  const channel = client!.channel(name, {
    config: { broadcast: { self: false } },
  });
  const listeners = new Set<(msg: ChatMessage) => void>();
  const deleteListeners = new Set<(deletedId: string) => void>();

  // Canal 1: BROADCAST — entrega instantânea e NÃO depende da tabela estar
  // publicada em `supabase_realtime`. É o caminho que garante latência baixa.
  channel.on('broadcast', { event: 'new_message' }, (payload: { payload?: unknown }) => {
    if (!payload?.payload) return;
    try {
      const msg = mapChatRow(payload.payload as Record<string, unknown>);
      if (!msg?.id) return;
      saveStoredChatMessage(msg);
      listeners.forEach((listener) => listener(msg));
    } catch (err) {
      console.warn('[Chat] Erro ao processar broadcast recebido:', err);
    }
  });

  channel.on('broadcast', { event: 'delete_message' }, (payload: { payload?: unknown }) => {
    const data = payload?.payload as { id?: string } | undefined;
    if (!data?.id) return;
    deleteListeners.forEach((listener) => listener(String(data.id)));
  });

  // Canal 2: POSTGRES CHANGES — entrega INSERT, UPDATE e DELETE via tabela
  channel.on(
    'postgres_changes',
    {
      event: 'INSERT',
      schema: 'public',
      table: 'chat_mensagens',
      filter: `loja_id=eq.${cleanLojaId}`,
    },
    (payload) => {
      if (!payload.new) return;
      const msg = mapChatRow(payload.new as Record<string, unknown>);
      saveStoredChatMessage(msg);
      listeners.forEach((listener) => listener(msg));
    }
  );

  channel.on(
    'postgres_changes',
    {
      event: 'UPDATE',
      schema: 'public',
      table: 'chat_mensagens',
      filter: `loja_id=eq.${cleanLojaId}`,
    },
    (payload) => {
      if (!payload.new) return;
      const msg = mapChatRow(payload.new as Record<string, unknown>);
      listeners.forEach((listener) => listener(msg));
    }
  );

  channel.on(
    'postgres_changes',
    {
      event: 'DELETE',
      schema: 'public',
      table: 'chat_mensagens',
      filter: `loja_id=eq.${cleanLojaId}`,
    },
    (payload) => {
      const oldRow = payload.old as Record<string, unknown> | undefined;
      const deletedId = oldRow?.id ? String(oldRow.id) : '';
      if (!deletedId) return;
      deleteListeners.forEach((listener) => listener(deletedId));
    }
  );

  const ready = new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    // Rede lenta ou canal travado não pode bloquear o envio de mensagens.
    const timer = setTimeout(finish, 3000);
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        finish();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        console.warn(`[Chat] Canal realtime com erro (${status}). O envio continua via broadcast.`);
        finish();
      }
    });
  });

  const entry: ChatChannelEntry = { channel, listeners, deleteListeners, ready };
  chatChannelRegistry.set(name, entry);
  return entry;
}

/**
 * Envia a mensagem via BROADCAST para entrega instantânea aos demais
 * dispositivos da loja. Não depende da publicação `supabase_realtime`.
 */
export async function broadcastChatMessage(msg: ChatMessage): Promise<boolean> {
  if (!client || !isSupabaseConfigured()) return false;
  try {
    const entry = getOrCreateChatChannel(msg.loja_id);
    await entry.ready;
    const res = await entry.channel.send({
      type: 'broadcast',
      event: 'new_message',
      payload: msg,
    });
    return res === 'ok';
  } catch (err) {
    console.warn('[Chat] Falha no broadcast da mensagem:', err);
    return false;
  }
}

/**
 * Envia mensagem para o canal do chat (grupo da loja ou direto com líderes)
 */
export async function sendChatMessageToSupabase(
  msg: Omit<ChatMessage, 'id' | 'timestamp' | 'created_at'>
): Promise<{ success: boolean; data?: ChatMessage; error?: string }> {
  const cleanLojaId = sanitizeIdentifier(msg.loja_id, 64);
  const cleanConteudo = sanitizeText(msg.conteudo, 1000);
  if (!cleanConteudo) {
    return { success: false, error: 'Mensagem vazia ou inválida.' };
  }

  const newMsg: ChatMessage = {
    id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    loja_id: cleanLojaId,
    canal_tipo: validateEnum(msg.canal_tipo, ['grupo', 'direto_lider'] as const, 'grupo'),
    destinatario_id: msg.destinatario_id ? sanitizeIdentifier(msg.destinatario_id, 64) : undefined,
    destinatario_nome: msg.destinatario_nome ? sanitizeText(msg.destinatario_nome, 120) : undefined,
    remetente_matricula: sanitizeIdentifier(msg.remetente_matricula, 64),
    remetente_nome: sanitizeText(msg.remetente_nome, 120),
    remetente_cargo: msg.remetente_cargo ? sanitizeText(msg.remetente_cargo, 80) : undefined,
    is_anonimo: Boolean(msg.is_anonimo),
    conteudo: cleanConteudo,
    timestamp: Date.now(),
    created_at: new Date().toISOString(),
  };

  // Salva no armazenamento local imediatamente
  saveStoredChatMessage(newMsg);

  if (!client || !isSupabaseConfigured()) {
    return { success: true, data: newMsg };
  }

  try {
    // Garante que a loja exista antes do INSERT para evitar falha de FK.
    await ensureStoreExists(newMsg.loja_id);

    const encryptedPayload: ChatMessage = {
      ...newMsg,
      destinatario_nome: newMsg.destinatario_nome ? encryptSingleField(newMsg.destinatario_nome) : undefined,
      remetente_nome: encryptSingleField(newMsg.remetente_nome),
      conteudo: encryptSingleField(newMsg.conteudo),
    };

    const { error } = await client.from('chat_mensagens').insert({
      id: encryptedPayload.id,
      loja_id: encryptedPayload.loja_id,
      canal_tipo: encryptedPayload.canal_tipo,
      destinatario_id: encryptedPayload.destinatario_id || null,
      destinatario_nome: encryptedPayload.destinatario_nome || null,
      remetente_matricula: encryptedPayload.remetente_matricula,
      remetente_nome: encryptedPayload.remetente_nome,
      remetente_cargo: encryptedPayload.remetente_cargo || null,
      is_anonimo: encryptedPayload.is_anonimo,
      conteudo: encryptedPayload.conteudo,
      timestamp: encryptedPayload.timestamp,
    });

    if (error) {
      console.warn('[Chat] insert falhou:', error.message);
      return { success: false, error: error.message };
    }

    // Broadcast instantâneo criptografado para os demais dispositivos da loja.
    await broadcastChatMessage(encryptedPayload);

    return { success: true, data: newMsg };
  } catch (err: unknown) {
    const msgErr = err instanceof Error ? err.message : String(err);
    console.error('[Chat] Erro no envio:', msgErr);
    return { success: false, error: msgErr };
  }
}

/**
 * Assina o canal de chat da loja em tempo real.
 *
 * Retorna uma função de cancelamento. O canal físico só é destruído quando
 * não restam mais escutantes, evitando que abrir/fechar o modal derrube a
 * conexão dos demais dispositivos.
 */
export function subscribeToChatRealtime(
  lojaId: string,
  onNewMessage: (msg: ChatMessage) => void,
  onDeleteMessage?: (deletedId: string) => void
): () => void {
  if (!client || !isSupabaseConfigured()) return () => {};
  const supabaseClient = client;

  try {
    const entry = getOrCreateChatChannel(lojaId);
    entry.listeners.add(onNewMessage);
    if (onDeleteMessage) {
      entry.deleteListeners.add(onDeleteMessage);
    }

    return () => {
      entry.listeners.delete(onNewMessage);
      if (onDeleteMessage) {
        entry.deleteListeners.delete(onDeleteMessage);
      }
      if (entry.listeners.size === 0 && entry.deleteListeners.size === 0) {
        try {
          supabaseClient.removeChannel(entry.channel);
        } catch {
          // ignore
        }
        chatChannelRegistry.delete(getChatChannelName(lojaId));
      }
    };
  } catch (err) {
    console.warn('[Chat] Falha ao registrar realtime:', err);
    return () => {};
  }
}

// ============================================================================
// 13. REGISTRO DE AVARIAS NO ESTOQUE (PERDAS, QUEBRAS E TROCAS)
// ============================================================================

export const LOCAL_STORAGE_AVARIAS_KEY = 'superpwa_avarias_estoque_v1';

/**
 * Lê as avarias salvas localmente no dispositivo.
 */
export function getStoredAvarias(lojaId?: string): AvariaItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_AVARIAS_KEY);
    if (!raw) return [];
    const list: AvariaItem[] = JSON.parse(raw);
    if (lojaId) return list.filter(a => a.loja_id === lojaId);
    return list;
  } catch (e) {
    console.warn('[Avaria] Erro ao ler avarias locais:', e);
    return [];
  }
}

/**
 * Salva/atualiza uma avaria no armazenamento local.
 */
export function saveStoredAvaria(avaria: AvariaItem): void {
  if (typeof window === 'undefined') return;
  try {
    const current = getStoredAvarias();
    const exists = current.some(a => a.id === avaria.id);
    const updated = exists
      ? current.map(a => (a.id === avaria.id ? avaria : a))
      : [avaria, ...current];
    localStorage.setItem(LOCAL_STORAGE_AVARIAS_KEY, JSON.stringify(updated));
  } catch (e) {
    console.warn('[Avaria] Erro ao salvar avaria local:', e);
  }
}

/**
 * Verifica se a tabela `avarias_estoque` existe no projeto Supabase.
 * O app funciona em modo local quando ela ainda não foi criada.
 */
let avariasTableAvailable: boolean | null = null;
export async function isAvariaTableAvailable(): Promise<boolean> {
  if (!client || !isSupabaseConfigured()) return false;
  if (avariasTableAvailable !== null) return avariasTableAvailable;
  try {
    const { error } = await client.from('avarias_estoque').select('id').limit(1);
    avariasTableAvailable = !error;
  } catch {
    avariasTableAvailable = false;
  }
  return avariasTableAvailable;
}

/**
 * Registra uma avaria: grava localmente (garantido) e sincroniza com a nuvem.
 *
 * `synced` indica se a gravação chegou ao banco. Quando a tabela ainda não
 * existe, o registro é preservado no dispositivo e pode ser sincronizado
 * depois que a migração for aplicada.
 */
export async function saveAvariaInDatabase(
  avariaData: Omit<AvariaItem, 'id' | 'registrado_em' | 'timestamp'>
): Promise<{ success: boolean; data?: AvariaItem; synced: boolean; error?: string }> {
  const nowMs = Date.now();
  const cleanBarcode = sanitizeBarcode(avariaData.codigo_barras, 32);
  const cleanProdName = sanitizeText(avariaData.produto_nome, 200);
  const cleanQty = validatePositiveInt(avariaData.quantidade, 1);

  if (!cleanBarcode || !cleanProdName || cleanQty <= 0) {
    return { success: false, synced: false, error: 'Dados da avaria inválidos.' };
  }

  const avaria: AvariaItem = {
    id: `av_${nowMs}_${Math.random().toString(36).substring(2, 7)}`,
    loja_id: sanitizeIdentifier(avariaData.loja_id, 64),
    codigo_barras: cleanBarcode,
    codigo_reduzido: avariaData.codigo_reduzido ? sanitizeIdentifier(avariaData.codigo_reduzido, 32) : undefined,
    produto_nome: cleanProdName,
    quantidade: cleanQty,
    tipo_avaria: validateEnum(avariaData.tipo_avaria, TIPOS_AVARIA, 'Outro'),
    para_troca: Boolean(avariaData.para_troca),
    setor: avariaData.setor ? sanitizeText(avariaData.setor, 64) : undefined,
    registrado_por_nome: sanitizeText(avariaData.registrado_por_nome || 'Operador', 120),
    registrado_por_matricula: sanitizeIdentifier(avariaData.registrado_por_matricula, 64),
    registrado_em: new Date(nowMs).toLocaleString('pt-BR'),
    timestamp: nowMs,
  };

  // 1. Persistência local garantida (mesmo offline)
  saveStoredAvaria(avaria);

  // 2. Sincronização com a nuvem (criptografado)
  if (!client || !isSupabaseConfigured()) {
    return { success: true, data: avaria, synced: false };
  }

  try {
    const { error } = await client.from('avarias_estoque').upsert(
      {
        id: avaria.id,
        loja_id: avaria.loja_id,
        codigo_barras: encryptSingleField(avaria.codigo_barras),
        codigo_reduzido: avaria.codigo_reduzido ? encryptSingleField(avaria.codigo_reduzido) : null,
        produto_nome: encryptSingleField(avaria.produto_nome),
        quantidade: avaria.quantidade,
        tipo_avaria: avaria.tipo_avaria,
        para_troca: avaria.para_troca,
        setor: avaria.setor || null,
        registrado_por_nome: encryptSingleField(avaria.registrado_por_nome),
        registrado_por_matricula: avaria.registrado_por_matricula,
        timestamp: avaria.timestamp,
      },
      { onConflict: 'id' }
    );

    if (error) {
      console.warn('[Avaria] Falha ao sincronizar com o Supabase:', error.message);
      return { success: true, data: avaria, synced: false, error: error.message };
    }

    avariasTableAvailable = true;
    return { success: true, data: avaria, synced: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[Avaria] Erro ao sincronizar avaria:', msg);
    return { success: true, data: avaria, synced: false, error: msg };
  }
}

/**
 * Carrega as avarias da loja. Se a tabela não existir, mantém o cache local.
 */
export async function fetchAvariasFromDatabase(lojaId: string): Promise<AvariaItem[]> {
  const cleanLojaId = sanitizeIdentifier(lojaId, 64);
  const localList = getStoredAvarias(cleanLojaId);

  if (!client || !isSupabaseConfigured() || !cleanLojaId) return localList;

  try {
    const { data, error } = await client
      .from('avarias_estoque')
      .select('*')
      .eq('loja_id', cleanLojaId)
      .order('timestamp', { ascending: false })
      .limit(200);

    if (error) {
      console.warn('[Avaria] Erro na consulta, mantendo cache local:', error.message);
      avariasTableAvailable = false;
      return localList;
    }

    avariasTableAvailable = true;
    if (!data || data.length === 0) return localList;

    const mapped: AvariaItem[] = data.map((row: Record<string, unknown>) => ({
      id: sanitizeIdentifier(row.id, 80),
      loja_id: sanitizeIdentifier(row.loja_id, 64),
      codigo_barras: sanitizeBarcode(decryptSingleField(String(row.codigo_barras || ''))),
      codigo_reduzido: row.codigo_reduzido ? decryptSingleField(String(row.codigo_reduzido)) : undefined,
      produto_nome: decryptSingleField(String(row.produto_nome || '')),
      quantidade: validatePositiveInt(row.quantidade, 0),
      tipo_avaria: validateEnum(row.tipo_avaria, TIPOS_AVARIA, 'Outro'),
      para_troca: Boolean(row.para_troca),
      setor: row.setor ? sanitizeText(row.setor, 64) : undefined,
      registrado_por_nome: decryptSingleField(String(row.registrado_por_nome || '')),
      registrado_por_matricula: sanitizeIdentifier(row.registrado_por_matricula, 64),
      registrado_em: row.timestamp
        ? new Date(Number(row.timestamp)).toLocaleString('pt-BR')
        : '',
      timestamp: Number(row.timestamp) || Date.now(),
    }));

    // Consolida o banco como fonte de verdade, preservando o que só existe local
    const merged = [...mapped];
    localList.forEach(local => {
      if (!merged.some(m => m.id === local.id)) merged.push(local);
    });
    merged.sort((a, b) => b.timestamp - a.timestamp);

    try {
      localStorage.setItem(LOCAL_STORAGE_AVARIAS_KEY, JSON.stringify(merged));
    } catch {
      // ignore
    }

    return merged;
  } catch (err) {
    console.warn('[Avaria] Erro ao carregar avarias:', err);
    return localList;
  }
}

/**
 * Assina as avarias da loja em tempo real.
 *
 * Usa BROADCAST (não depende da publicação `supabase_realtime`) e completa
 * com `postgres_changes` quando a tabela estiver publicada.
 */
export function subscribeToAvariasRealtime(
  lojaId: string,
  onNewAvaria: (avaria: AvariaItem) => void
): () => void {
  const cleanLojaId = sanitizeIdentifier(lojaId, 64);
  if (!client || !isSupabaseConfigured() || !cleanLojaId) return () => {};
  const supabaseClient = client;

  try {
    const channel = supabaseClient.channel(`realtime_avarias_${cleanLojaId}`, {
      config: { broadcast: { self: false } },
    });

    const emit = (avaria: AvariaItem) => {
      saveStoredAvaria(avaria);
      onNewAvaria(avaria);
    };

    channel.on('broadcast', { event: 'new_avaria' }, (payload: { payload?: unknown }) => {
      if (!payload?.payload) return;
      try {
        emit(payload.payload as AvariaItem);
      } catch {
        // ignore
      }
    });

    channel.on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'avarias_estoque',
        filter: `loja_id=eq.${cleanLojaId}`,
      },
      (payload) => {
        const row = (payload.new || payload.old) as Record<string, unknown> | undefined;
        if (!row || !row.id) return;
        emit({
          id: sanitizeIdentifier(row.id, 80),
          loja_id: sanitizeIdentifier(row.loja_id || cleanLojaId, 64),
          codigo_barras: sanitizeBarcode(decryptSingleField(String(row.codigo_barras || ''))),
          codigo_reduzido: row.codigo_reduzido ? decryptSingleField(String(row.codigo_reduzido)) : undefined,
          produto_nome: decryptSingleField(String(row.produto_nome || '')),
          quantidade: validatePositiveInt(row.quantidade, 0),
          tipo_avaria: validateEnum(row.tipo_avaria, TIPOS_AVARIA, 'Outro'),
          para_troca: Boolean(row.para_troca),
          setor: row.setor ? sanitizeText(row.setor, 64) : undefined,
          registrado_por_nome: decryptSingleField(String(row.registrado_por_nome || '')),
          registrado_por_matricula: sanitizeIdentifier(row.registrado_por_matricula, 64),
          registrado_em: row.timestamp ? new Date(Number(row.timestamp)).toLocaleString('pt-BR') : '',
          timestamp: Number(row.timestamp) || Date.now(),
        });
      }
    );

    channel.subscribe();

    return () => {
      try {
        supabaseClient.removeChannel(channel);
      } catch {
        // ignore
      }
    };
  } catch (err) {
    console.warn('[Avaria] Falha ao registrar realtime:', err);
    return () => {};
  }
}

// ============================================================================
// 14. BLOQUEIO E ATUALIZAÇÃO DE PRODUTOS (CONCORRÊNCIA E 2º CÓDIGO DE BARRAS)
// ============================================================================

export async function lockProductInSupabase(
  productId: string,
  lockedBy: string,
  lojaId?: string
): Promise<{ success: boolean }> {
  const cleanId = sanitizeIdentifier(productId, 64);
  const cleanLojaId = lojaId ? sanitizeIdentifier(lojaId, 64) : '';
  if (!client || !isSupabaseConfigured() || !cleanId) return { success: true };

  try {
    let query = client
      .from('produtos')
      .update({
        is_locked_for_edit: true,
        locked_by: encryptSingleField(sanitizeText(lockedBy, 120)),
        locked_at: new Date().toISOString(),
      })
      .eq('id', cleanId);
    if (cleanLojaId) {
      query = query.eq('loja_id', cleanLojaId);
    }
    await query;
    return { success: true };
  } catch (err) {
    console.warn('[ProductLock] Erro ao bloquear produto:', err);
    return { success: true };
  }
}

export async function unlockProductInSupabase(
  productId: string,
  lojaId?: string
): Promise<{ success: boolean }> {
  const cleanId = sanitizeIdentifier(productId, 64);
  const cleanLojaId = lojaId ? sanitizeIdentifier(lojaId, 64) : '';
  if (!client || !isSupabaseConfigured() || !cleanId) return { success: true };

  try {
    let query = client
      .from('produtos')
      .update({
        is_locked_for_edit: false,
        locked_by: null,
        locked_at: null,
      })
      .eq('id', cleanId);
    if (cleanLojaId) {
      query = query.eq('loja_id', cleanLojaId);
    }
    await query;
    return { success: true };
  } catch (err) {
    console.warn('[ProductLock] Erro ao desbloquear produto:', err);
    return { success: true };
  }
}

export async function updateProductInSupabase(
  productId: string,
  updates: Partial<Product>,
  lojaId?: string
): Promise<{ success: boolean; error?: string }> {
  const cleanId = sanitizeIdentifier(productId, 64);
  const cleanLojaId = lojaId ? sanitizeIdentifier(lojaId, 64) : '';
  if (!cleanId) return { success: false, error: 'ID de produto inválido.' };
  if (!client || !isSupabaseConfigured()) return { success: true };

  try {
    const payload: Record<string, unknown> = {
      is_locked_for_edit: false,
      locked_by: null,
      locked_at: null,
      is_encrypted: true,
      updated_at: new Date().toISOString(),
    };

    if (updates.name !== undefined) {
      const cleanName = sanitizeText(updates.name, 200);
      if (!cleanName) return { success: false, error: 'Nome do produto inválido.' };
      payload.nome = encryptSingleField(cleanName);
    }
    if (updates.ean !== undefined) {
      const cleanEan = sanitizeBarcode(updates.ean, 32);
      if (!cleanEan) return { success: false, error: 'Código de barras inválido.' };
      payload.codigo_barras = encryptSingleField(cleanEan);
      // Mantém o hash determinístico em sincronia com o EAN (evita duplicar
      // o produto na próxima importação).
      payload.ean_hash = await hashEan(cleanEan);
    }
    if (updates.secondaryEan !== undefined) {
      const cleanSec = sanitizeBarcode(updates.secondaryEan, 32);
      payload.codigo_barras_secundario = cleanSec ? encryptSingleField(cleanSec) : null;
    }
    if (updates.stock !== undefined) payload.quantidade = validatePositiveInt(updates.stock, 0);
    if (updates.category !== undefined) payload.setor = sanitizeText(updates.category, 64);
    if (updates.department !== undefined) {
      const cleanDepartment = sanitizeText(updates.department, 80);
      payload.departamento = cleanDepartment || null;
    }
    if (updates.reducedCode !== undefined) {
      const cleanPlu = sanitizeIdentifier(updates.reducedCode, 32);
      payload.plu = cleanPlu ? encryptSingleField(cleanPlu) : null;
    }
    if (updates.supplierCode !== undefined) {
      const cleanForn = sanitizeIdentifier(updates.supplierCode, 32);
      payload.codigo_fornecedor = cleanForn ? encryptSingleField(cleanForn) : null;
    }

    let query = client
      .from('produtos')
      .update(payload)
      .eq('id', cleanId);

    if (cleanLojaId) {
      query = query.eq('loja_id', cleanLojaId);
    }

    const { error } = await query;

    if (error) throw error;
    invalidateStoreSearchIndex(cleanLojaId || undefined);
    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[UpdateProduct] Erro:', msg);
    return { success: false, error: msg };
  }
}

// ============================================================================
// DICIONÁRIO DE CATEGORIZAÇÃO CUSTOMIZADO POR LOJA
// ============================================================================

const CATEGORY_RULES_STORAGE_PREFIX = 'superpwa_category_rules_';

function categoryRulesStorageKey(lojaId: string): string {
  return `${CATEGORY_RULES_STORAGE_PREFIX}${lojaId || 'default'}`;
}

function readLocalCategoryRules(lojaId: string): CategoryRules {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(categoryRulesStorageKey(lojaId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as CategoryRules) : {};
  } catch {
    return {};
  }
}

function writeLocalCategoryRules(lojaId: string, rules: CategoryRules): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(categoryRulesStorageKey(lojaId), JSON.stringify(rules));
  } catch {
    // armazenamento indisponível: ignora silenciosamente
  }
}

/**
 * Carrega o dicionário `palavra-chave -> categoria` da loja.
 * Usa a coluna `lojas.categorias_customizadas` e mantém espelho local para
 * funcionamento offline.
 */
export async function loadStoreCategoryRules(lojaId: string): Promise<CategoryRules> {
  const cleanLojaId = sanitizeIdentifier(lojaId, 64);
  if (!cleanLojaId) return {};

  const localRules = readLocalCategoryRules(cleanLojaId);

  if (!client || !isSupabaseConfigured()) {
    return localRules;
  }

  try {
    const { data, error } = await client
      .from('lojas')
      .select('categorias_customizadas')
      .eq('id', cleanLojaId)
      .maybeSingle();

    if (error) throw error;

    const remote = (data?.categorias_customizadas || {}) as CategoryRules;
    const merged = { ...localRules, ...remote };
    writeLocalCategoryRules(cleanLojaId, merged);
    return merged;
  } catch (err) {
    console.warn('[CategoryRules] Falha ao carregar dicionário da loja:', err);
    return localRules;
  }
}

/**
 * Persiste uma correção manual no dicionário da loja.
 * A palavra-chave é normalizada antes de ser gravada para casar com o
 * mesmo processo usado na importação.
 */
export async function saveStoreCategoryRule(
  lojaId: string,
  keyword: string,
  category: ProductCategory
): Promise<{ success: boolean; rules: CategoryRules }> {
  const cleanLojaId = sanitizeIdentifier(lojaId, 64);
  const cleanKeyword = normalizeDescription(keyword);

  if (!cleanLojaId || !cleanKeyword || !category) {
    return { success: false, rules: readLocalCategoryRules(cleanLojaId) };
  }

  const current = await loadStoreCategoryRules(cleanLojaId);
  const nextRules: CategoryRules = { ...current, [cleanKeyword]: category };

  writeLocalCategoryRules(cleanLojaId, nextRules);

  if (!client || !isSupabaseConfigured()) {
    return { success: true, rules: nextRules };
  }

  try {
    const { error } = await client
      .from('lojas')
      .update({ categorias_customizadas: nextRules })
      .eq('id', cleanLojaId);

    if (error) throw error;
    return { success: true, rules: nextRules };
  } catch (err) {
    console.warn('[CategoryRules] Falha ao salvar dicionário na nuvem:', err);
    // Mantém o valor local para sincronização futura/uso offline.
    return { success: true, rules: nextRules };
  }
}

/** Remove uma regra customizada (opcional, útil para limpeza de dicionário). */
export async function removeStoreCategoryRule(
  lojaId: string,
  keyword: string
): Promise<{ success: boolean; rules: CategoryRules }> {
  const cleanLojaId = sanitizeIdentifier(lojaId, 64);
  const cleanKeyword = normalizeDescription(keyword);
  const current = await loadStoreCategoryRules(cleanLojaId);
  const nextRules = { ...current };
  delete nextRules[cleanKeyword];

  writeLocalCategoryRules(cleanLojaId, nextRules);

  if (client && isSupabaseConfigured()) {
    try {
      await client
        .from('lojas')
        .update({ categorias_customizadas: nextRules })
        .eq('id', cleanLojaId);
    } catch (err) {
      console.warn('[CategoryRules] Falha ao remover regra na nuvem:', err);
    }
  }

  return { success: true, rules: nextRules };
}



