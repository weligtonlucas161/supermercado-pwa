import { getDbClient } from './db/client';
import { hashEanBatch } from '../utils/productHash';
import { encryptSingleField } from '../utils/encryptionUtils';
import type { SpreadsheetProductItem, SetorLoja } from '../types';

export type ImportSummary = Record<string, number | boolean>;
export async function stockImportRpc(action: string, store: string, id: string, data: unknown = {}) {
  const db = getDbClient();
  if (!db || !store) throw new Error('Conexão autenticada com a loja necessária.');
  const result = await db.rpc('stock_import', {p_action: action, p_store: store, p_id: id, p_data: data});
  if (result.error) throw new Error(result.error.message);
  return result.data as ImportSummary;
}
export async function stageStockImport(store: string, id: string, filename: string, sector: SetorLoja, complete: boolean, mode: 'baseline'|'update', items: {original: SpreadsheetProductItem; encrypted: {ciphertext: string; iv: string}}[], progress: (n: number)=>void) {
  const hashes = await hashEanBatch(items.map(x=>x.original.ean));
  if (new Set(hashes).size !== items.length) throw new Error('Há códigos EAN repetidos na planilha. Corrija antes de importar.');
  await stockImportRpc('begin',store,id,{filename,sector,complete,mode,count:items.length});
  for (let i=0;i<items.length;i+=400) {
    const rows=items.slice(i,i+400).map(({original:o,encrypted:e},j)=>({
      ean_hash:hashes[i+j],quantity:o.quantity,nome:encryptSingleField(o.name),codigo_barras:encryptSingleField(o.ean),
      catalog_original:encryptSingleField(o.rawName||o.name),
      catalog_source_code:(o.rawName||'').match(/^(?:(?:C[ÓO]D(?:IGO)?|REF|SKU|ITEM)\.?\s*:?\s*(\d{1,12})|(0\d{4,11}))(?=[\s:|/–—-])/i)?.slice(1).find(Boolean) || null,catalog_reviewed:!!o.catalogReviewed,
      catalog_brand:o.brand&&!['Outras Marcas','Sem Marca'].includes(o.brand)?encryptSingleField(o.brand):null,prior_name:o.priorName||null,
      plu:o.reducedCode?encryptSingleField(o.reducedCode):null,codigo_fornecedor:o.supplierCode?encryptSingleField(o.supplierCode):null,
      setor:sector,departamento:o.department||null,ciphertext:e.ciphertext,iv:e.iv
    }));
    await stockImportRpc('stage',store,id,rows);
    progress(Math.round(Math.min(i+400,items.length)/items.length*100));
  }
  return stockImportRpc('preview',store,id);
}
