import {stockPerUnit,type SellableItem} from "./catalog-read-model";
export type StockCartLine={sellable:SellableItem;quantity:number};
export function cartStockError(lines:readonly StockCartLine[],fresh?:readonly SellableItem[]):string|null{
 const demand=new Map<string,{quantity:number;available:number}>();
 for(const line of lines){
  const old=line.sellable,item=fresh?fresh.find(v=>v.key===old.key&&v.itemId===old.itemId&&v.unitCode===old.unitCode):old;
  if(!item)return old.name+" is no longer available. Refresh the catalog.";
  if(!Number.isFinite(line.quantity)||line.quantity<=0)return item.name+": enter a valid quantity.";
  if(!item.trackStock)continue;
  const factor=stockPerUnit(item),available=item.availableStock;
  if(factor===null||available===null||!Number.isFinite(available))return item.name+": stock cannot be verified. Refresh stock before selling.";
  const prior=demand.get(item.itemId),used=(prior?.quantity??0)+line.quantity*factor,cap=Math.min(prior?.available??available,available);
  if(!Number.isFinite(used)||used>cap+1e-9||cap<=0)return item.name+": only "+Math.max(0,cap)+" "+item.stockUnitCode+" available. Reduce the quantity.";
  demand.set(item.itemId,{quantity:used,available:cap});
 }
 return null;
}
export function itemStockError(item:SellableItem){return cartStockError([{sellable:item,quantity:1}]);}
export function addStockLine(lines:readonly StockCartLine[],item:SellableItem){
 return lines.some(l=>l.sellable.key===item.key)?lines.map(l=>l.sellable.key===item.key?{sellable:item,quantity:l.quantity+1}:l):[...lines,{sellable:item,quantity:1}];
}
