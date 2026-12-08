/** Display-only monetary estimates. Keep the current server/domain rule of
 * rounding each extended line to whole minor units, then summing the lines.
 * Invalid/overflowing inputs do not become a verified zero or a charge amount. */
export function cartLinePreviewMinor(priceMinor:number,quantity:number):number|null{
 if(!Number.isSafeInteger(priceMinor)||priceMinor<0||!Number.isFinite(quantity)||quantity<=0)return null;
 const value=Math.round(priceMinor*quantity);
 return Number.isSafeInteger(value)&&value>=0?value:null;
}
export function cartSubtotalPreviewMinor(lines:readonly {sellable:{priceMinor:number};quantity:number}[]):number|null{
 let subtotal=0;
 for(const line of lines){
  const value=cartLinePreviewMinor(line.sellable.priceMinor,line.quantity);
  if(value===null||!Number.isSafeInteger(subtotal+value))return null;
  subtotal+=value;
 }
 return subtotal;
}
