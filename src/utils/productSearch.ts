import { Product } from '../types';

/**
 * Remove acentos, converte para minúsculas e normaliza espaços para busca rápida.
 */
export function normalizeSearchText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normaliza códigos (EAN, 2º EAN, Reduzido/PLU, Fornecedor) preservando apenas letras e dígitos.
 */
export function normalizeSearchCode(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[^0-9A-Za-z]/g, '')
    .toUpperCase()
    .trim();
}

/**
 * Remove zeros à esquerda de códigos puramente numéricos (ex.: 000409 -> 409).
 */
export function stripLeadingZeros(code: string): string {
  if (!code) return '';
  return /^\d+$/.test(code) ? code.replace(/^0+(?=\d)/, '') : code;
}

export interface SearchableProductFields {
  name?: string;
  ean?: string;
  secondaryEan?: string;
  reducedCode?: string;
  supplierCode?: string;
  category?: string;
  department?: string;
  brand?: string;
  scannedBy?: string;
  extra?: string;
}

export interface CompiledSearchEntry {
  normalizedText: string;
  words: string[];
  normEan: string;
  normSecEan: string;
  normPlu: string;
  normSupplier: string;
  trimEan: string;
  trimPlu: string;
  trimSupplier: string;
}

export function compileSearchEntry(item: SearchableProductFields): CompiledSearchEntry {
  const normEan = normalizeSearchCode(item.ean);
  const normSecEan = normalizeSearchCode(item.secondaryEan);
  const normPlu = normalizeSearchCode(item.reducedCode);
  const normSupplier = normalizeSearchCode(item.supplierCode);
  const normalizedText = normalizeSearchText(
    [
      item.name,
      item.brand,
      item.department,
      item.category,
      item.scannedBy,
      item.extra,
    ]
      .filter(Boolean)
      .join(' ')
  );

  return {
    normalizedText,
    words: normalizedText ? normalizedText.split(/[^a-z0-9]+/).filter(Boolean) : [],
    normEan,
    normSecEan,
    normPlu,
    normSupplier,
    trimEan: stripLeadingZeros(normEan),
    trimPlu: stripLeadingZeros(normPlu),
    trimSupplier: stripLeadingZeros(normSupplier),
  };
}

/**
 * Verifica correspondência exata ou de sufixo EAN / PLU / Fornecedor / 2º EAN.
 */
export function matchesExactProductCode(
  item: SearchableProductFields,
  rawCode: string,
  compiled?: CompiledSearchEntry
): boolean {
  const clean = normalizeSearchCode(rawCode);
  if (!clean) return false;
  const trimClean = stripLeadingZeros(clean);

  const entry = compiled || compileSearchEntry(item);
  const candidates = [entry.normEan, entry.normSecEan, entry.normPlu, entry.normSupplier].filter(Boolean);
  for (const code of candidates) {
    if (code === clean) return true;
    const trimmed = stripLeadingZeros(code);
    if (trimClean && trimmed && trimmed === trimClean) return true;
  }

  // Tolerância EAN-13 com dígito verificador/prefixo em coletores antigos
  if (/^\d{8,}$/.test(clean)) {
    if (entry.normEan && (entry.normEan.endsWith(clean) || clean.endsWith(entry.normEan))) {
      return true;
    }
    if (entry.normSecEan && (entry.normSecEan.endsWith(clean) || clean.endsWith(entry.normSecEan))) {
      return true;
    }
  }

  return false;
}

/**
 * Avalia se um produto atende a uma consulta livre (nome multi-termo, EAN, 2º EAN,
 * código reduzido/PLU ou código de fornecedor) e retorna uma pontuação de relevância (0 = sem match).
 */
export function scoreProductSearchMatch(
  item: SearchableProductFields,
  rawQuery: string,
  compiled?: CompiledSearchEntry
): number {
  const trimmedQuery = String(rawQuery || '').trim();
  if (!trimmedQuery) return 1;

  const entry = compiled || compileSearchEntry(item);
  const cleanCodeQuery = normalizeSearchCode(trimmedQuery);
  const trimCodeQuery = stripLeadingZeros(cleanCodeQuery);
  const normQuery = normalizeSearchText(trimmedQuery);
  const tokens = normQuery.split(/\s+/).filter(Boolean);

  if (tokens.length === 0 && !cleanCodeQuery) return 1;

  // 1. Correspondência exata em qualquer código (EAN, 2º EAN, Reduzido, Fornecedor)
  if (cleanCodeQuery) {
    if (
      entry.normEan === cleanCodeQuery ||
      entry.normSecEan === cleanCodeQuery ||
      entry.normPlu === cleanCodeQuery ||
      entry.normSupplier === cleanCodeQuery
    ) {
      return 120;
    }
    if (
      trimCodeQuery &&
      (entry.trimEan === trimCodeQuery ||
        entry.trimPlu === trimCodeQuery ||
        entry.trimSupplier === trimCodeQuery)
    ) {
      return 115;
    }
  }

  // 2. Correspondência por prefixo ou trecho de código em consulta de código único
  if (tokens.length === 1 && cleanCodeQuery) {
    if (
      entry.normEan.startsWith(cleanCodeQuery) ||
      entry.normSecEan.startsWith(cleanCodeQuery) ||
      entry.normPlu.startsWith(cleanCodeQuery) ||
      entry.normSupplier.startsWith(cleanCodeQuery)
    ) {
      return 95;
    }
    if (
      entry.normEan.includes(cleanCodeQuery) ||
      entry.normSecEan.includes(cleanCodeQuery) ||
      entry.normPlu.includes(cleanCodeQuery) ||
      entry.normSupplier.includes(cleanCodeQuery)
    ) {
      return 80;
    }
  }

  // 3. Correspondência multi-termo no nome/marca/categoria + códigos
  const combinedCodes = `${entry.normEan} ${entry.normSecEan} ${entry.normPlu} ${entry.normSupplier}`;
  let allMatched = true;
  let score = 0;

  for (const token of tokens) {
    const cleanTok = token.replace(/[^a-z0-9]/g, '');
    const upperTok = cleanTok.toUpperCase();
    const matchesText = entry.normalizedText.includes(token);
    const matchesCode = Boolean(upperTok) && combinedCodes.includes(upperTok);

    if (!matchesText && !matchesCode) {
      allMatched = false;
      break;
    }

    if (entry.words.some(w => w === token)) score += 25;
    else if (entry.words.some(w => w.startsWith(token))) score += 18;
    else if (matchesCode) score += 20;
    else score += 10;
  }

  if (!allMatched) return 0;

  if (entry.normalizedText.startsWith(normQuery)) {
    score += 30;
  }

  return Math.max(1, score);
}

export function matchesProductSearch(
  item: SearchableProductFields,
  rawQuery: string,
  compiled?: CompiledSearchEntry
): boolean {
  return scoreProductSearchMatch(item, rawQuery, compiled) > 0;
}

export function filterAndSortProductsBySearch<T extends Product | SearchableProductFields>(
  items: T[],
  rawQuery: string
): T[] {
  const query = String(rawQuery || '').trim();
  if (!query) return items;

  const scored: Array<{ item: T; score: number }> = [];
  for (const item of items) {
    const score = scoreProductSearchMatch(item, query);
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map(s => s.item);
}
