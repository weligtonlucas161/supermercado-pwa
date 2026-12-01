/**
 * Categorização automática de produtos de supermercado.
 *
 * O objetivo é transformar descrições curtas/abreviadas de ERP/PDV
 * (ex.: "REF COCA LT 350", "DET YPE 500ML") na categoria/departamento
 * comercial correspondente (ex.: "Bebidas Não Alcoólicas", "Limpeza").
 *
 * Regras:
 * 1. Normaliza a descrição (maiúsculas, sem acentos/pontuação).
 * 2. Expande siglas e abreviações comuns de ERP/PDV.
 * 3. Aplica regras de palavra/frase inteira com prioridade para regras
 *    customizadas da loja e depois para as regras padrão.
 * 4. Mantém "Outros" como fallback seguro.
 */

export const PRODUCT_CATEGORIES = [
  'Bebê e Infantil',
  'Pet Shop',
  'Higiene Pessoal e Perfumaria',
  'Limpeza',
  'Bebidas Alcoólicas',
  'Bebidas Não Alcoólicas',
  'Laticínios',
  'Frios e Embutidos',
  'Açougue/Aves/Peixaria',
  'Congelados',
  'Padaria e Confeitaria',
  'Biscoitos/Doces/Matinal',
  'Hortifrúti',
  'Mercearia e Grãos',
  'Descartáveis e Utilidades',
  'Outros',
] as const;

export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export type CategoryRules = Record<string, ProductCategory>;

/**
 * Expansão de siglas/abreviações comuns em exportações de ERP/PDV.
 * A chave deve estar sem acentos e em maiúsculas (texto já normalizado).
 */
const ABBREVIATIONS: Record<string, string> = {
  REF: 'REFRIGERANTE',
  REFRIG: 'REFRIGERANTE',
  DET: 'DETERGENTE',
  LT: 'LEITE',
  QJ: 'QUEIJO',
  ARR: 'ARROZ',
  FJ: 'FEIJAO',
  BISC: 'BISCOITO',
  BOL: 'BOLACHA',
  SAB: 'SABAO',
  SH: 'SHAMPOO',
  FRG: 'FRANGO',
  BOV: 'BOVINO',
  CERV: 'CERVEJA',
  VINH: 'VINHO',
  OLE: 'OLEO',
  MAC: 'MACARRAO',
  PAO: 'PAO',
  FRUT: 'FRUTA',
  LEG: 'LEGUME',
  AMAC: 'AMACIANTE',
  DESINF: 'DESINFETANTE',
  SABON: 'SABONETE',
  COND: 'CONDICIONADOR',
  DESOD: 'DESODORANTE',
  IOG: 'IOGURTE',
  MANT: 'MANTEIGA',
  REQ: 'REQUEIJAO',
  PRES: 'PRESUNTO',
  MORT: 'MORTADELA',
  SALAM: 'SALAME',
  PIZ: 'PIZZA',
  SORV: 'SORVETE',
  CHOCO: 'CHOCOLATE',
  TOM: 'TOMATE',
  CEB: 'CEBOLA',
  BAT: 'BATATA',
  ALF: 'ALFACE',
  BAN: 'BANANA',
  LAR: 'LARANJA',
  LIM: 'LIMAO',
  ACUC: 'ACUCAR',
  FAR: 'FARINHA',
  MOL: 'MOLHO',
  MIL: 'MILHO',
  ERV: 'ERVILHA',
  GUARD: 'GUARDANAPO',
  DESC: 'DESCARTAVEL',
};

/**
 * Regras padrão por departamento. A ordem importa: categorias mais
 * específicas devem vir antes das mais genéricas.
 */
const CATEGORY_RULES: Record<ProductCategory, string[]> = {
  'Bebê e Infantil': [
    'FRALDA',
    'MAMADEIRA',
    'PAPINHA',
    'CHUPETA',
    'TALCO BEBE',
    'LENCO UMEDECIDO',
    'BEBE',
    'INFANTIL',
    'FORMULA INFANTIL',
  ],
  'Pet Shop': [
    'RACAO',
    'PET',
    'GATO',
    'CACHORRO',
    'AREIA GATOS',
    'AREIA HIGIENICA',
    'BRINQUEDO PET',
    'PETISCO',
    'OSSO',
  ],
  'Higiene Pessoal e Perfumaria': [
    'SABONETE',
    'SHAMPOO',
    'CONDICIONADOR',
    'DESODORANTE',
    'CREME DENTAL',
    'ESCOVA DENTE',
    'FIO DENTAL',
    'ENXAGUANTE',
    'PERFUME',
    'COLONIA',
    'ALGODAO',
    'ABSORVENTE',
    'FRALDA GERIATRICA',
    'BARBEADOR',
    'LAMINA',
    'HIDRATANTE',
    'PROTETOR SOLAR',
    'MAQUIAGEM',
    'HIGIENE',
    'COTONETE',
    'ESCOVA DE CABELO',
  ],
  Limpeza: [
    'DETERGENTE',
    'SABAO EM PO',
    'SABAO LIQUIDO',
    'AMACIANTE',
    'DESINFETANTE',
    'AGUA SANITARIA',
    'CLORO',
    'ALCOOL',
    'LIMPADOR',
    'ESPONJA',
    'SABAO',
    'MULTIUSO',
    'DESENGORDURANTE',
    'REMOVEDOR',
    'CERA',
    'SACO DE LIXO',
    'VASSOURA',
    'RODO',
    'LIMPADOR DE PISO',
  ],
  'Bebidas Alcoólicas': [
    'CERVEJA',
    'CHOPP',
    'VINHO',
    'VODKA',
    'WHISKY',
    'UISQUE',
    'GIN',
    'CACHACA',
    'SPUMANTE',
    'ESPUMANTE',
    'LICOR',
    'TEQUILA',
    'RUM',
    'SAQUE',
    'BEBIDA ALCoolICA',
  ],
  'Bebidas Não Alcoólicas': [
    'REFRIGERANTE',
    'SUCO',
    'AGUA MINERAL',
    'AGUA COM GAS',
    'AGUA TONICA',
    'TONICA',
    'ENERGETICO',
    'ISOTONICO',
    'CHA',
    'CHAS',
    'REFRESCO',
    'XAROPE',
  ],
  Laticínios: [
    'LEITE',
    'IOGURTE',
    'QUEIJO',
    'MANTEIGA',
    'CREME DE LEITE',
    'REQUEIJAO',
    'COALHADA',
    'MUSSARELA',
    'PRATO',
    'PARMESAO',
    'RICOTA',
    'LEITE CONDENSADO',
    'LEITE EM PO',
    'BEBIDA LACTEA',
  ],
  'Frios e Embutidos': [
    'PRESUNTO',
    'SALAME',
    'MORTADELA',
    'COPPA',
    'APRESUNTADO',
    'LINGUICA',
    'SALSICHA',
    'BOLONHA',
    'PEITO DE PERU',
    'BLANQUET',
  ],
  'Açougue/Aves/Peixaria': [
    'CARNE',
    'FRANGO',
    'BOVINO',
    'SUINO',
    'PEIXE',
    'CAMARAO',
    'COSTELA',
    'ALCATRA',
    'PICANHA',
    'PATO',
    'PERU',
    'FILE',
    'MOIDA',
    'ACEM',
    'LOMBO',
    'BACON',
    'CALABRESA',
    'TILAPIA',
    'SALMAO',
  ],
  Congelados: [
    'PIZZA CONGELADA',
    'LASANHA CONGELADA',
    'NUGGETS',
    'BATATA CONGELADA',
    'SORVETE',
    'GELO',
    'CONGELADO',
    'HAMBURGUER CONGELADO',
    'POLPA CONGELADA',
  ],
  'Padaria e Confeitaria': [
    'PAO',
    'BOLO',
    'TORRADA',
    'SONHO',
    'CROISSANT',
    'CONFEITARIA',
    'ROSCA',
    'BISNAGA',
    'PÃO DE QUEIJO',
    'BAGUETE',
    'DOCE DE PADARIA',
  ],
  'Biscoitos/Doces/Matinal': [
    'BISCOITO',
    'BOLACHA',
    'CHOCOLATE',
    'BALA',
    'GOMA',
    'CEREAL',
    'GRANOLA',
    'GELEIA',
    'MEL',
    'ACHOCOLATADO',
    'CAFE',
    'CAPSULA DE CAFE',
    'CHÁ',
    'WAFFER',
    'COOKIE',
    'BOMBOM',
    'PASTA DE AMENDOIM',
  ],
  Hortifrúti: [
    'TOMATE',
    'CEBOLA',
    'BATATA',
    'ALFACE',
    'BANANA',
    'MACA',
    'LARANJA',
    'LIMAO',
    'MAMAO',
    'MELANCIA',
    'MELAO',
    'UVA',
    'PERA',
    'PEPINO',
    'CENOURA',
    'ABOBORA',
    'ABOBRINHA',
    'BRACOLIS',
    'BROCOLIS',
    'COUVE',
    'REPOLHO',
    'LEGUME',
    'FRUTA',
    'VERDURA',
  ],
  'Mercearia e Grãos': [
    'ARROZ',
    'FEIJAO',
    'MACARRAO',
    'OLEO',
    'AZEITE',
    'SAL',
    'ACUCAR',
    'FARINHA',
    'MOLHO TOMATE',
    'EXTRATO DE TOMATE',
    'MILHO',
    'ERVILHA',
    'GRAO DE BICO',
    'LENTILHA',
    'ATUM',
    'SARDINHA',
    'PESSEGO EM CALDA',
    'GOIABADA',
    'DOCE EM COMPOTA',
    'VINAGRE',
    'MAIONESE',
    'KETCHUP',
    'MOSTARDA',
    'TEMPERO',
    'CALDO',
    'PIPOCA',
    'AMENDOIM',
    'CASTANHA',
    'NOZ',
    'AVEIA',
    'QUINOA',
    'FAROFA',
    'COCO',
    'LEITE DE COCO',
    'BEBIDA VEGETAL',
    'MASSA',
    'LAMEN',
    'YAKISSOBA',
  ],
  'Descartáveis e Utilidades': [
    'COPO DESCARTAVEL',
    'PRATO DESCARTAVEL',
    'GUARDANAPO',
    'PAPEL ALUMINIO',
    'PLASTICO FILME',
    'VELA',
    'PILHA',
    'LANTERNA',
    'FOSFORO',
    'ISQUEIRO',
    'SACO ZIP',
    'POTE DESCARTAVEL',
    'TALHER DESCARTAVEL',
    'EMBALAGEM',
    'UTILIDADE',
    'BAZAR',
  ],
  Outros: [],
};

const STOP_WORDS = new Set([
  'DE', 'DA', 'DO', 'DAS', 'DOS', 'COM', 'SEM', 'E', 'A', 'O', 'AS', 'OS',
  'EM', 'NO', 'NA', 'NOS', 'NAS', 'PARA', 'POR', 'TIPO', 'SABOR', 'SORTIDO',
  'TRADICIONAL', 'ORIGINAL', 'INTEGRAL', 'DESNATADO', 'SEMIDESNATADO',
  'UN', 'UND', 'UNIDADE', 'UNIDADES', 'CX', 'CAIXA', 'PCT', 'PACOTE',
  'KG', 'G', 'GR', 'ML', 'L', 'LT', 'LITRO', 'LITROS', 'GARRAFA',
  'LATA', 'FRASCO', 'POTE', 'SACHE', 'SACHET', 'DISPLAY', 'FARDO',
  'PRODUTO', 'PRODUTOS', 'ITEM', 'ITENS', 'MERCADORIA', 'ESTOQUE',
  'PESO', 'LIQUIDO', 'SOLIDO', 'CONTEUDO', 'EMBALAGEM', 'PACK',
  'GRANDE', 'PEQUENO', 'MEDIO', 'EXTRA', 'SUPER', 'PREMIUM',
]);

const GENERIC_CATEGORIES = new Set([
  'GERAL',
  'OUTROS',
  'OUTRO',
  'SEM CATEGORIA',
  'NAO INFORMADO',
  'NAO INFORMADA',
  'NÃO INFORMADO',
  'NÃO INFORMADA',
  'DIVERSOS',
  'DIVERSAS',
  'ESTOQUE',
  'PRODUTOS',
  'PRODUTO',
  'MERCADORIAS',
  'ALIMENTOS',
  'BAZAR GERAL',
  'NA',
  'N A',
  'N/A',
  'SEM SETOR',
  '-',
]);

const CATEGORY_ABBREVIATIONS: Record<string, ProductCategory> = {
  BEB: 'Bebidas Não Alcoólicas',
  BEBIDA: 'Bebidas Não Alcoólicas',
  BEBIDAS: 'Bebidas Não Alcoólicas',
  REFRIG: 'Bebidas Não Alcoólicas',
  REFRIGERANTE: 'Bebidas Não Alcoólicas',
  ALC: 'Bebidas Alcoólicas',
  ALCOOLICA: 'Bebidas Alcoólicas',
  ALCOOLICAS: 'Bebidas Alcoólicas',
  LIMP: 'Limpeza',
  LIMPEZA: 'Limpeza',
  HIG: 'Higiene Pessoal e Perfumaria',
  HIGIENE: 'Higiene Pessoal e Perfumaria',
  PERFUMARIA: 'Higiene Pessoal e Perfumaria',
  LATIC: 'Laticínios',
  LATICINIOS: 'Laticínios',
  FRIOS: 'Frios e Embutidos',
  EMBUTIDOS: 'Frios e Embutidos',
  ACOUGUE: 'Açougue/Aves/Peixaria',
  AVES: 'Açougue/Aves/Peixaria',
  PEIXARIA: 'Açougue/Aves/Peixaria',
  CONG: 'Congelados',
  CONGELADOS: 'Congelados',
  PAD: 'Padaria e Confeitaria',
  PADARIA: 'Padaria e Confeitaria',
  CONFEITARIA: 'Padaria e Confeitaria',
  BISC: 'Biscoitos/Doces/Matinal',
  BISCOITOS: 'Biscoitos/Doces/Matinal',
  DOCES: 'Biscoitos/Doces/Matinal',
  MATINAL: 'Biscoitos/Doces/Matinal',
  HORT: 'Hortifrúti',
  HORTIFRUTI: 'Hortifrúti',
  MERC: 'Mercearia e Grãos',
  MERCEARIA: 'Mercearia e Grãos',
  GRAOS: 'Mercearia e Grãos',
  DESC: 'Descartáveis e Utilidades',
  DESCARTAVEIS: 'Descartáveis e Utilidades',
  UTILIDADES: 'Descartáveis e Utilidades',
  PET: 'Pet Shop',
  INF: 'Bebê e Infantil',
  INFANTIL: 'Bebê e Infantil',
  BEBE: 'Bebê e Infantil',
};

/**
 * Normaliza uma descrição: maiúsculas, sem acentos/pontuação, com
 * expansão de siglas e limpeza de espaços.
 */
export function normalizeDescription(description: string): string {
  if (!description) return '';

  let normalized = String(description).toUpperCase();

  // Remove acentos
  normalized = normalized.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  // Troca pontuação por espaço (preserva letras/números)
  normalized = normalized.replace(/[^A-Z0-9\s]/g, ' ');

  // Expande siglas palavra por palavra
  const words = normalized.split(/\s+/).filter(Boolean);
  const expandedWords = words.map(word => ABBREVIATIONS[word] || word);

  return expandedWords.join(' ').replace(/\s+/g, ' ').trim();
}

/** Verifica se a categoria informada é vazia ou genérica. */
export function isGenericCategory(category?: string | null): boolean {
  const normalized = normalizeDescription(category || '');
  if (!normalized) return true;
  return GENERIC_CATEGORIES.has(normalized);
}

/** Converte abreviações de categoria em departamentos completos. */
function expandCategoryAbbreviation(normalizedCategory: string): ProductCategory | null {
  return CATEGORY_ABBREVIATIONS[normalizedCategory] || null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesKeyword(normalizedText: string, keyword: string): boolean {
  const normalizedKeyword = normalizeDescription(keyword);
  if (!normalizedKeyword) return false;
  const regex = new RegExp(`(?:^|\\s)${escapeRegExp(normalizedKeyword)}(?:$|\\s)`, 'i');
  return regex.test(normalizedText);
}

/**
 * Categoriza uma descrição de produto nas regras padrão + regras da loja.
 * As regras customizadas têm prioridade máxima.
 */
export function categorizeProduct(
  productName: string,
  customRules?: CategoryRules | null
): ProductCategory {
  const normalized = normalizeDescription(productName);
  if (!normalized) return 'Outros';

  // 1. Regras customizadas da loja (maior prioridade)
  if (customRules) {
    for (const [keyword, category] of Object.entries(customRules)) {
      if (matchesKeyword(normalized, keyword)) {
        return category;
      }
    }
  }

  // 2. Regras padrão por departamento
  for (const category of PRODUCT_CATEGORIES) {
    if (category === 'Outros') continue;
    const keywords = CATEGORY_RULES[category] || [];
    for (const keyword of keywords) {
      if (matchesKeyword(normalized, keyword)) {
        return category;
      }
    }
  }

  return 'Outros';
}

/**
 * Resolve a categoria final de um item importado.
 *
 * - Categoria vazia, genérica ou abreviada => categorização automática.
 * - Categoria já reconhecida (ex.: "Laticínios") => mantém a informada.
 */
export function resolveCategory(
  rawCategory: string | undefined | null,
  productName: string,
  customRules?: CategoryRules | null
): ProductCategory {
  const normalized = normalizeDescription(rawCategory || '');

  if (normalized && !GENERIC_CATEGORIES.has(normalized)) {
    const exact = PRODUCT_CATEGORIES.find(
      category => normalizeDescription(category) === normalized
    );
    if (exact) return exact;

    const abbreviated = expandCategoryAbbreviation(normalized);
    if (abbreviated) return abbreviated;
  }

  return categorizeProduct(productName, customRules);
}

/**
 * Extrai a palavra-chave principal do produto para alimentar o dicionário
 * customizado da loja após uma correção manual de categoria.
 */
export function extractPrimaryKeyword(
  productName: string,
  category: ProductCategory = 'Outros'
): string {
  const normalized = normalizeDescription(productName);
  if (!normalized) return '';

  const words = normalized
    .split(' ')
    .filter(word => {
      if (!word || word.length < 3) return false;
      if (STOP_WORDS.has(word)) return false;
      if (/^\d+$/.test(word)) return false;
      if (/^\d+(ML|L|G|KG|UN|UND|CX|PCT|MG)$/.test(word)) return false;
      return true;
    });

  if (words.length === 0) return '';

  const categoryKeywords = new Set(
    (CATEGORY_RULES[category] || [])
      .flatMap(keyword => normalizeDescription(keyword).split(' '))
      .filter(Boolean)
  );

  const matching = words.filter(word => categoryKeywords.has(word));
  if (matching.length > 0) {
    return matching.sort((a, b) => b.length - a.length)[0];
  }

  // Fallback: maior palavra significativa (normalmente o substantivo principal).
  return [...words].sort((a, b) => b.length - a.length)[0];
}

// ============================================================================
// DETECÇÃO AUTOMÁTICA DE MARCAS DE SUPERMERCADO
// ============================================================================

export interface BrandRule {
  brand: string;
  aliases: string[];
}

export const BRAND_RULES: BrandRule[] = [
  // Bebidas Não Alcoólicas & Alcoólicas
  { brand: 'Coca-Cola', aliases: ['COCA COLA', 'COCA-COLA', 'COCA'] },
  { brand: 'Pepsi', aliases: ['PEPSI', 'PEPSI COLA'] },
  { brand: 'Guaraná Antarctica', aliases: ['GUARANA ANTARCTICA', 'ANTARCTICA'] },
  { brand: 'Fanta', aliases: ['FANTA'] },
  { brand: 'Sprite', aliases: ['SPRITE'] },
  { brand: 'Kuat', aliases: ['KUAT'] },
  { brand: 'Schweppes', aliases: ['SCHWEPPES'] },
  { brand: 'Del Valle', aliases: ['DEL VALLE', 'DELVALLE'] },
  { brand: 'Sufresh', aliases: ['SUFRESH'] },
  { brand: 'Red Bull', aliases: ['RED BULL', 'REDBULL'] },
  { brand: 'Monster', aliases: ['MONSTER'] },
  { brand: 'Brahma', aliases: ['BRAHMA'] },
  { brand: 'Skol', aliases: ['SKOL'] },
  { brand: 'Heineken', aliases: ['HEINEKEN'] },
  { brand: 'Amstel', aliases: ['AMSTEL'] },
  { brand: 'Budweiser', aliases: ['BUDWEISER'] },
  { brand: 'Spaten', aliases: ['SPATEN'] },
  { brand: 'Corona', aliases: ['CORONA'] },
  { brand: 'Stella Artois', aliases: ['STELLA ARTOIS'] },
  { brand: 'Itaipava', aliases: ['ITAIPAVA'] },
  { brand: 'Petra', aliases: ['PETRA'] },
  { brand: 'Bohemia', aliases: ['BOHEMIA'] },
  { brand: 'Crystal', aliases: ['CRYSTAL'] },
  { brand: 'Minalba', aliases: ['MINALBA'] },
  { brand: 'Bonafont', aliases: ['BONAFONT'] },

  // Laticínios & Frios / Carnes
  { brand: 'Italac', aliases: ['ITALAC'] },
  { brand: 'Piracanjuba', aliases: ['PIRACANJUBA'] },
  { brand: 'Parmalat', aliases: ['PARMALAT'] },
  { brand: 'Elegê', aliases: ['ELEGE'] },
  { brand: 'Itambé', aliases: ['ITAMBE'] },
  { brand: 'Danone', aliases: ['DANONE', 'DANONINHO', 'ACTIVIA'] },
  { brand: 'Vigor', aliases: ['VIGOR'] },
  { brand: 'Batavo', aliases: ['BATAVO'] },
  { brand: 'Nestlé', aliases: ['NESTLE', 'NINHO', 'MOLICO', 'CHAMYTO', 'CHANDELLE', 'NESCAU', 'NESCAFE', 'MAGGI', 'GAROTO'] },
  { brand: 'Président', aliases: ['PRESIDENT'] },
  { brand: 'Polenghi', aliases: ['POLENGHI'] },
  { brand: 'Tirolez', aliases: ['TIROLEZ'] },
  { brand: 'Scala', aliases: ['SCALA'] },
  { brand: 'Aviação', aliases: ['AVIACAO'] },
  { brand: 'Qualy', aliases: ['QUALY'] },
  { brand: 'Doriana', aliases: ['DORIANA'] },
  { brand: 'Delícia', aliases: ['DELICIA'] },
  { brand: 'Becel', aliases: ['BECEL'] },
  { brand: 'Sadia', aliases: ['SADIA'] },
  { brand: 'Perdigão', aliases: ['PERDIGAO'] },
  { brand: 'Seara', aliases: ['SEARA'] },
  { brand: 'Aurora', aliases: ['AURORA'] },
  { brand: 'Friboi', aliases: ['FRIBOI'] },
  { brand: 'Swift', aliases: ['SWIFT'] },
  { brand: 'Ceratti', aliases: ['CERATTI'] },
  { brand: 'Pif Paf', aliases: ['PIF PAF'] },

  // Mercearia, Grãos, Massas & Condimentos
  { brand: 'Tio João', aliases: ['TIO JOAO'] },
  { brand: 'Camil', aliases: ['CAMIL'] },
  { brand: 'Kicaldo', aliases: ['KICALDO'] },
  { brand: 'Broto Legal', aliases: ['BROTO LEGAL'] },
  { brand: 'Prato Fino', aliases: ['PRATO FINO'] },
  { brand: 'Urbano', aliases: ['URBANO'] },
  { brand: 'Soya', aliases: ['SOYA'] },
  { brand: 'Liza', aliases: ['LIZA'] },
  { brand: 'Gallo', aliases: ['GALLO'] },
  { brand: 'Andorinha', aliases: ['ANDORINHA'] },
  { brand: 'Borges', aliases: ['BORGES'] },
  { brand: 'Renata', aliases: ['RENATA'] },
  { brand: 'Barilla', aliases: ['BARILLA'] },
  { brand: 'Adria', aliases: ['ADRIA'] },
  { brand: 'Galo', aliases: ['GALO'] },
  { brand: 'Nissin', aliases: ['NISSIN', 'MIOJO'] },
  { brand: 'Dona Benta', aliases: ['DONA BENTA'] },
  { brand: 'União', aliases: ['UNIAO'] },
  { brand: 'Caravelas', aliases: ['CARAVELAS'] },
  { brand: 'Cisne', aliases: ['CISNE'] },
  { brand: 'Lebre', aliases: ['LEBRE'] },
  { brand: 'Heinz', aliases: ['HEINZ'] },
  { brand: 'Hellmanns', aliases: ['HELLMANNS', 'HELLMANN'] },
  { brand: 'Arisco', aliases: ['ARISCO'] },
  { brand: 'Knorr', aliases: ['KNORR'] },
  { brand: 'Sazón', aliases: ['SAZON'] },
  { brand: 'Quero', aliases: ['QUERO'] },
  { brand: 'Elefante', aliases: ['ELEFANTE'] },
  { brand: 'Fugini', aliases: ['FUGINI'] },
  { brand: 'Predilecta', aliases: ['PREDILECTA'] },
  { brand: 'Gomes da Costa', aliases: ['GOMES DA COSTA'] },
  { brand: 'Coqueiro', aliases: ['COQUEIRO'] },
  { brand: 'Yoki', aliases: ['YOKI'] },
  { brand: 'Kitano', aliases: ['KITANO'] },

  // Café, Matinal, Biscoitos & Doces
  { brand: 'Pilão', aliases: ['PILAO'] },
  { brand: 'Melitta', aliases: ['MELITTA'] },
  { brand: '3 Corações', aliases: ['3 CORACOES', 'TRES CORACOES'] },
  { brand: 'Pelé', aliases: ['CAFE PELE', 'PELE'] },
  { brand: 'Toddy', aliases: ['TODDY'] },
  { brand: 'Quaker', aliases: ['QUAKER'] },
  { brand: 'Kelloggs', aliases: ['KELLOGGS', 'SUCRILHOS'] },
  { brand: 'Bauducco', aliases: ['BAUDUCCO'] },
  { brand: 'Visconti', aliases: ['VISCONTI'] },
  { brand: 'Lacta', aliases: ['LACTA', 'BIS LACTA', 'SONHO DE VALSA'] },
  { brand: 'Hersheys', aliases: ['HERSHEYS', 'HERSHEY'] },
  { brand: 'Arcor', aliases: ['ARCOR'] },
  { brand: 'Marilan', aliases: ['MARILAN'] },
  { brand: 'Mabel', aliases: ['MABEL'] },
  { brand: 'Oreo', aliases: ['OREO'] },
  { brand: 'Passatempo', aliases: ['PASSATEMPO'] },
  { brand: 'Piraquê', aliases: ['PIRAQUE'] },
  { brand: 'Vitarella', aliases: ['VITARELLA'] },
  { brand: 'Elma Chips', aliases: ['ELMA CHIPS', 'DORITOS', 'CHEETOS', 'RUFFLES', 'FANDANGOS'] },
  { brand: 'Pringles', aliases: ['PRINGLES'] },
  { brand: 'Fini', aliases: ['FINI'] },
  { brand: 'Halls', aliases: ['HALLS'] },
  { brand: 'Trident', aliases: ['TRIDENT'] },

  // Limpeza
  { brand: 'Ypê', aliases: ['YPE'] },
  { brand: 'Omo', aliases: ['OMO'] },
  { brand: 'Brilhante', aliases: ['BRILHANTE'] },
  { brand: 'Ariel', aliases: ['ARIEL'] },
  { brand: 'Tixan', aliases: ['TIXAN'] },
  { brand: 'Comfort', aliases: ['COMFORT'] },
  { brand: 'Downy', aliases: ['DOWNY'] },
  { brand: 'Veja', aliases: ['VEJA'] },
  { brand: 'Vanish', aliases: ['VANISH'] },
  { brand: 'Pinho Sol', aliases: ['PINHO SOL'] },
  { brand: 'Qboa', aliases: ['QBOA', 'Q BOA'] },
  { brand: 'Limpol', aliases: ['LIMPOL'] },
  { brand: 'Minuano', aliases: ['MINUANO'] },
  { brand: 'Bombril', aliases: ['BOMBRIL', 'MON BIJOU'] },
  { brand: 'Scotch-Brite', aliases: ['SCOTCH BRITE'] },
  { brand: 'SBP', aliases: ['SBP'] },
  { brand: 'Raid', aliases: ['RAID'] },

  // Higiene Pessoal, Bebê & Pet
  { brand: 'Dove', aliases: ['DOVE'] },
  { brand: 'Lux', aliases: ['LUX'] },
  { brand: 'Protex', aliases: ['PROTEX'] },
  { brand: 'Palmolive', aliases: ['PALMOLIVE'] },
  { brand: 'Rexona', aliases: ['REXONA'] },
  { brand: 'Nivea', aliases: ['NIVEA'] },
  { brand: 'Colgate', aliases: ['COLGATE'] },
  { brand: 'Oral-B', aliases: ['ORAL B', 'ORAL-B'] },
  { brand: 'Sorriso', aliases: ['SORRISO'] },
  { brand: 'Pantene', aliases: ['PANTENE'] },
  { brand: 'Seda', aliases: ['SEDA'] },
  { brand: 'Elseve', aliases: ['ELSEVE'] },
  { brand: 'Head & Shoulders', aliases: ['HEAD SHOULDERS'] },
  { brand: 'Johnsons', aliases: ['JOHNSONS', 'JOHNSON'] },
  { brand: 'Neve', aliases: ['NEVE'] },
  { brand: 'Personal', aliases: ['PERSONAL'] },
  { brand: 'Pampers', aliases: ['PAMPERS'] },
  { brand: 'Huggies', aliases: ['HUGGIES'] },
  { brand: 'Always', aliases: ['ALWAYS'] },
  { brand: 'Intimus', aliases: ['INTIMUS'] },
  { brand: 'Gillette', aliases: ['GILLETTE'] },
  { brand: 'Pedigree', aliases: ['PEDIGREE'] },
  { brand: 'Whiskas', aliases: ['WHISKAS'] },
  { brand: 'Golden', aliases: ['GOLDEN'] },
  { brand: 'Magnus', aliases: ['MAGNUS'] },
];

export const KNOWN_BRANDS: string[] = BRAND_RULES.map(r => r.brand);

/**
 * Identifica a marca automaticamente a partir da descrição do produto
 * (e opcionalmente do código/nome do fornecedor), sem entrada manual.
 */
export function detectProductBrand(productName: string): string {
  const rawUpper = String(productName || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!rawUpper) return 'Sem Marca';

  for (const rule of BRAND_RULES) {
    for (const alias of rule.aliases) {
      const normalizedAlias = alias
        .toUpperCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!normalizedAlias) continue;
      const regex = new RegExp(`(?:^|\\s)${escapeRegExp(normalizedAlias)}(?:$|\\s)`, 'i');
      if (regex.test(rawUpper)) {
        return rule.brand;
      }
    }
  }

  return 'Outras Marcas';
}

export function resolveBrand(rawBrand: string | undefined | null, productName: string): string {
  const clean = String(rawBrand || '').trim();
  if (clean && !['OUTRAS MARCAS', 'SEM MARCA', 'GERAL', 'N/A', '-'].includes(clean.toUpperCase())) {
    return clean;
  }
  return detectProductBrand(productName);
}

export function autoClassifyProduct(
  productName: string,
  rawCategory?: string | null,
  rawBrand?: string | null,
  customRules?: CategoryRules | null
): { department: ProductCategory; brand: string } {
  return {
    department: resolveCategory(rawCategory, productName, customRules),
    brand: resolveBrand(rawBrand, productName),
  };
}

// ============================================================================
// PADRONIZAÇÃO / EMBELEZAMENTO DE NOMES NA IMPORTAÇÃO
// ============================================================================

const PRETTY_EXPANSIONS: Record<string, string> = {
  REFRIG: 'Refrigerante',
  REFR: 'Refrigerante',
  DET: 'Detergente',
  LIQ: 'Líquido',
  BISC: 'Biscoito',
  BOL: 'Bolacha',
  RECH: 'Recheado',
  CHOC: 'Chocolate',
  CHOCO: 'Chocolate',
  TRAD: 'Tradicional',
  ORIG: 'Original',
  INTEG: 'Integral',
  DESN: 'Desnatado',
  DESNAT: 'Desnatado',
  SEMIDESN: 'Semidesnatado',
  QJ: 'Queijo',
  QUEIJ: 'Queijo',
  MANT: 'Manteiga',
  MARG: 'Margarina',
  REQ: 'Requeijão',
  IOG: 'Iogurte',
  CERV: 'Cerveja',
  VINH: 'Vinho',
  MAC: 'Macarrão',
  MACAR: 'Macarrão',
  ACUC: 'Açúcar',
  CAF: 'Café',
  SAB: 'Sabão',
  SABON: 'Sabonete',
  DESINF: 'Desinfetante',
  AMAC: 'Amaciante',
  DESOD: 'Desodorante',
  SH: 'Shampoo',
  SHAMP: 'Shampoo',
  CONDIC: 'Condicionador',
  PROT: 'Protetor',
  PRES: 'Presunto',
  MORT: 'Mortadela',
  LING: 'Linguiça',
  FRG: 'Frango',
  BOV: 'Bovino',
  SUI: 'Suíno',
  MUSS: 'Mussarela',
  CALAB: 'Calabresa',
  SALS: 'Salsicha',
  FAR: 'Farinha',
  MOL: 'Molho',
  EXT: 'Extrato',
  ERV: 'Ervilha',
  AZEIT: 'Azeitona',
  GUARD: 'Guardanapo',
  DESC: 'Descartável',
  AG: 'Água',
  MIN: 'Mineral',
  PERF: 'Perfeita',
  LAV: 'Lavagem',
  PARB: 'Parboilizado',
  AROM: 'Aromatizado',
  SANIT: 'Sanitária',
  CREM: 'Creme',
  DENT: 'Dental',
  PAST: 'Pastilha',
  POLP: 'Polpa',
  SUCR: 'Sucrilhos',
  ACHOC: 'Achocolatado',
  MAION: 'Maionese',
  TEMPER: 'Tempero',
  HAMB: 'Hambúrguer',
  SORV: 'Sorvete',
  BAT: 'Batata',
  CEB: 'Cebola',
  TOM: 'Tomate',
  ALF: 'Alface',
  BAN: 'Banana',
  LAR: 'Laranja',
  LIM: 'Limão',
  SALAM: 'Salame',
  ARR: 'Arroz',
  FJ: 'Feijão',
  OLE: 'Óleo',
  LN: 'Long Neck',
};

const PORTUGUESE_ACCENTS: Record<string, string> = {
  AGUA: 'Água',
  ACUCAR: 'Açúcar',
  CAFE: 'Café',
  MACARRAO: 'Macarrão',
  FEIJAO: 'Feijão',
  SABAO: 'Sabão',
  LIMAO: 'Limão',
  MACA: 'Maçã',
  MARACUJA: 'Maracujá',
  PAO: 'Pão',
  PAES: 'Pães',
  GUARANA: 'Guaraná',
  GAS: 'Gás',
  LIQUIDO: 'Líquido',
  LIQUIDA: 'Líquida',
  REQUEIJAO: 'Requeijão',
  LINGUICA: 'Linguiça',
  CORACAO: 'Coração',
  CORACOES: 'Corações',
  ACAI: 'Açaí',
  CACHACA: 'Cachaça',
  PESSEGO: 'Pêssego',
  MELAO: 'Melão',
  MAMAO: 'Mamão',
  BROCOLIS: 'Brócolis',
  ABOBORA: 'Abóbora',
  RUCULA: 'Rúcula',
  ALCOOL: 'Álcool',
  SANITARIA: 'Sanitária',
  CLASSICO: 'Clássico',
  CLASSICA: 'Clássica',
  MEDIA: 'Média',
  MEDIO: 'Médio',
  OLEO: 'Óleo',
  PO: 'Pó',
  CHA: 'Chá',
  CHAS: 'Chás',
  UNIAO: 'União',
  NESTLE: 'Nestlé',
  YPE: 'Ypê',
  ITAMBE: 'Itambé',
  ELEGE: 'Elegê',
  PILAO: 'Pilão',
  PIRAQUE: 'Piraquê',
  SAZON: 'Sazón',
  PRESIDENT: 'Président',
  PELE: 'Pelé',
  DELICIA: 'Delícia',
  PERDIGAO: 'Perdigão',
  AVIACAO: 'Aviação',
  SAO: 'São',
  JOAO: 'João',
  DOCE: 'Doce',
  RACAO: 'Ração',
  HIGIENICA: 'Higiênica',
  DESCARTAVEL: 'Descartável',
  ENERGETICO: 'Energético',
  ISOTONICO: 'Isotônico',
  LACTEA: 'Láctea',
  PROTEICO: 'Proteico',
  ORGANICO: 'Orgânico',
  ORGANICA: 'Orgânica',
  ZERO: 'Zero',
};

const LOWERCASE_CONNECTORS = new Set([
  'DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'COM', 'SEM', 'PARA', 'EM', 'NO', 'NA', 'NOS', 'NAS', 'AO', 'AOS', 'A', 'O',
]);

const UPPERCASE_ACRONYMS = new Set([
  'PET', 'UHT', 'TV', 'LED', 'HD', 'USB', 'DVD', 'SBP', 'BOPP', 'PVC', 'AA', 'AAA', 'PH', 'UV', 'BBQ', 'IPA', 'PILSEN',
]);

const BRAND_CASING_MAP: Record<string, string> = {
  'COCA COLA': 'Coca-Cola',
  'COCA-COLA': 'Coca-Cola',
  'DEL VALLE': 'Del Valle',
  'RED BULL': 'Red Bull',
  'STELLA ARTOIS': 'Stella Artois',
  'PIF PAF': 'Pif Paf',
  'TIO JOAO': 'Tio João',
  'BROTO LEGAL': 'Broto Legal',
  'PRATO FINO': 'Prato Fino',
  'DONA BENTA': 'Dona Benta',
  'GOMES DA COSTA': 'Gomes da Costa',
  '3 CORACOES': '3 Corações',
  'ELMA CHIPS': 'Elma Chips',
  'PINHO SOL': 'Pinho Sol',
  'MON BIJOU': 'Mon Bijou',
  'SCOTCH BRITE': 'Scotch-Brite',
  'ORAL B': 'Oral-B',
  'HEAD SHOULDERS': 'Head & Shoulders',
};

/**
 * Limpa e embeleza descrições vindas de ERP/PDV na importação de planilhas:
 * - Remove códigos internos no início/fim, colchetes/parênteses com tags de caixa/lote e símbolos repetidos (*, #, _)
 * - Remove siglas soltas de embalagem de faturamento nas pontas (UN, UN1, UND, CX, CX12, FD, PCT, DP, C/12)
 * - Normaliza medidas (500 ML -> 500ml, 1.5 L -> 1,5L, 350 G -> 350g, 1 KG -> 1kg)
 * - Expande abreviações comuns e aplica acentuação/capitalização limpa em português
 */
export function beautifyProductName(rawName: string): string {
  const original = String(rawName || '').trim();
  if (!original) return '';

  let cleaned = original
    // Normaliza espaços unicode e tabs
    .replace(/[\u00A0\t\r\n]+/g, ' ')
    // Remove prefixos numéricos de SKU/ERP tipo "000123 - ", "12345 / ", "COD. 991 - ", "REF: 102 "
    .replace(/^(?:(?:COD|CODIGO|REF|SKU|ITEM)\.?\s*:?\s*)?\d{2,10}(?:[-/]\d+)?\s*[-–—:|/]+\s*/i, '')
    // Remove blocos de embalagem/código entre colchetes ou parênteses: [CX 12], (UN), (COD 44), (PROMO)
    .replace(/\[[^\]]*(?:CX|FD|FDO|PCT|UN|UND|COD|REF|PROMO|EMB|\d+\s*X)[^\]]*\]/gi, ' ')
    .replace(/\(\s*(?:CX|FD|FDO|PCT|UN|UND|COD|REF|PROMO|EMB|IMPORTADO|\d+\s*(?:UN|CX|X))\s*[^)]*\)/gi, ' ')
    // Remove sufixos de multiplicador/caixa no final: "C/12", "C/ 24", "CX 12", "FD C/12", "UN1", "UND", "PCT"
    .replace(/(?:\s+[-–—/|]?\s*|\s+)(?:C\s*\/\s*\d+|CX\s*\/?\s*\d*|FD\s*\/?\s*\d*|FDO\s*\/?\s*\d*|DP\s*\/?\s*\d*|PCT\s*\/?\s*\d*|EMB\.?\s*\d*|UNID?\.?\d*|UND\.?\d*|PC\.?\d*)\s*$/gi, '')
    // Remove estrelas, hashtags e excesso de pontuação decorativa
    .replace(/[*#•~`^]+/g, ' ')
    .replace(/_{2,}|-{2,}|\/{2,}/g, ' ')
    .replace(/\s+-\s*$/g, '')
    // Padroniza unidades coladas ou separadas (ex: "500 ML" -> "500ml", "1.5 L" -> "1,5L", "350 GR" -> "350g")
    .replace(/(\d+(?:[.,]\d+)?)\s*(ML|L|LT|LTS|G|GR|GRS|KG|KGS|MG|MCG)\b/gi, (_, num: string, unit: string) => {
      const normalizedNum = num.replace('.', ',');
      const u = unit.toUpperCase();
      if (u === 'L' || u === 'LT' || u === 'LTS') return `${normalizedNum}L`;
      if (u === 'ML') return `${normalizedNum}ml`;
      if (u === 'KG' || u === 'KGS') return `${normalizedNum}kg`;
      if (u === 'G' || u === 'GR' || u === 'GRS') return `${normalizedNum}g`;
      if (u === 'MG') return `${normalizedNum}mg`;
      return `${normalizedNum}${u.toLowerCase()}`;
    })
    .replace(/(\d+)\s*(UN|UND|UNID)\b/gi, '$1un')
    // Separa pontos finais de abreviações tipo "DET.LIQ." -> "DET LIQ"
    .replace(/([A-Za-zÀ-ÿ])\.([A-Za-zÀ-ÿ])/g, '$1 $2')
    .replace(/([A-Za-zÀ-ÿ])\.(?=\s|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return original;

  // Tokenização preservando hífens internos como Coca-Cola
  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const formattedTokens: string[] = [];

  for (let i = 0; i < rawTokens.length; i++) {
    const token = rawTokens[i];
    const upperNoAccent = token
      .toUpperCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    // Preserva medidas já formatadas (ex: 350ml, 1,5L, 500g, 1kg, 12un)
    if (/^\d+(?:,\d+)?(?:ml|L|g|kg|mg|un|cm|mm|m|W|V)$/i.test(token)) {
      if (token.toLowerCase().endsWith('l') && !token.toLowerCase().endsWith('ml')) {
        formattedTokens.push(token.slice(0, -1) + 'L');
      } else {
        formattedTokens.push(token.toLowerCase());
      }
      continue;
    }

    // Regras contextuais para siglas ambíguas de ERP (REF, LT, COND, TP)
    if (upperNoAccent === 'REF') {
      const prevUpper = formattedTokens[formattedTokens.length - 1]?.toUpperCase() || '';
      if (prevUpper.includes('AÇÚCAR') || prevUpper.includes('ACUCAR') || prevUpper.includes('ÓLEO') || prevUpper.includes('OLEO') || prevUpper.includes('SAL')) {
        formattedTokens.push('Refinado');
      } else {
        formattedTokens.push('Refrigerante');
      }
      continue;
    }

    if (upperNoAccent === 'LT') {
      const nextToken = rawTokens[i + 1] || '';
      const prevToken = rawTokens[i - 1] || '';
      if (i === 0) {
        formattedTokens.push('Leite');
      } else if (/^\d+(?:,\d+)?ml$/i.test(nextToken) || /COCA|FANTA|GUARANA|PEPSI|SPRITE|CERV|BRAHMA|SKOL|HEINEKEN/i.test(prevToken)) {
        formattedTokens.push('Lata');
      } else if (/^\d/.test(prevToken)) {
        formattedTokens[formattedTokens.length - 1] = `${prevToken.replace('.', ',')}L`;
      } else {
        formattedTokens.push('Leite');
      }
      continue;
    }

    if (upperNoAccent === 'COND') {
      const prevUpper = formattedTokens.join(' ').toUpperCase();
      if (prevUpper.includes('LEITE')) {
        formattedTokens.push('Condensado');
      } else {
        formattedTokens.push('Condicionador');
      }
      continue;
    }

    if (upperNoAccent === 'TP') {
      const nextToken = rawTokens[i + 1] || '';
      if (/^[1-5]$/.test(nextToken)) {
        formattedTokens.push('Tipo');
      }
      // Caso contrário, TP geralmente é ruído de "Tetra Pak" no fim da linha; ignora se último
      else if (i < rawTokens.length - 1) {
        formattedTokens.push('TP');
      }
      continue;
    }

    // Expansão padrão de abreviação
    if (PRETTY_EXPANSIONS[upperNoAccent]) {
      formattedTokens.push(PRETTY_EXPANSIONS[upperNoAccent]);
      continue;
    }

    // Restauração de acentuação em português e marcas conhecidas
    if (PORTUGUESE_ACCENTS[upperNoAccent]) {
      formattedTokens.push(PORTUGUESE_ACCENTS[upperNoAccent]);
      continue;
    }

    // Siglas em maiúsculo
    if (UPPERCASE_ACRONYMS.has(upperNoAccent)) {
      formattedTokens.push(upperNoAccent);
      continue;
    }

    // Conectores em minúsculo (exceto se for a primeira palavra)
    if (i > 0 && LOWERCASE_CONNECTORS.has(upperNoAccent)) {
      formattedTokens.push(upperNoAccent.toLowerCase());
      continue;
    }

    // Palavras hifenizadas (ex: COCA-COLA, ANTI-CASPA)
    if (token.includes('-')) {
      const hyphenated = token
        .split('-')
        .filter(Boolean)
        .map(part => {
          const partUpper = part.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          if (PORTUGUESE_ACCENTS[partUpper]) return PORTUGUESE_ACCENTS[partUpper];
          return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
        })
        .join('-');
      formattedTokens.push(hyphenated);
      continue;
    }

    // Title Case padrão preservando acentuação existente
    formattedTokens.push(token.charAt(0).toUpperCase() + token.slice(1).toLowerCase());
  }

  let result = formattedTokens.join(' ').replace(/\s+/g, ' ').trim();

  // Normaliza marcas compostas (ex: "Coca Cola" -> "Coca-Cola", "Tio Joao" -> "Tio João")
  for (const [pattern, replacement] of Object.entries(BRAND_CASING_MAP)) {
    const regex = new RegExp(`\\b${escapeRegExp(pattern).replace(/\\ /g, '[\\s-]+')}\\b`, 'gi');
    result = result.replace(regex, replacement);
  }

  return result || original;
}


