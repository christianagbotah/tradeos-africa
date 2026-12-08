export function reservationWeight(v:number):bigint{
 if(!Number.isFinite(v)||v<0||v>90071992||Math.round(v*1e8)/1e8!==v)throw Error("Invalid reservation quantity");
 return BigInt(Math.round(v*1e8));
}
export function planPartialPickup(remaining:number,pickup:number,unitMinor:number){
 const r=reservationWeight(remaining),p=reservationWeight(pickup);
 if(p<=0n||p>r||!Number.isSafeInteger(unitMinor)||unitMinor<=0)throw Error("Invalid partial pickup");
 const amount=(p*BigInt(unitMinor)+50000000n)/100000000n;
 if(amount<=0n||amount>BigInt(Number.MAX_SAFE_INTEGER))throw Error("Invalid pickup amount");
 return {remaining:Number(r-p)/1e8,amountMinor:Number(amount)};
}
