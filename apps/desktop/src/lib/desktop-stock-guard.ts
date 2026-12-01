import type {DesktopCartLine,DesktopSellableItem} from "./types.js";
import type {DesktopCatalogItem} from "./desktop-api-client.js";
export class DesktopStockLimitError extends Error{}
export function desktopStockFactor(item:DesktopCatalogItem,from:string):number|null{
 const to=item.stockUnitCode;if(!to)return null;
 const graph=new Map<string,Array<{unit:string;factor:number}>>();
 for(const r of item.conversions){
  if(!Number.isFinite(r.factor)||r.factor<=0)return null;
  for(const [a,b,f] of [[r.fromUnitCode,r.toUnitCode,r.factor],[r.toUnitCode,r.fromUnitCode,1/r.factor]] as const){
   const edges=graph.get(a)??[];edges.push({unit:b,factor:f});graph.set(a,edges);
  }
 }
 const known=new Map([[from,1]]),queue=[from];
 while(queue.length){
  const u=queue.shift()!,factor=known.get(u)!;
  for(const edge of graph.get(u)??[]){
   const f=factor*edge.factor,prior=known.get(edge.unit);
   if(!Number.isFinite(f)||f<=0)return null;
   if(prior!==undefined){if(Math.abs(prior-f)>1e-9*Math.max(prior,f))return null;continue;}
   known.set(edge.unit,f);queue.push(edge.unit);
  }
 }
 return known.get(to)??null;
}
export function desktopCartStockError(cart:readonly Pick<DesktopCartLine,"itemId"|"saleUnitCode"|"quantity"|"displayName">[],items:readonly DesktopSellableItem[]):string|null{
 const demand=new Map<string,{used:number;available:number}>();
 for(const l of cart){
  const item=items.find(x=>x.itemId===l.itemId&&x.unitCode===l.saleUnitCode);
  if(!item)return l.displayName+" is no longer available. Refresh the catalog.";
  if(!Number.isFinite(l.quantity)||l.quantity<=0)return item.name+": invalid quantity.";
  if(!item.trackStock)continue;
  const f=item.stockPerSaleUnit===undefined&&item.stockUnitCode===item.unitCode?1:item.stockPerSaleUnit,available=item.availableStock;
  if(!item.stockUnitCode||typeof f!=="number"||!Number.isFinite(f)||f<=0||available===null||!Number.isFinite(available))return item.name+": stock cannot be verified. Refresh stock before selling.";
  const prior=demand.get(item.itemId),used=(prior?.used??0)+l.quantity*f,cap=Math.min(prior?.available??available,available);
  if(!Number.isFinite(used)||used>cap+1e-9||cap<=0)return item.name+": only "+Math.max(0,cap)+" "+item.stockUnitCode+" available. Reduce the quantity.";
  demand.set(item.itemId,{used,available:cap});
 }
 return null;
}
export function desktopItemStockError(item:DesktopSellableItem){
 return desktopCartStockError([{itemId:item.itemId,saleUnitCode:item.unitCode,quantity:1,displayName:item.name}],[item]);
}
