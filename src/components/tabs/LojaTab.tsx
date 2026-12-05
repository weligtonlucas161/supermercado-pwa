import { deleteStoreEmployee } from '../../services/supabaseService';
import { OperationsPanelHeader } from '../common/OperationsPanelHeader';
import React, { useState, useEffect } from 'react';
import { 
  BarChart3,
  Building2, 
  Users, 
  UserPlus, 
  ShieldCheck, 
  Check, 
  X, 
  Search, 
  AlertCircle, 
  CheckCircle2, 
  Briefcase, 
  Tag, 
  Sliders, 
  Lock, 
  Unlock,
  KeyRound,
  Edit2,
  Palette,
  Save,
  Sun,
  Trash2
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { StoreEmployee, StoreRole, SETORES_DE_EQUIPE, SETOR_PREVENCAO, SetorLoja } from '../../types';
import { triggerScanBeep } from '../../utils/haptics';
import { EmployeeDetailModal } from '../modals/EmployeeDetailModal';
import { getDbClient } from '../../services/db/client';
import { encryptSingleField } from '../../utils/encryptionUtils';

const STORE_PALETTE_PRESETS = [
  { name: 'Esmeralda', hex: '#059669' },
  { name: 'Azul Royal', hex: '#2563eb' },
  { name: 'Petróleo', hex: '#0d9488' },
  { name: 'Índigo', hex: '#4f46e5' },
  { name: 'Violeta', hex: '#7c3aed' },
  { name: 'Rubi', hex: '#e11d48' },
  { name: 'Âmbar', hex: '#d97706' },
  { name: 'Grafite', hex: '#334155' },
];

interface RgbChannels {
  r: number;
  g: number;
  b: number;
}

function normalizeHexColor(value: string, fallback = '#059669'): string {
  const clean = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) return clean.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(clean)) {
    const [, r, g, b] = clean;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function hexToRgb(hex: string): RgbChannels {
  const safe = normalizeHexColor(hex);
  const num = parseInt(safe.slice(1), 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function clampChannel(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.min(255, Math.max(0, Math.round(val)));
}

function rgbToHex({ r, g, b }: RgbChannels): string {
  const toHex = (n: number) => clampChannel(n).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsl({ r, g, b }: RgbChannels): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: Math.round(l * 100) };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return {
    h: Math.round(h * 60) % 360,
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

function hslToHex(h: number, s: number, l: number): string {
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const ln = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = ln - c / 2;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (h < 60) [rn, gn, bn] = [c, x, 0];
  else if (h < 120) [rn, gn, bn] = [x, c, 0];
  else if (h < 180) [rn, gn, bn] = [0, c, x];
  else if (h < 240) [rn, gn, bn] = [0, x, c];
  else if (h < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  return rgbToHex({
    r: (rn + m) * 255,
    g: (gn + m) * 255,
    b: (bn + m) * 255,
  });
}

export const LojaTab: React.FC = () => {
  const { 
    operator,
    currentUser, 
    stores, 
    employees, 
    addOrUpdateEmployee, 
    toggleEmployeeStatus, 
    roles, 
    addOrUpdateRole,
    storeName,
    storeColor,
    updateStoreSettings,
    darkMode,
    isDesktop 
  } = useApp();

  const [activeSubTab, setActiveSubTab] = useState<'resumo' | 'funcionarios' | 'cargos' | 'setores' | 'identidade'>('resumo');
  const [searchTerm, setSearchTerm] = useState('');
  const [editStoreName, setEditStoreName] = useState(storeName);
  const [editStoreColor, setEditStoreColor] = useState(storeColor);
  const [isSavingStoreSettings, setIsSavingStoreSettings] = useState(false);

  // Modais
  const [selectedEmployeeForDetail, setSelectedEmployeeForDetail] = useState<StoreEmployee | null>(null);
  const [isEmployeeModalOpen, setIsEmployeeModalOpen] = useState(false);
  const [isRoleModalOpen, setIsRoleModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<StoreRole | null>(null);

  const [createdCredentials, setCreatedCredentials] = useState<{matricula:string; password:string}|null>(null);

  // Credenciais temporárias: exibidas somente nesta sessão, nunca armazenadas.
  // Form Funcionário
  const [empMatricula, setEmpMatricula] = useState('');
  const [empNome, setEmpNome] = useState('');
  const [empSenha, setEmpSenha] = useState('');
  const [empCargo, setEmpCargo] = useState('Operador Geral');
  const [empCodigoFornecedor, setEmpCodigoFornecedor] = useState('');
  const [empSetorRestrito, setEmpSetorRestrito] = useState<string>('TODOS');

  // Form Cargo
  const [roleNome, setRoleNome] = useState('');
  const [roleDescricao, setRoleDescricao] = useState('');
  const [rolePodeAuditar, setRolePodeAuditar] = useState(true);
  const [rolePodeAjustarEstoque, setRolePodeAjustarEstoque] = useState(true);
  const [rolePodeImportarPlanilha, setRolePodeImportarPlanilha] = useState(false);
  const [rolePodeGerenciarValidade, setRolePodeGerenciarValidade] = useState(true);
  const [roleSetorRestrito, setRoleSetorRestrito] = useState<string>('TODOS');

  // Feedback
  const [notice, setNotice] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);

  // Loja do gerente atual
  const currentLojaId = currentUser?.loja_id || operator.loja_id || '';
  const currentStore = stores.find(s => s.id === currentLojaId) || {
    id: currentLojaId,
    nome_loja: operator.store || 'Loja Principal',
    limite_usuarios: 15,
    ativa: true,
  };

  const storeEmployees = employees.filter(e => e.loja_id === currentLojaId);
  const userLimit = currentStore.limite_usuarios || 15;
  const isLimitReached = storeEmployees.length >= userLimit;

  // Filtragem de funcionários
  const filteredEmployees = storeEmployees.filter(e => 
    e.nome.toLowerCase().includes(searchTerm.toLowerCase()) ||
    e.matricula.toLowerCase().includes(searchTerm.toLowerCase()) ||
    e.cargo.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const [deletingEmployeeId, setDeletingEmployeeId] = useState<string | null>(null);
  const [employeeListVersion, setEmployeeListVersion] = useState(0);
  const [deletedEmployeeIds, setDeletedEmployeeIds] = useState<string[]>([]);
  const roleRank = (role: string): number => {
    const name = role.toLocaleLowerCase('pt-BR');
    if (name.includes('gerente geral')) return 0;
    if (name.includes('gerente')) return 1;
    if (name.includes('encarregado') || name.includes('supervisor') || name.includes('líder')) return 2;
    if (name.includes('promotor')) return 4;
    return 3;
  };
  const groupedEmployees = Object.entries(
    filteredEmployees.filter(emp => !deletedEmployeeIds.includes(emp.id)).reduce<Record<string, StoreEmployee[]>>((groups, emp) => {
      const sector = emp.setor_restrito?.trim() || 'NÃO DEFINIDO';
      (groups[sector] ||= []).push(emp);
      return groups;
    }, {})
  ).sort(([a], [b]) => a === 'TODOS' ? -1 : b === 'TODOS' ? 1 : a.localeCompare(b, 'pt-BR'))
   .map(([sector, members]) => [sector, [...members].sort((a,b) => roleRank(a.cargo)-roleRank(b.cargo) || a.nome.localeCompare(b.nome, 'pt-BR'))] as const);

  const handleDeleteEmployee = async (employee: StoreEmployee) => {
    if (employee.id === operator.id || employee.matricula === operator.matricula) {
      setNotice({type:'error',text:'Não é permitido excluir o próprio usuário.'}); return;
    }
    if (!window.confirm(`Excluir definitivamente ${employee.nome} (${employee.matricula})? O acesso ao sistema será removido. Os registros da loja serão mantidos.`)) return;
    if (!getDbClient()) { setNotice({type:'error',text:'Conexão com o servidor indisponível.'}); return; }
    setDeletingEmployeeId(employee.id);
    try {
      const result = await deleteStoreEmployee(employee.id, employee.matricula);
      if (!result.success) throw new Error(result.error || 'Falha ao excluir.');
      setDeletedEmployeeIds(ids => [...ids, employee.id]);
      setSelectedEmployeeForDetail(null);
      setEmployeeListVersion(v => v + 1);
      setNotice({type:'success',text:'Usuário excluído. A loja e seus registros foram preservados.'});
    } catch (error) {
      setNotice({type:'error',text:error instanceof Error ? error.message : 'Não foi possível excluir o usuário.'});
    } finally { setDeletingEmployeeId(null); }
  };

  const [sectors, setSectors] = useState<{id:string;nome:string}[]>([]);
  const [newSectorName, setNewSectorName] = useState('');
  const [editingSectorId, setEditingSectorId] = useState<string | null>(null);
  const [sectorMetrics, setSectorMetrics] = useState<Record<string,{avarias:number;rupturas:number}>>({});
  const refreshSectors = async () => {
    const db=getDbClient(); if(!db || !currentLojaId)return;
    const {data,error}=await db.from('setores_loja').select('id,nome').eq('loja_id',currentLojaId).order('nome');
    if(!error)setSectors(data||[]);
  };
  useEffect(()=>{void refreshSectors();},[currentLojaId]);
  useEffect(()=>{
    const db=getDbClient();if(!db||!currentLojaId)return;
    let cancelled=false;
    void Promise.all([
      db.from('avarias_estoque').select('setor').eq('loja_id',currentLojaId).limit(5000),
      db.from('produtos').select('setor,estoque,estoque_minimo').eq('loja_id',currentLojaId).limit(5000),
    ]).then(([damaged,stock])=>{
      if(cancelled)return;
      const stats:Record<string,{avarias:number;rupturas:number}>={};
      for(const row of damaged.data||[]){const key=String(row.setor||'NÃO DEFINIDO');(stats[key]??={avarias:0,rupturas:0}).avarias++;}
      for(const row of stock.data||[]){const key=String(row.setor||'NÃO DEFINIDO');const x=stats[key]??={avarias:0,rupturas:0};if(Number(row.estoque)<=Number(row.estoque_minimo))x.rupturas++;}
      setSectorMetrics(stats);
    });
    return ()=>{cancelled=true;};
  },[currentLojaId]);
  const saveSector=async()=>{
    const name=newSectorName.trim().toUpperCase();
    if(!name||name==='TODOS'||name==='GERAL'){setNotice({type:'error',text:'Informe um nome de setor válido.'});return;}
    const db=getDbClient();if(!db)return;
    const result=editingSectorId
      ? await db.from('setores_loja').update({nome:name}).eq('id',editingSectorId).eq('loja_id',currentLojaId)
      : await db.from('setores_loja').insert({nome:name,loja_id:currentLojaId});
    if(result.error){setNotice({type:'error',text:result.error.message});return;}
    setNewSectorName('');setEditingSectorId(null);void refreshSectors();
    setNotice({type:'success',text:'Setor salvo. Revise os vínculos de usuários e produtos caso tenha renomeado.'});
  };
  const deleteSector=async(sector:{id:string;nome:string})=>{
    if(storeEmployees.some(e=>e.setor_restrito===sector.nome)){setNotice({type:'error',text:'Há usuários vinculados a este setor. Reatribua-os antes de excluir.'});return;}
    const db=getDbClient();if(!db)return;
    const {count,error:checkError}=await db.from('produtos').select('id',{count:'exact',head:true}).eq('loja_id',currentLojaId).eq('setor',sector.nome);
    if(checkError||count){setNotice({type:'error',text:'Há produtos vinculados ou não foi possível verificar. Reatribua-os antes de excluir.'});return;}
    if(!window.confirm(`Excluir o setor ${sector.nome}?`))return;
    const {error}=await db.from('setores_loja').delete().eq('id',sector.id).eq('loja_id',currentLojaId);
    if(error){setNotice({type:'error',text:error.message});return;}
    void refreshSectors();
  };

  // Handler Adicionar Funcionário
  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empNome.trim()) {
      setNotice({ type: 'error', text: 'Informe o nome do funcionário.' });
      return;
    }
    if (empCargo.trim().toLowerCase() === 'promotor' && !empCodigoFornecedor.trim()) {
      setNotice({ type: 'error', text: 'Informe o código do fornecedor.' });
      return;
    }
    if (isLimitReached) {
      setNotice({ type: 'error', text: 'Limite de usuários da loja atingido.' });
      return;
    }
    const db = getDbClient();
    if (!db) {
      setNotice({ type: 'error', text: 'Conexão com o Supabase necessária para criar usuários.' });
      return;
    }
    const { data, error } = await db.functions.invoke('create-store-user', {
      body: {
        nome: empNome.trim(),
        nome_cifrado: encryptSingleField(empNome.trim()),
        cargo: empCargo,
        codigo_fornecedor: empCargo.trim().toLowerCase() === 'promotor' ? empCodigoFornecedor.trim() : null,
        setor: empSetorRestrito,
        loja_id: currentLojaId,
      },
    });
    if (error || !data?.success || !data?.matricula || !data?.password) {
      setNotice({ type: 'error', text: 'Não foi possível criar a conta no Supabase Auth. Verifique suas permissões e tente novamente.' });
      return;
    }
    setCreatedCredentials({ matricula: data.matricula, password: data.password });
    triggerScanBeep(true);
    setNotice({ type: 'success', text: 'Funcionário criado e vinculado ao Supabase Auth. Copie as credenciais exibidas antes de fechar.' });
    setIsEmployeeModalOpen(false);
    setEmpNome('');
    setEmpCodigoFornecedor('');
    setEmpSetorRestrito('TODOS');
  };

  // Handler Salvar Cargo
  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleNome.trim()) {
      setNotice({ type: 'error', text: 'Informe o nome do cargo.' });
      return;
    }

    const roleToSave: StoreRole = {
      id: editingRole ? editingRole.id : crypto.randomUUID(),
      loja_id: currentLojaId,
      nome: roleNome.trim(),
      descricao: roleDescricao.trim() || undefined,
      permissoes: {
        setores_permitidos: roleSetorRestrito === 'TODOS' ? [] : [roleSetorRestrito],
        pode_auditar: rolePodeAuditar,
        pode_ajustar_estoque: rolePodeAjustarEstoque,
        pode_importar_planilha: rolePodeImportarPlanilha,
        pode_gerenciar_validade: rolePodeGerenciarValidade,
      },
    };

    if (!await addOrUpdateRole(roleToSave)) {
      setNotice({ type: 'error', text: 'Não foi possível salvar o cargo no Supabase. Confira a conexão e suas permissões.' });
      return;
    }
    triggerScanBeep(true);
    setNotice({ 
      type: 'success', 
      text: `Cargo "${roleToSave.nome}" salvo com as permissões atualizadas!` 
    });
    setIsRoleModalOpen(false);
    setEditingRole(null);
    setRoleNome('');
    setRoleDescricao('');
  };

  const openEditRoleModal = (role: StoreRole) => {
    setEditingRole(role);
    setRoleNome(role.nome);
    setRoleDescricao(role.descricao || '');
    setRolePodeAuditar(role.permissoes.pode_auditar ?? true);
    setRolePodeAjustarEstoque(role.permissoes.pode_ajustar_estoque ?? true);
    setRolePodeImportarPlanilha(role.permissoes.pode_importar_planilha ?? false);
    setRolePodeGerenciarValidade(role.permissoes.pode_gerenciar_validade ?? true);
    setRoleSetorRestrito(role.permissoes.setores_permitidos?.[0] || 'TODOS');
    setIsRoleModalOpen(true);
  };

  const handleSaveStoreIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editStoreName.trim()) {
      setNotice({ type: 'error', text: 'Informe o nome da loja.' });
      return;
    }
    setIsSavingStoreSettings(true);
    const res = await updateStoreSettings({
      nome_loja: editStoreName.trim(),
      cor_primaria: editStoreColor,
    });
    setIsSavingStoreSettings(false);
    triggerScanBeep(true);
    setNotice({
      type: res.success ? 'success' : 'warning',
      text: res.success
        ? `Identidade da loja "${editStoreName.trim()}" salva com sucesso!`
        : `Identidade aplicada localmente (${res.error || 'sem sincronização remota'}).`,
    });
  };

  return (
    <>
      {createdCredentials && (
        <div className="p-4 rounded-xl border-2 border-emerald-500 bg-emerald-50 dark:bg-slate-800 space-y-2">
          <p className="font-bold text-emerald-800 dark:text-emerald-300">Credenciais do novo funcionário — copie agora</p>
          <p className="font-mono">Matrícula: {createdCredentials.matricula}</p>
          <p className="font-mono break-all">Senha: {createdCredentials.password}</p>
          <button type="button" onClick={() => {
            navigator.clipboard.writeText(`Matrícula: ${createdCredentials.matricula}\nSenha: ${createdCredentials.password}`);
          }} className="px-3 py-2 rounded-lg bg-emerald-600 text-white">Copiar credenciais</button>
          <button type="button" onClick={() => setCreatedCredentials(null)} className="ml-2 px-3 py-2 rounded-lg border">Ocultar</button>
        </div>
      )}
    <div className="space-y-5 animate-in fade-in duration-150">
      
      {/* Header Gestão de Loja */}
      <div
        className="p-4 sm:p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4 relative overflow-hidden"
        style={{ borderColor: `${storeColor}35` }}
      >
        <div
          className="absolute top-0 left-0 right-0 h-1"
          style={{ backgroundColor: storeColor, opacity: 0.8 }}
          aria-hidden="true"
        />
        <div className="flex items-center gap-3">
          <div
            className="p-3 rounded-2xl text-white shadow-sm"
            style={{ backgroundColor: storeColor }}
          >
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-black text-slate-900">
                Gestão da Unidade: {storeName}
              </h2>
              <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600">
                Painel do Gerente
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Gerenciamento de funcionários, cargos operacionais, identidade e tema da loja
            </p>
          </div>
        </div>

        {/* Indicador de Capacidade de Usuários da Loja */}
        <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-850 border border-slate-200/80 dark:border-slate-700/80 min-w-[210px]">
          <div className="flex justify-between text-xs font-bold mb-1">
            <span className="text-slate-500">Capacidade da Loja:</span>
            <span className={isLimitReached ? 'text-rose-500 font-black' : 'text-emerald-600 dark:text-emerald-400'}>
              {storeEmployees.length} / {userLimit} usuários
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
            <div 
              className={`h-full rounded-full transition-all ${isLimitReached ? 'bg-rose-500' : 'bg-emerald-500'}`}
              style={{ width: `${Math.min(100, (storeEmployees.length / userLimit) * 100)}%` }}
            />
          </div>
          <span className="text-[10px] text-slate-400 block mt-1">
            {isLimitReached ? '⚠️ Limite máximo atingido' : `Disponível: ${userLimit - storeEmployees.length} licenças`}
          </span>
        </div>
      </div>

      {notice && (
        <div className={`p-3.5 rounded-2xl border text-xs flex items-center justify-between animate-in slide-in-from-top-1 ${
          notice.type === 'success' 
            ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300' 
            : notice.type === 'warning'
            ? 'bg-amber-500/10 border-amber-500/20 text-amber-700 dark:text-amber-300'
            : 'bg-rose-500/10 border-rose-500/20 text-rose-700 dark:text-rose-300'
        }`}>
          <div className="flex items-center gap-2">
            {notice.type === 'success' ? <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{notice.text}</span>
          </div>
          <button onClick={() => setNotice(null)} className="text-slate-400 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Navegação entre Sub-Abas da Loja */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('resumo')}
            aria-pressed={activeSubTab === 'resumo'}
            className={`flex items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-bold transition ${
              activeSubTab === 'resumo'
                ? 'border-emerald-600 bg-emerald-600 text-white shadow-md shadow-emerald-600/20 ring-2 ring-emerald-500/30'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            <BarChart3 className="h-4 w-4" aria-hidden="true" />
            Desempenho por setor
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('setores')}
            aria-pressed={activeSubTab === 'setores'}
            className={`flex items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-bold transition ${
              activeSubTab === 'setores'
                ? 'border-emerald-600 bg-emerald-600 text-white shadow-md shadow-emerald-600/20 ring-2 ring-emerald-500/30'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            <Tag className="h-4 w-4" aria-hidden="true" />
            Gerenciar setores
          </button>
          <button
            onClick={() => setActiveSubTab('funcionarios')}
            className={`py-2 px-3.5 rounded-2xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              activeSubTab === 'funcionarios'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'bg-white dark:bg-slate-900 text-slate-600 border border-slate-200'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Funcionários da Loja ({storeEmployees.length})</span>
          </button>

          <button
            onClick={() => setActiveSubTab('cargos')}
            className={`py-2 px-3.5 rounded-2xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              activeSubTab === 'cargos'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'bg-white dark:bg-slate-900 text-slate-600 border border-slate-200'
            }`}
          >
            <Briefcase className="w-4 h-4" />
            <span>Cargos e Permissões ({roles.length})</span>
          </button>

          <button
            onClick={() => {
              setEditStoreName(storeName);
              setEditStoreColor(storeColor);
              setActiveSubTab('identidade');
            }}
            className={`py-2 px-3.5 rounded-2xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              activeSubTab === 'identidade'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'bg-white dark:bg-slate-900 text-slate-600 border border-slate-200'
            }`}
          >
            <Palette className="w-4 h-4" />
            <span>Identidade & Tema</span>
          </button>
        </div>

        {activeSubTab === 'funcionarios' && (
          <button
            onClick={() => {
              if (isLimitReached) {
                setNotice({ 
                  type: 'warning', 
                  text: `Você já atingiu o limite de ${userLimit} usuários contratados. Não é possível adicionar novos operadores nesta loja.` 
                });
                return;
              }
              setIsEmployeeModalOpen(true);
            }}
            disabled={isLimitReached}
            className="py-2 px-3.5 rounded-2xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white shadow-md flex items-center gap-1.5 transition cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            <span>Adicionar Funcionário</span>
          </button>
        )}
        {activeSubTab === 'cargos' && (
          <button
            onClick={() => {
              setEditingRole(null);
              setRoleNome('');
              setRoleDescricao('');
              setRolePodeAuditar(true);
              setRolePodeAjustarEstoque(true);
              setRolePodeImportarPlanilha(false);
              setRolePodeGerenciarValidade(true);
              setRoleSetorRestrito('TODOS');
              setIsRoleModalOpen(true);
            }}
            className="py-2 px-3.5 rounded-2xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-md flex items-center gap-1.5 transition cursor-pointer"
          >
            <Briefcase className="w-4 h-4" />
            <span>Novo Cargo</span>
          </button>
        )}
      </div>

      {activeSubTab === 'resumo' && (
        <section className="space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6 dark:border-slate-800 dark:bg-slate-900">
          <OperationsPanelHeader
            icon={BarChart3}
            title="Desempenho por setor"
            description="Acompanhe as avarias registradas e as rupturas atuais. A pontuação depende de histórico completo dos indicadores."
          />
          {sectors.every(sector => sector.nome.trim().toUpperCase() === SETOR_PREVENCAO) ? (
            <p className="rounded-2xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-500 dark:border-slate-700">Nenhum setor cadastrado.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {sectors.filter(sector => sector.nome.trim().toUpperCase() !== SETOR_PREVENCAO).map(sector => (
                <article key={sector.id} className="min-w-0 rounded-2xl border border-slate-200 p-3.5 shadow-sm dark:border-slate-800">
                  <h4 className="flex items-center gap-2 break-words text-sm font-black text-slate-900 dark:text-white">
                    <Tag className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />{sector.nome}
                  </h4>
                  <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-800">
                      <dt className="text-slate-500 dark:text-slate-400">Avarias registradas</dt>
                      <dd className="mt-1 text-lg font-black">{sectorMetrics[sector.nome]?.avarias ?? 0}</dd>
                    </div>
                    <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-800">
                      <dt className="text-slate-500 dark:text-slate-400">Rupturas atuais</dt>
                      <dd className="mt-1 text-lg font-black">{sectorMetrics[sector.nome]?.rupturas ?? 0}</dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
      {activeSubTab === 'setores' && (
        <section className="space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6 dark:border-slate-800 dark:bg-slate-900">
          <OperationsPanelHeader icon={Tag} title="Gerenciar setores" description="Cadastre ou renomeie os setores da loja." />
          <form className="space-y-2" onSubmit={event => { event.preventDefault(); void saveSector(); }}>
            <label htmlFor="store-sector-name" className="text-xs font-bold text-slate-900 dark:text-white">Nome do setor</label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input id="store-sector-name" value={newSectorName} onChange={event => setNewSectorName(event.target.value)}
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/40 dark:border-slate-700 dark:bg-slate-800" />
              <button type="submit" className="rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-md shadow-emerald-600/20 transition hover:bg-emerald-700">
                {editingSectorId ? 'Salvar setor' : 'Criar setor'}
              </button>
              {editingSectorId && <button type="button" onClick={() => { setEditingSectorId(null); setNewSectorName(''); }} className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-bold dark:border-slate-700">Cancelar edição</button>}
            </div>
          </form>
          <div className="space-y-2">
            {sectors.length === 0 && <p className="rounded-2xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-500 dark:border-slate-700">Nenhum setor cadastrado.</p>}
            {sectors.map(sector => (
              <div key={sector.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 p-3.5 shadow-sm dark:border-slate-800">
                <strong className="flex min-w-0 items-center gap-2 break-words text-sm text-slate-900 dark:text-white">
                  <Tag className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />{sector.nome}
                </strong>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => { setEditingSectorId(sector.id); setNewSectorName(sector.nome); }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200">
                    <Edit2 className="h-3.5 w-3.5" aria-hidden="true" />Editar
                  </button>
                  <button type="button" onClick={() => void deleteSector(sector)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400">
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Excluir
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {/* =================================================================== */}
      {/* SUB-ABA 1: FUNCIONÁRIOS DA LOJA */}
      {/* =================================================================== */}
      {activeSubTab === 'funcionarios' && (
        <div className="space-y-4">
          {/* Busca */}
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar operador por nome, matrícula ou cargo..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-2xl text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          {filteredEmployees.length === 0 ? (
            <div className="text-center py-12 rounded-3xl bg-white dark:bg-slate-800/60 border border-dashed border-slate-200 dark:border-slate-700">
              <Users className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Nenhum funcionário encontrado</p>
              <p className="text-[11px] text-slate-400 mt-0.5">Clique em "Adicionar Funcionário" para cadastrar seu primeiro operador.</p>
            </div>
          ) : (
            <div className="space-y-5" key={employeeListVersion}>
              {groupedEmployees.map(([sector, members]) => (
                <section key={sector} className="space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-2">
                    <h3 className="text-sm font-extrabold text-slate-800 dark:text-white flex items-center gap-2"><Tag className="w-4 h-4 text-emerald-600" />{sector === 'TODOS' ? 'Acesso a todos os setores' : `Setor: ${sector}`}</h3>
                    <span className="text-xs text-slate-500">{members.length} usuário(s)</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {members.map(emp => (
                <div 
                  key={emp.id}
                  onClick={() => setSelectedEmployeeForDetail(emp)}
                  className={`p-4 rounded-3xl border transition-all cursor-pointer hover:border-emerald-500/50 hover:shadow-md active:scale-[0.99] ${
                    emp.ativo
                      ? 'bg-white dark:bg-slate-850 border-slate-200/80 dark:border-slate-750 shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 opacity-60'
                  }`}
                  title="Clique para ver senha, detalhes e editar permissões"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="font-extrabold text-xs sm:text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                        {emp.nome}
                      </h4>
                      <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-bold font-mono">
                        Matrícula: {emp.matricula}
                      </p>
                    </div>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleEmployeeStatus(emp.id, !emp.ativo);
                      }}
                      className={`text-[10px] font-black px-2.5 py-1 rounded-full cursor-pointer transition ${
                        emp.ativo
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25'
                          : 'bg-rose-500/15 text-rose-600 hover:bg-rose-500/25'
                      }`}
                    >
                      {emp.ativo ? '✓ Ativo' : 'Inativo'}
                    </button>
                    <button type="button" disabled={deletingEmployeeId === emp.id}
                      onClick={event => { event.stopPropagation(); void handleDeleteEmployee(emp); }}
                      className="rounded-xl p-1.5 text-rose-600 hover:bg-rose-100 dark:hover:bg-rose-900/30 disabled:opacity-40"
                      title="Excluir usuário definitivamente"><Trash2 className="w-4 h-4" /></button>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-xs space-y-1">
                    <p className="text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <Briefcase className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>Cargo: <strong>{emp.cargo}</strong></span>
                    </p>

                    {/* Permissão de Setor Específica */}
                    <div className="flex items-center gap-1.5 pt-1">
                      <Tag className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span className="text-slate-500">Demanda:</span>
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                        emp.setor_restrito === 'TODOS' || !emp.setor_restrito
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                          : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                      }`}>
                        {emp.setor_restrito === 'TODOS' || !emp.setor_restrito ? 'Acesso Global (Todos)' : `Somente Setor: ${emp.setor_restrito}`}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-ABA 2: CARGOS E PERMISSÕES */}
      {/* =================================================================== */}
      {activeSubTab === 'cargos' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {roles.map(role => (
              <div 
                key={role.id}
                className="p-4 rounded-3xl bg-white dark:bg-slate-850 border border-slate-200/80 dark:border-slate-750 shadow-sm space-y-3"
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                      <Briefcase className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="font-extrabold text-xs sm:text-sm text-slate-900 dark:text-white">
                        {role.nome}
                      </h4>
                      {role.descricao && (
                        <p className="text-[11px] text-slate-400 line-clamp-1">{role.descricao}</p>
                      )}
                    </div>
                  </div>

                  <button
                    onClick={() => openEditRoleModal(role)}
                    className="p-1.5 rounded-xl text-slate-400 hover:text-emerald-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                    title="Editar Cargo"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Tags de Permissões */}
                <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Auditoria de Presença:</span>
                    <span className={role.permissoes.pode_auditar ? 'text-emerald-600 font-bold' : 'text-slate-400'}>
                      {role.permissoes.pode_auditar ? '✓ Permitido' : '✕ Bloqueado'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Ajuste de Estoque:</span>
                    <span className={role.permissoes.pode_ajustar_estoque ? 'text-emerald-600 font-bold' : 'text-slate-400'}>
                      {role.permissoes.pode_ajustar_estoque ? '✓ Permitido' : '✕ Bloqueado'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Importação de Planilhas:</span>
                    <span className={role.permissoes.pode_importar_planilha ? 'text-emerald-600 font-bold' : 'text-slate-400'}>
                      {role.permissoes.pode_importar_planilha ? '✓ Permitido' : '✕ Bloqueado'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Setores Autorizados:</span>
                    <span className="font-bold text-slate-700 dark:text-slate-300">
                      {role.permissoes.setores_permitidos?.length 
                        ? role.permissoes.setores_permitidos.join(', ') 
                        : 'Todos os setores'}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-ABA 3: IDENTIDADE DA LOJA & SELEÇÃO HORIZONTAL RGB */}
      {/* =================================================================== */}
      {activeSubTab === 'identidade' && (() => {
        const normalizedColor = normalizeHexColor(editStoreColor);
        const rgb = hexToRgb(normalizedColor);
        const hsl = rgbToHsl(rgb);
        const updateChannel = (channel: keyof RgbChannels, rawValue: number) => {
          const next = { ...rgb, [channel]: clampChannel(rawValue) };
          setEditStoreColor(rgbToHex(next));
        };
        const handleSpectrumChange = (nextHue: number) => {
          const sat = hsl.s < 20 ? 85 : hsl.s;
          const light = hsl.l < 20 || hsl.l > 80 ? 45 : hsl.l;
          setEditStoreColor(hslToHex(nextHue, sat, light));
        };

        return (
          <form
            onSubmit={handleSaveStoreIdentity}
            className="p-5 sm:p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-sm space-y-5 max-w-2xl"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div
                  className="p-2.5 rounded-2xl text-white shadow-xs transition-colors"
                  style={{ backgroundColor: normalizedColor }}
                >
                  <Palette className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">
                    Identidade Visual da Loja
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Personalize o nome exibido na barra superior e a cor decorativa da unidade.
                  </p>
                </div>
              </div>

              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 inline-flex items-center gap-1 shrink-0">
                <Sun className="w-3.5 h-3.5" aria-hidden="true" /> Modo claro fixo
              </span>
            </div>

            <div className="space-y-1.5 text-xs">
              <label htmlFor="store-identity-name" className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider text-[10px] block">
                Nome da Loja *
              </label>
              <input
                id="store-identity-name"
                type="text"
                required
                value={editStoreName}
                onChange={(e) => setEditStoreName(e.target.value)}
                placeholder="Ex: Supermercado Central - Filial 01"
                className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-bold text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            {/* Seleção Horizontal RGB */}
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider text-[10px] block">
                    Seleção Horizontal RGB
                  </span>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Deslize horizontalmente no espectro ou ajuste os canais R, G e B.
                  </p>
                </div>

                <div className="flex items-center gap-2.5">
                  <span
                    className="w-9 h-9 rounded-xl border border-black/15 shadow-xs shrink-0 transition-colors"
                    style={{ backgroundColor: normalizedColor }}
                    aria-hidden="true"
                  />
                  <div className="text-right">
                    <div className="font-mono text-xs font-black text-slate-900 dark:text-white tabular-nums">
                      {normalizedColor.toUpperCase()}
                    </div>
                    <div className="font-mono text-[10px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                      RGB({rgb.r}, {rgb.g}, {rgb.b})
                    </div>
                  </div>
                </div>
              </div>

              {/* Barra Horizontal de Espectro RGB Contínuo */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor="store-rgb-spectrum" className="font-bold text-slate-700 dark:text-slate-300">
                    Espectro de Cor
                  </label>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {hsl.h}°
                  </span>
                </div>
                <div className="relative h-10 flex items-center">
                  <div
                    className="w-full h-5 rounded-full border border-slate-200 dark:border-slate-700 shadow-inner"
                    style={{
                      background:
                        'linear-gradient(to right, #ef4444 0%, #eab308 17%, #22c55e 33%, #06b6d4 50%, #3b82f6 67%, #a855f7 83%, #ef4444 100%)',
                    }}
                    aria-hidden="true"
                  />
                  <span
                    className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-6 h-6 rounded-full border-2 border-white shadow-md ring-1 ring-black/20 transition-[left] duration-75"
                    style={{
                      left: `${(hsl.h / 359) * 100}%`,
                      backgroundColor: normalizedColor,
                    }}
                    aria-hidden="true"
                  />
                  <input
                    id="store-rgb-spectrum"
                    type="range"
                    min={0}
                    max={359}
                    value={hsl.h}
                    onChange={(e) => handleSpectrumChange(Number(e.target.value))}
                    aria-label="Selecionar matiz horizontalmente no espectro RGB"
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  />
                </div>
              </div>

              {/* Barras Horizontais dos Canais R, G, B */}
              <div className="space-y-2.5 pt-1">
                {([
                  {
                    key: 'r' as const,
                    label: 'R',
                    name: 'Vermelho',
                    value: rgb.r,
                    gradient: `linear-gradient(to right, rgb(0, ${rgb.g}, ${rgb.b}), rgb(255, ${rgb.g}, ${rgb.b}))`,
                    textClass: 'text-rose-600 dark:text-rose-400',
                  },
                  {
                    key: 'g' as const,
                    label: 'G',
                    name: 'Verde',
                    value: rgb.g,
                    gradient: `linear-gradient(to right, rgb(${rgb.r}, 0, ${rgb.b}), rgb(${rgb.r}, 255, ${rgb.b}))`,
                    textClass: 'text-emerald-600 dark:text-emerald-400',
                  },
                  {
                    key: 'b' as const,
                    label: 'B',
                    name: 'Azul',
                    value: rgb.b,
                    gradient: `linear-gradient(to right, rgb(${rgb.r}, ${rgb.g}, 0), rgb(${rgb.r}, ${rgb.g}, 255))`,
                    textClass: 'text-blue-600 dark:text-blue-400',
                  },
                ]).map((ch) => (
                  <div key={ch.key} className="flex items-center gap-3">
                    <span
                      className={`w-5 text-xs font-black font-mono shrink-0 ${ch.textClass}`}
                      title={ch.name}
                    >
                      {ch.label}
                    </span>

                    <div className="relative flex-1 h-9 flex items-center">
                      <div
                        className="w-full h-3.5 rounded-full border border-slate-200 dark:border-slate-700"
                        style={{ background: ch.gradient }}
                        aria-hidden="true"
                      />
                      <span
                        className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-5 h-5 rounded-full border-2 border-white shadow-sm ring-1 ring-black/20"
                        style={{
                          left: `${(ch.value / 255) * 100}%`,
                          backgroundColor: normalizedColor,
                        }}
                        aria-hidden="true"
                      />
                      <input
                        type="range"
                        min={0}
                        max={255}
                        value={ch.value}
                        onChange={(e) => updateChannel(ch.key, Number(e.target.value))}
                        aria-label={`Canal ${ch.name} (${ch.label})`}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                    </div>

                    <input
                      type="number"
                      min={0}
                      max={255}
                      value={ch.value}
                      onChange={(e) => updateChannel(ch.key, Number(e.target.value))}
                      aria-label={`Valor numérico ${ch.name}`}
                      className="w-14 px-2 py-1.5 text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono text-xs font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                ))}
              </div>

              {/* Atalhos Rápidos em Faixa Horizontal */}
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 flex-wrap">
                <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                    Sugestões:
                  </span>
                  {STORE_PALETTE_PRESETS.map((preset) => {
                    const selected = normalizedColor === preset.hex.toLowerCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        onClick={() => setEditStoreColor(preset.hex)}
                        title={preset.name}
                        aria-label={`Selecionar cor ${preset.name}`}
                        aria-pressed={selected}
                        className={`w-7 h-7 rounded-lg border flex items-center justify-center text-white shrink-0 transition cursor-pointer ${
                          selected
                            ? 'ring-2 ring-slate-900 dark:ring-white ring-offset-1 border-white scale-105'
                            : 'border-black/15 hover:scale-105'
                        }`}
                        style={{ backgroundColor: preset.hex }}
                      >
                        {selected && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>

                <span className="text-[10px] text-slate-400">
                  Aplicada sutilmente nos detalhes visuais da unidade.
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="submit"
                disabled={isSavingStoreSettings}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-black text-xs shadow-md shadow-emerald-600/20 flex items-center gap-1.5 transition cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{isSavingStoreSettings ? 'Salvando...' : 'Salvar Identidade da Loja'}</span>
              </button>
            </div>
          </form>
        );
      })()}

      {/* Modal Adicionar Funcionário */}
      {isEmployeeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 rounded-2xl bg-emerald-500/10 text-emerald-600">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">Adicionar Funcionário da Loja</h3>
                  <p className="text-[11px] text-slate-400">Atribua matrícula, cargo e restrição de setor</p>
                </div>
              </div>
              <button onClick={() => setIsEmployeeModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEmployee} className="space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider text-[10px] block mb-1">
                  Nome Completo *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex: João Ferreira dos Santos"
                  value={empNome}
                  onChange={e => setEmpNome(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-medium"
                />
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400">
                A matrícula e a senha segura serão geradas automaticamente ao salvar.
                As credenciais serão mostradas uma única vez após a criação.
              </p>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider text-[10px] block mb-1">
                  Cargo Operacional *
                </label>
                <select
                  value={empCargo}
                  onChange={e => { setEmpCargo(e.target.value); if (e.target.value.trim().toLowerCase() !== 'promotor') setEmpCodigoFornecedor(''); }}
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  {roles.map(r => (
                    <option key={r.id} value={r.nome}>{r.nome}</option>
                  ))}
                  <option value="Promotor">Promotor</option>
                  <option value="Operador Geral">Operador Geral</option>
                  <option value="Conferente de Auditoria">Conferente de Auditoria</option>
                  <option value="Fiscal de Prevenção">Fiscal de Prevenção</option>
                </select>
              </div>

              {empCargo.trim().toLowerCase() === 'promotor' && (
                <div>
                  <label htmlFor="emp-codigo-fornecedor" className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider text-[10px] block mb-1">
                    Código do fornecedor *
                  </label>
                  <input
                    id="emp-codigo-fornecedor"
                    type="text"
                    required
                    maxLength={64}
                    autoComplete="off"
                    value={empCodigoFornecedor}
                    onChange={e => setEmpCodigoFornecedor(e.target.value)}
                    placeholder="Informe o código do fornecedor"
                    className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                  />
                </div>
              )}

              {/* PERMISSÃO POR SETOR ESPECÍFICO (Ex: Somente demandas do setor X ou Y) */}
              <div className="p-3 rounded-2xl bg-emerald-500/5 border border-emerald-500/20 space-y-2">
                <label className="font-black text-slate-900 dark:text-white uppercase tracking-wider text-[10px] flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-emerald-500" />
                  Permissão de Demandas por Setor
                </label>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Defina se este operador tem acesso a todos os setores ou somente ao setor sob sua responsabilidade:
                </p>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEmpSetorRestrito('TODOS')}
                    className={`p-2 rounded-xl text-center text-xs font-bold border transition ${
                      empSetorRestrito === 'TODOS'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    Acesso a Todos
                  </button>

                  {SETORES_DE_EQUIPE.map(setor => (
                    <button
                      key={setor}
                      type="button"
                      onClick={() => setEmpSetorRestrito(setor)}
                      className={`p-2 rounded-xl text-center text-xs font-bold border transition ${
                        empSetorRestrito === setor
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      Somente {setor}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsEmployeeModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-500 hover:text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white shadow-md cursor-pointer"
                >
                  Gravar Funcionário
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Criar / Editar Cargo */}
      {isRoleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 rounded-2xl bg-indigo-500/10 text-indigo-600">
                  <Briefcase className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                    {editingRole ? 'Editar Cargo da Loja' : 'Criar Novo Cargo'}
                  </h3>
                  <p className="text-[11px] text-slate-400">Configure as permissões operacionais do cargo</p>
                </div>
              </div>
              <button onClick={() => setIsRoleModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveRole} className="space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider text-[10px] block mb-1">
                  Nome do Cargo *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Conferente de Frios e Perecíveis"
                  value={roleNome}
                  onChange={e => setRoleNome(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider text-[10px] block mb-1">
                  Descrição das Atividades
                </label>
                <input
                  type="text"
                  placeholder="Ex: Auditoria contínua de presença e controle de gôndola"
                  value={roleDescricao}
                  onChange={e => setRoleDescricao(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-medium"
                />
              </div>

              {/* Switches de Permissões */}
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-850 border border-slate-200 dark:border-slate-700 space-y-2.5">
                <span className="font-bold uppercase tracking-wider text-[10px] text-slate-500 block">
                  Permissões de Acesso
                </span>

                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-slate-700 dark:text-slate-300">Pode realizar Auditoria de Presença</span>
                  <input
                    type="checkbox"
                    checked={rolePodeAuditar}
                    onChange={e => setRolePodeAuditar(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-600"
                  />
                </label>

                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-slate-700 dark:text-slate-300">Pode ajustar saldos de estoque</span>
                  <input
                    type="checkbox"
                    checked={rolePodeAjustarEstoque}
                    onChange={e => setRolePodeAjustarEstoque(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-600"
                  />
                </label>

                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-slate-700 dark:text-slate-300">Pode importar planilhas Excel</span>
                  <input
                    type="checkbox"
                    checked={rolePodeImportarPlanilha}
                    onChange={e => setRolePodeImportarPlanilha(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-600"
                  />
                </label>

                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-slate-700 dark:text-slate-300">Pode gerenciar validades e descontos</span>
                  <input
                    type="checkbox"
                    checked={rolePodeGerenciarValidade}
                    onChange={e => setRolePodeGerenciarValidade(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-600"
                  />
                </label>
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider text-[10px] block mb-1">
                  Setor Padrão deste Cargo
                </label>
                <select
                  value={roleSetorRestrito}
                  onChange={e => setRoleSetorRestrito(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="TODOS">Todos os Setores (Geral)</option>
                  {SETORES_DE_EQUIPE.map(s => (
                    <option key={s} value={s}>Somente {s}</option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsRoleModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-500 hover:text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white shadow-md cursor-pointer"
                >
                  Salvar Cargo
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Detalhes, Visualização de Senha e Edição do Funcionário */}
      <EmployeeDetailModal
        isOpen={Boolean(selectedEmployeeForDetail)}
        employee={storeEmployees.find(employee => employee.id === selectedEmployeeForDetail?.id) ?? selectedEmployeeForDetail}
        onClose={() => setSelectedEmployeeForDetail(null)}
      />
    </div>
    </>
  );
};
