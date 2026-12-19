import type {Product} from '../types';
export let radarRequest: {product:Product; inventory:boolean; actor:string}|null=null;
export function requestRadarAudit(value: typeof radarRequest){radarRequest=value;}
