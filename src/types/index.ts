export type UrgencyStatus = 'urgent' | 'warning' | 'ok';

export type AuditStatus = 'Concluída' | 'Em Andamento' | 'Pendente';

export type TabId = 'inicio' | 'validade' | 'estoque' | 'auditoria' | 'equipe' | 'loja' | 'configuracoes';

export type SetorLoja = 'FRIOS' | 'AÇOUGUE' | 'PEIXARIA' | 'MERCEARIA' | 'PADARIA' | 'BAZAR';

export const SETORES_DISPONIVEIS: SetorLoja[] = [
  'FRIOS',
  'AÇOUGUE',
  'PEIXARIA',
  'MERCEARIA',
  'PADARIA',
  'BAZAR',
];

export const SETOR_PREVENCAO = 'PREVENÇÃO';
export const SETORES_DE_EQUIPE = [...SETORES_DISPONIVEIS, SETOR_PREVENCAO];

export interface Product {
  originalDescription?: string;
  sourceCode?: string;
  id: string;
  name: string;
  ean: string;
  secondaryEan?: string; // 2º Código de Barras (ex: código do sistema vs código da embalagem)
  category: string;
  department?: string; // Categoria/departamento comercial (ex: Bebidas Não Alcoólicas, Limpeza)
  brand?: string; // Marca identificada automaticamente (ex: Coca-Cola, Nestlé, Ypê)
  stock: number;
  expiryReview?: { id: string; expired: number; covered: number; reserved: number; lots: Record<string,number> };
  lastStockImport?: { movement: string; previous: number | null; current: number };
  minStock: number;
  price: number;
  suggestedDiscountPrice?: number; // Preço sugerido de rebaixa baseado em vencimento x quantidade
  discountPercentage?: number; // Percentual da rebaixa sugerida/aplicada
  costPrice?: number;
  expirationDate?: string;
  batch?: string;
  location?: string;
  lastUpdated?: string;
  reducedCode?: string;
  supplierCode?: string;
  sector?: string;
  loja_id?: string;
  isEncrypted?: boolean;
  isEncryptedInStorage?: boolean;
  encryptedPayload?: { iv?: string; ciphertext?: string; [key: string]: unknown };
  data_vencimento?: string;
  isLockedForEdit?: boolean; // Bloqueado para edição concorrente
  lockedBy?: string; // Nome e matrícula do operador que está editando
  lockedAt?: string; // Timestamp do bloqueio
  rebaixaStatus?: 'pending' | 'confirmed'; // Estado do gesto de rebaixa no estoque
}

export interface SpreadsheetProductItem {
  id?: string;
  name: string;
  rawName?: string;
  catalogReviewed?: boolean;
  priorName?: string;
  supplierCode?: string;
  reducedCode?: string;
  ean: string;
  quantity: number;
  sector?: SetorLoja;
  setor?: SetorLoja;
  department?: string; // Categoria/departamento comercial detectada automaticamente
  brand?: string; // Marca detectada automaticamente
  sourceCategory?: string; // Categoria original da planilha (antes da normalização)
  isValid?: boolean;
  errors?: string[];
}

/**
 * Interface de Lojas (Multi-tenant)
 */
export interface Store {
  id: string;
  nome_loja: string;
  cnpj?: string;
  endereco?: string;
  telefone?: string;
  limite_usuarios: number;
  ativa: boolean;
  cor_primaria?: string;
  categorias_customizadas?: Record<string, string>;
  created_at?: string;
}

/**
 * Cargos personalizados de Loja
 */
export interface StoreRole {
  id: string;
  loja_id: string;
  nome: string;
  descricao?: string;
  permissoes: {
    setores_permitidos?: string[]; // vazia = todos ou ['FRIOS', 'AÇOUGUE', etc.]
    pode_auditar?: boolean;
    pode_ajustar_estoque?: boolean;
    pode_importar_planilha?: boolean;
    pode_gerenciar_validade?: boolean;
  };
}

/**
 * Funcionários cadastrados pelo Gerente da Loja
 */
export interface StoreEmployee {
  id: string;
  matricula: string;
  nome: string;
  senha?: string;
  cargo: string;
  cargo_id?: string;
  codigo_fornecedor?: string;
  setor_restrito?: string; // 'TODOS' ou setor específico e.g. 'MERCEARIA', 'FRIOS'
  loja_id: string;
  ativo: boolean;
  primeiro_login?: boolean;
  permissoes?: {
    setores_permitidos?: string[];
    pode_auditar?: boolean;
    pode_ajustar_estoque?: boolean;
    pode_importar_planilha?: boolean;
    pode_gerenciar_validade?: boolean;
    pode_acessar_chat?: boolean;
  };
  created_at?: string;
}

/**
 * Mensagem do Sistema de Conversas (Chat da Loja e Canal com Líderes)
 */
export interface ChatMessage {
  id: string;
  loja_id: string;
  canal_tipo: 'grupo' | 'direto_lider';
  destinatario_id?: string; // Matrícula do líder de destino no canal privado
  destinatario_nome?: string;
  remetente_matricula: string;
  remetente_nome: string;
  remetente_cargo?: string;
  is_anonimo: boolean; // True quando o operador optou por sigilo/anonimato
  conteudo: string;
  timestamp: number;
  created_at?: string;
}

export interface AuthUser {
  id: string;
  matricula: string;
  nome: string;
  cargo: 'saas_admin' | 'gerente' | 'adm' | 'master' | 'operador' | 'promotor';
  cargoCompleto?: string;
  codigo_fornecedor?: string;
  setor?: string;
  loja_id: string;
  loja_nome?: string;
  primeiro_login?: boolean;
}

export interface LoginResult {
  success: boolean;
  message?: string;
  token?: string;
  user?: AuthUser;
}

export interface ValidityItem {
  id: string;
  productId: string;
  name: string;
  batch: string;
  dueDate: string;
  quantity: number;
  status: UrgencyStatus;
  discountApplied?: boolean;
  sellingPrice?: number;
  suggestedDiscountPrice?: number;
  discountPercentage?: number;
  autoAvariaProcessed?: boolean;
}

export interface AuditItem {
  id: string;
  lojaId?: string;
  title: string;
  date: string;
  dataAuditoria?: string;
  horaAuditoria?: string;
  chaveAuditoria?: string;
  itemsCount: number;
  status: AuditStatus;
  auditor: string;
  department?: string;
  discrepanciesCount?: number;
  type?: 'PRESENCA' | 'INVENTARIO' | 'VALIDADE';
  totalItems?: number;
  confirmedItems?: number;
  pendingItems?: number;
  presenceRate?: string;
  startedBy?: string;
  startedByRegistration?: string;
  closedByTimeout?: boolean;
  participants?: string[];
  startedAtMs?: number;
  finishedAtMs?: number;
  durationLabel?: string;
  cameraScansCount?: number;
  manualScansCount?: number;
  confirmedList?: Array<{
    productId?: string; 
    name: string; 
    ean: string; 
    scannedAt: string; 
    scannedBy?: string;
    scanMethod?: 'camera' | 'manual';
    reducedCode?: string;
    supplierCode?: string;
    physicalQuantity?: number;
    systemQuantity?: number;
    divergence?: number;
    validitySummary?: string;
    totalValidityQuantity?: number;
  }>;
  pendingList?: Array<{
    productId?: string; 
    name: string; 
    ean: string;
    reducedCode?: string;
    supplierCode?: string;
    stock?: number;
    minStock?: number;
    physicalQuantity?: number;
    systemQuantity?: number;
    divergence?: number;
  }>;
  ruptureList?: Array<{
    name: string;
    ean: string;
    stock: number;
    minStock: number;
    reason?: string;
  }>;
}

export interface Operator {
  id: string;
  name: string;
  code: string;         // Matrícula
  matricula?: string;
  role: 'saas_admin' | 'gerente' | 'adm' | 'master' | 'operador' | 'promotor';
  cargoCompleto?: string;
  store: string;
  loja_id: string;      // ID da loja vinculada
  shift: string;
  setor_restrito?: string;
  primeiro_login?: boolean;
}

/**
 * Tipos de avaria de mercadoria (risco de perda / quebra / troca)
 */
export type TipoAvaria =
  | 'Embalagem danificada'
  | 'Agentes da natureza'
  | 'Falha do produto'
  | 'Vazamento ou quebra'
  | 'Prazo de validade expirado'
  | 'Outro';

export const TIPOS_AVARIA: TipoAvaria[] = [
  'Embalagem danificada',
  'Agentes da natureza',
  'Falha do produto',
  'Vazamento ou quebra',
  'Prazo de validade expirado',
  'Outro',
];

/**
 * Registro de avaria no estoque
 */
export interface AvariaItem {
  id: string;
  loja_id: string;
  codigo_barras: string;
  codigo_reduzido?: string;
  produto_nome: string;
  quantidade: number;
  tipo_avaria: TipoAvaria;
  para_troca: boolean; // Sim/Não
  setor?: string;
  registrado_por_nome: string;
  registrado_por_matricula: string;
  registrado_em: string;
  timestamp: number;
}

export interface OfflineAction {
  id: string;
  ownerId?: string;
  lojaId?: string;
  type: 'ADD_PRODUCT' | 'UPDATE_STOCK' | 'ADD_VALIDITY' | 'ADD_AUDIT' | 'APPLY_DISCOUNT' | 'IMPORT_ENCRYPTED_SPREADSHEET' | 'REGISTRAR_AVARIA';
  payload: unknown;
  timestamp: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  type: 'urgent' | 'warning' | 'info';
  timestamp: string;
  read: boolean;
  targetRoles?: string[];
  lojaId?: string;
}
