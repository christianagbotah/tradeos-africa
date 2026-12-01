import type {DesktopCartLine} from "./types.js";
const amount=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export function desktopCartPreview(lines:readonly DesktopCartLine[]):number|null{
 let total=0;
 for(const line of lines){
  if(!amount(line.displayPriceMinor)||!Number.isFinite(line.quantity)||line.quantity<=0)return null;
  const extended=Math.round(line.displayPriceMinor*line.quantity);
  if(!amount(extended)||!amount(total+extended))return null;
  total+=extended;
 }
 return total;
}
/** A quote is only a review snapshot; the server revalidates it at SALE_CREATE. */
export function verifiedDesktopQuote(raw:unknown,lines:readonly DesktopCartLine[],branchId:string,customerId:string|null):{cart:DesktopCartLine[];totalMinor:number}|null{
 if(!record(raw)||raw.branchId!==branchId||raw.customerId!==customerId||
    !Array.isArray(raw.lines)||raw.lines.length!==lines.length||!amount(raw.totalMinor))return null;
 const cart:DesktopCartLine[]=[];
 for(let i=0;i<lines.length;i++){
  const line=lines[i]!,q=raw.lines[i];
  if(!record(q)||q.itemId!==line.itemId||q.unitCode!==line.saleUnitCode||q.quantity!==line.quantity||
     !amount(q.unitPriceMinor)||!amount(q.lineTotalMinor)||q.lineTotalMinor!==Math.round(q.unitPriceMinor*line.quantity))return null;
  cart.push({...line,displayPriceMinor:q.unitPriceMinor});
 }
 const total=desktopCartPreview(cart);
 return total===raw.totalMinor?{cart,totalMinor:total}:null;
}
