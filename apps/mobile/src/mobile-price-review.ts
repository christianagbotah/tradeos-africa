import type {MobileAppSnapshot} from "./app-model";
import type {MobileCartLine} from "./pos-model";
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const money=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
export function mobilePriceReviewKey(snapshot:MobileAppSnapshot):string|null{
 const ready=snapshot.bootstrap;
 if(snapshot.phase!=="READY"||ready?.status!=="READY"||snapshot.online!==true||snapshot.cart.length===0)return null;
 return JSON.stringify([ready.user.id,ready.business.id,ready.branch.id,ready.membership.role,ready.membership.staffId,snapshot.cart.map(l=>[l.itemId,l.unitCode,l.quantity,l.priceMinor])]);
}
export function verifyMobileQuote(raw:unknown,cart:readonly MobileCartLine[],branchId:string):{cart:MobileCartLine[];totalMinor:number;changed:boolean}|null{
 if(!record(raw)||raw.branchId!==branchId||raw.customerId!==null||!Array.isArray(raw.lines)||raw.lines.length!==cart.length||!money(raw.totalMinor)||!cart.length)return null;
 let total=0,changed=false;
 const reviewed:MobileCartLine[]=[];
 for(let i=0;i<cart.length;i++){
  const l=cart[i]!,q=raw.lines[i];
  if(!record(q)||q.itemId!==l.itemId||q.unitCode!==l.unitCode||q.quantity!==l.quantity||
    !Number.isFinite(l.quantity)||l.quantity<=0||!money(q.unitPriceMinor)||!money(q.lineTotalMinor)||
    q.lineTotalMinor!==Math.round(q.unitPriceMinor*l.quantity)||!money(total+q.lineTotalMinor))return null;
  total+=q.lineTotalMinor;
  changed=changed||l.priceMinor!==q.unitPriceMinor;
  reviewed.push({...l,priceMinor:q.unitPriceMinor});
 }
 return total===raw.totalMinor?{cart:reviewed,totalMinor:total,changed}:null;
}

export function mobileCheckoutQuoteReady(snapshot:MobileAppSnapshot,key:string|null,raw:unknown):boolean{
 if(mobilePriceReviewKey(snapshot)!==key)return false;
 if(snapshot.online!==true)return key===null;
 if(!key||snapshot.bootstrap?.status!=="READY")return false;
 const reviewed=verifyMobileQuote(raw,snapshot.cart,snapshot.bootstrap.branch.id);
 return !!reviewed&&!reviewed.changed;
}
