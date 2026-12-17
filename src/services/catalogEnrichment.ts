import { getDbClient } from './db/client';
import { hashEanBatch } from '../utils/productHash';
import { decryptSingleField } from '../utils/encryptionUtils';
import { PRODUCT_CATEGORIES } from '../utils/productCategorizer';
import type { SpreadsheetProductItem } from '../types';

const unresolvedBrand = (brand?: string) => !brand || ['Outras Marcas','Sem Marca'].includes(brand);
const digits = (value: string) => value.match(/\d+/g)?.join('|') || '';
const normalized = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();

export async function enrichCatalog(items: SpreadsheetProductItem[], store: string, cleanNames: boolean) {
  const db = getDbClient();
  if (!db) return items;
  const enriched = items.map(item=>({...item,rawName:item.rawName||item.name}));
  const hashes = await hashEanBatch(items.map(item=>item.ean));
  const editableNames = new Set<string>();
  const pending: typeof enriched = [];
  for(let offset=0;offset<items.length;offset+=60) {
    const {data,error}=await db.from('produtos').select('ean_hash,nome,departamento,catalog_brand,catalog_reviewed').eq('loja_id',store).in('ean_hash',hashes.slice(offset,offset+60));
    if(error) throw new Error('Não foi possível verificar o catálogo salvo.');
    const existing=new Map((data||[]).map(row=>[row.ean_hash,row]));
    for(let j=offset;j<Math.min(offset+60,items.length);j++) {
      const item=enriched[j], row=existing.get(hashes[j]);
      if(row){
        const saved=decryptSingleField(row.nome);
        if(!row.catalog_reviewed && saved===item.rawName && cleanNames) item.priorName=row.nome;
        else item.name=saved;
        if(row.catalog_brand) item.brand=decryptSingleField(row.catalog_brand);
        if(row.departamento && row.departamento!=='Outros') item.department=row.departamento;
        if(row.catalog_reviewed){item.catalogReviewed=true;continue;}
      }
      if (cleanNames && (!row || item.priorName)) editableNames.add(item.ean);
      if(unresolvedBrand(item.brand)||!item.department||item.department==='Outros'||(editableNames.has(item.ean)&&/\b(?:indef|desc|prod|div|esp)\b/i.test(item.name))) pending.push(item);
      else item.catalogReviewed=true;
    }
  }
  for(let offset=0;offset<pending.length;offset+=40) {
    const batch=pending.slice(offset,offset+40);
    const {data,error}=await db.functions.invoke('catalog-enrichment',{body:{store,descriptions:batch.map(item=>item.rawName),categories:PRODUCT_CATEGORIES}});
    if(error||!data?.available||!Array.isArray(data.items))break;
    for(const [index,item] of batch.entries()){
      const matches=data.items.filter((v:any)=>v?.index===index);
      if(matches.length!==1)continue;
      const {name,brand,category}=matches[0];
      if(typeof name!=='string'||typeof brand!=='string'||typeof category!=='string')continue;
      if(cleanNames && name.trim() && name.length<=200 && !/[<>\x00-\x1f]/.test(name) && digits(name)===digits(item.name) && editableNames.has(item.ean))item.name=name.trim();
      if(unresolvedBrand(item.brand)&&brand.trim()&&brand.length<=60&&(' '+normalized(item.rawName)+' ').includes(' '+normalized(brand)+' '))item.brand=brand.trim();
      if((!item.department||item.department==='Outros')&&(PRODUCT_CATEGORIES as readonly string[]).includes(category))item.department=category;
      item.catalogReviewed=true;
    }
  }
  return enriched;
}
